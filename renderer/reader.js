// 工作区内阅读记录存入 .myide/reader；工作区外临时阅读保留旧存储；书籍始终只读，不借编辑缓冲区保存或修改原文件。
window.Reader=(()=>{
  const KEY='myide-reader-v1',LIB_ROOT_KEY='myide-bookshelf-root',SCAN_OPTS_KEY='myide-bookshelf-scan-opts',COMIC_LAYOUT_KEY='myide-reader-comic-layout',TTS_RATE_KEY='myide-reader-tts-rate',defaults={fontSize:20,lineHeight:1.9,width:760,theme:'paper',direction:'ltr',fontFamily:'serif',letterSpacing:0,paragraphSpacing:1,layoutMode:'scroll',bionic:false,scriptMode:'off',focusMode:false};
  const BOOK_EXT_RE=/\.(txt|epub|cbz|zip|pdf|md|markdown)$/i,READER_EXT_RE=/\.(txt|epub|cbz|zip|md|markdown)$/i;
  const DEFAULT_SCAN_OPTS={filterNoiseTxt:true,minTxtBytes:0,includePdf:true,includeMd:false,ignoreDirs:'temp, tmp'};
  const fonts={serif:['默认衬线','Georgia,"Noto Serif SC","SimSun",serif'],sans:['黑体','"Microsoft YaHei","Noto Sans SC",sans-serif'],song:['宋体','"SimSun","Songti SC",serif'],kai:['楷体','"KaiTi","Kaiti SC",serif'],fang:['仿宋','"FangSong","STFangsong",serif']};
  let store;try{store=JSON.parse(localStorage.getItem(KEY)||'null');}catch{}
  if(!store||typeof store!=='object'||Array.isArray(store))store={};
  store.books=store.books&&typeof store.books==='object'&&!Array.isArray(store.books)?store.books:{};
  store.preferences={...defaults,...sanitize(store.preferences&&typeof store.preferences==='object'?store.preferences:{})};let live=null,warning=false;
  const legacy=store,workspaces=new Map(),loading=new Map(),coverPending=new Map(),allNotesCache=new Map(),pendingPdfPage=new Map(),pdfOutlines=new Map();
  let comicLayout='single';try{const cl=localStorage.getItem(COMIC_LAYOUT_KEY);if(cl==='single'||cl==='double'||cl==='strip')comicLayout=cl;}catch{}
  let ttsRate=1;try{const tr=Number(localStorage.getItem(TTS_RATE_KEY));if([0.8,1,1.25,1.5,2].includes(tr))ttsRate=tr;}catch{}
  const tts={active:false,paused:false,rate:ttsRate,bookPath:'',bookTitle:'',chapterIndex:0,totalChapters:0,chapters:[],paragraphs:[],paraIndex:0,bgSession:null,workspaceRoot:null,spaceMode:'dev',utterance:null,seq:0};
  const normalize=p=>String(p||'').replace(/\\/g,'/').replace(/\/$/,'').toLowerCase();
  const within=(root,file)=>!!root&&normalize(file).startsWith(normalize(root)+'/');
  function getCustomLibraryRoot(){try{const v=String(localStorage.getItem(LIB_ROOT_KEY)||'').trim();return v||null;}catch{return null;}}
  function setLibraryRoot(root){const clean=String(root||'').trim();try{if(clean)localStorage.setItem(LIB_ROOT_KEY,clean);else localStorage.removeItem(LIB_ROOT_KEY);}catch{}return getCustomLibraryRoot();}
  function getScanOptions(){try{const raw=JSON.parse(localStorage.getItem(SCAN_OPTS_KEY)||'null');if(raw&&typeof raw==='object')return {...DEFAULT_SCAN_OPTS,...raw};}catch{}return {...DEFAULT_SCAN_OPTS};}
  function setScanOptions(patch){const next={...getScanOptions(),...(patch&&typeof patch==='object'?patch:{})};try{localStorage.setItem(SCAN_OPTS_KEY,JSON.stringify(next));}catch{}return next;}
  const project=()=>getCustomLibraryRoot()||window.App?.root||null;
  const currentTab=()=>window.ReadingSpace?.isActive?.()?window.ReadingSpace.activeTab():window.Viewer?.activeTab;
  function context(tab){return tab?.readerWorkspace?workspaces.get(normalize(tab.readerWorkspace)):tab?legacy:workspaces.get(normalize(project()))||legacy;}
  function workspaceInfo(){const customRoot=getCustomLibraryRoot(),activeRoot=project(),c=workspaces.get(normalize(activeRoot));return {root:activeRoot,customRoot,followingProject:!customRoot,ready:!myIDE.reader.workspace||!!c,directory:c?.directory||null,error:c?.error||null,warnings:c?.warnings||[],truncated:!!c?.truncated,filteredCount:c?.filteredCount||0};}
  function queueSave(c){c.revision=(c.revision||0)+1;const books=JSON.parse(JSON.stringify(Object.values(c.books))),preferences={...c.preferences};c.pending=(c.pending||Promise.resolve()).then(async()=>{if(c.error)throw Error(c.error);const result=await myIDE.reader.workspaceSave(c.root,books,preferences,c.version);if(!result.ok)throw Error(result.error||'工作区阅读记录未保存');c.version=result.version;}).catch(error=>{c.error=error.message;window.MI?.toast('工作区阅读记录保存失败：'+error.message+'；当前记录仍保留在内存，请重试保存','err');});}
  async function drain(c){if(!c)return;let pending;do{pending=c.pending;await pending;}while(c.pending!==pending);}
  async function ensureWorkspace(root=project(),force=false,scanOpts=null){if(!myIDE.reader.workspace||!root)return null;const k=normalize(root);if(loading.has(k))return loading.get(k);if(workspaces.has(k)&&!force)return workspaces.get(k);
    const task=(async()=>{const previous=workspaces.get(k);if(previous){await drain(previous);if(previous.error)throw Error(previous.error+'；请先重试保存');}
      const revision=previous?.revision;const result=scanOpts?await myIDE.reader.workspace(root,Object.values(legacy.books),scanOpts):await myIDE.reader.workspace(root,Object.values(legacy.books));if(previous&&previous.revision!==revision)throw Error('阅读记录正在更新，请重新刷新书架');if(!result.ok)throw Error(result.error||'工作区书架读取失败');const customShelves=Array.isArray(result.preferences?.customShelves)?result.preferences.customShelves:[];const c={root,diskRoot:result.root,books:Object.fromEntries(result.books.map(b=>[normalize(b.path),b])),preferences:{...defaults,...sanitize(result.preferences||{}),...(customShelves.length?{customShelves}:{})},directory:result.directory,version:result.version,warnings:result.warnings||[],truncated:!!result.truncated,filteredCount:result.filteredCount||0};workspaces.set(k,c);persist(c);await drain(c);if(c.error)throw Error(c.error);return c;
    })();loading.set(k,task);try{return await task;}finally{loading.delete(k);}}
  async function syncProgress(root=project()){flush();const c=workspaces.get(normalize(root));await drain(c);if(c?.error)throw Error(c.error);}
  async function sync(){await window.ReaderNotes?.flushAll();await syncProgress();}
  async function retrySave(){const c=workspaces.get(normalize(project()));if(c?.error){await c.pending;c.error=null;queueSave(c);await c.pending;if(c.error)throw Error(c.error);}}
  const archive=p=>/\.(epub|cbz|zip)$/i.test(p);
  const key=tab=>{const c=tab.readerWorkspace?workspaces.get(normalize(tab.readerWorkspace)):workspaces.get(normalize(project()));return c&&within(c.root,tab.path)?normalize(c.diskRoot)+normalize(tab.path).slice(normalize(c.root).length):normalize(tab.path);};
  function sanitize(value){const out={};for(const [k,min,max]of [['fontSize',12,36],['lineHeight',1.2,2.6],['width',320,1400],['letterSpacing',0,4],['paragraphSpacing',0.4,2.2]])if(Number.isFinite(value[k])&&value[k]>=min&&value[k]<=max)out[k]=value[k];for(const [k,options]of [['theme',['paper','sepia','green','eink','dark','oled','system']],['direction',['ltr','rtl']],['fontFamily',Object.keys(fonts)],['layoutMode',['scroll','paginated']],['scriptMode',['off','s2t','t2s']]])if(options.includes(value[k]))out[k]=value[k];for(const k of ['bionic','focusMode'])if(typeof value[k]==='boolean')out[k]=value[k];return out;}
  function persist(target=context()){if(target!==legacy){queueSave(target);window.Bookshelf?.refresh?.();return true;}try{const keys=Object.keys(store.books).sort((a,b)=>Number(store.books[b]?.inShelf!==false)-Number(store.books[a]?.inShelf!==false)||(store.books[b]?.updated||0)-(store.books[a]?.updated||0));const next=Object.fromEntries(keys.slice(0,500).map(k=>[k,store.books[k]]));localStorage.setItem(KEY,JSON.stringify({...store,books:next}));store.books=next;}catch{if(!warning){warning=true;window.MI?.toast('阅读记录保存失败，请检查本地存储空间','err');}return false;}try{window.Bookshelf?.refresh?.();}catch(error){window.MI?.log?.('WARN','bookshelf',error.message);}return true;}
  function record(tab){return context(tab)?.books[key(tab)];}
  function anchor(){if(!live?.scroll?.isConnected)return {block:0,fraction:0};const top=live.scroll.getBoundingClientRect().top,items=[...live.article.children];const index=items.findIndex(el=>el.getBoundingClientRect().bottom>top+8);const item=items[Math.max(0,index)],r=item?.getBoundingClientRect();return {block:Math.max(0,index),fraction:r?Math.max(0,Math.min(1,(top-r.top)/Math.max(1,r.height))):0};}
  function save(tab=live?.tab){if(!tab?.readerInfo)return;const r=record(tab);if(!r)return;if(live?.tab===tab&&!live.loading)r.anchor=anchor();r.index=tab.readerIndex||0;r.chapterTitle=tab.readerInfo.chapters[r.index]?.title||'';r.updated=Date.now();persist(context(tab));}
  async function load(tab){const generation=tab.readerGeneration=(tab.readerGeneration||0)+1,root=project();if(within(root,tab.path)&&myIDE.reader.workspace){await ensureWorkspace(root);if(tab.readerGeneration!==generation)return;tab.readerWorkspace=root;}else tab.readerWorkspace=null;const result=await myIDE.reader.open(tab.path);if(!result.ok)throw Error(result.error||'书籍读取失败');if(tab.readerGeneration!==generation){await myIDE.reader.close(result.session);return;}
    // 元数据在后台读取期间，刷新书架可能已替换缓存；此时必须重新取得当前工作区记录。
    install(tab,result);
  }
  function install(tab,result,{preserveUpdated=false}={}){const store=context(tab);tab.readerInfo=result;const old=record(tab),index=old?.version===result.version&&Number.isSafeInteger(old.index)?Math.max(0,Math.min(result.chapters.length-1,old.index)):0;
    store.books[key(tab)]={...old,id:old?.id||crypto.randomUUID(),title:old?.title||result.title,author:old?.author||result.author||'',path:old?.path||tab.path,version:result.version,kind:result.kind,total:result.chapters.length,chapterTitle:result.chapters[index].title,inShelf:old?.inShelf!==false&&(old?.id||library().length<(myIDE.reader.workspace?2000:200))?true:false,addedAt:old?.addedAt||Date.now(),index,anchor:old?.version===result.version?old.anchor:null,bookmarks:old?.version===result.version&&Array.isArray(old.bookmarks)?old.bookmarks.slice(0,200):[],updated:preserveUpdated&&old?.updated?old.updated:Date.now()};tab.readerIndex=index;tab.error=null;store.books[key(tab)].present=true;persist(store);
  }
  function release(tab){if(live?.tab===tab)save(tab);tab.readerGeneration=(tab.readerGeneration||0)+1;if(tab.readerInfo)myIDE.reader.close(tab.readerInfo.session).catch(()=>{});tab.readerInfo=null;tab.readerPage=null;}
  async function open(file,opts={}){if(!file)file=await myIDE.fs.pickFile('打开书籍',[{name:'书籍与文档',extensions:['txt','epub','cbz','zip','pdf','md','markdown']}]);if(!file)return {cancelled:true};if(!BOOK_EXT_RE.test(file))throw Error('支持 TXT、EPUB、CBZ、ZIP、PDF、MD');
    if(window.ReadingSpace?.isActive?.()){
      if(/\.pdf$/i.test(file)){const found=findRecordByPath(file);if(found?.r){found.r.updated=Date.now();if(found.r.inShelf===false)found.r.inShelf=true;persist(found.store);}}
      return window.ReadingSpace.openBook(file,opts);
    }
    if(/\.pdf$/i.test(file)){const existingPdf=findRecordByPath(file);const targetPage=Number.isSafeInteger(opts?.pageIndex)&&opts.pageIndex>=0?opts.pageIndex:(Number.isSafeInteger(existingPdf?.r?.index)&&existingPdf.r.index>0?existingPdf.r.index:null);if(targetPage!=null)setPendingPdfPage(file,targetPage);const opened=await Viewer.openFile(file,{reveal:false});if(opened?.ok!==false){const found=findRecordByPath(file);if(found?.r){found.r.updated=Date.now();if(found.r.inShelf===false)found.r.inShelf=true;persist(found.store);}if(targetPage!=null)gotoPdfPage(file,targetPage);window.App?.backToEditor?.();}return opened||{ok:true};}
    const opened=await Viewer.openFile(file,{reader:true,reveal:false});if(opened?.ok&&Viewer.activeTab?.reader&&Viewer.activeTab.path.replace(/\\/g,'/').toLowerCase()===file.replace(/\\/g,'/').toLowerCase()){const r=record(Viewer.activeTab);if(r&&r.inShelf===false&&library().length<(myIDE.reader.workspace?2000:200)){r.inShelf=true;persist(context(Viewer.activeTab));}App.showTool('outline',{auto:true});}if(opened?.ok&&Viewer.activeTab?.path===file&&!Viewer.activeTab.reader)return {ok:false,error:'文件仍有未保存内容或保存任务，请先保存后再阅读'};return opened;}
  function findRecordByPath(file){const nf=normalize(file);if(!nf)return null;const cur=workspaces.get(normalize(project()));if(cur&&within(cur.root,file)){const k=key({path:file,readerWorkspace:cur.root});if(cur.books[k])return {store:cur,r:cur.books[k],root:cur.root};}for(const ws of workspaces.values()){if(within(ws.root,file)){const k=normalize(ws.diskRoot)+nf.slice(normalize(ws.root).length);if(ws.books[k])return {store:ws,r:ws.books[k],root:ws.root};}}if(legacy.books[nf])return {store:legacy,r:legacy.books[nf],root:null};return null;}
  function setPendingPdfPage(file,index){const nf=normalize(file);if(nf&&Number.isSafeInteger(index)&&index>=0)pendingPdfPage.set(nf,index);}
  function consumePendingPdfPage(file){const nf=normalize(file);if(!nf||!pendingPdfPage.has(nf))return null;const v=pendingPdfPage.get(nf);pendingPdfPage.delete(nf);return v;}
  function getPdfState(file){const found=findRecordByPath(file),r=found?.r;return {bookId:r?.id||null,root:found?.root||null,index:Number.isSafeInteger(r?.index)?Math.max(0,r.index):0,total:Number.isSafeInteger(r?.total)&&r.total>0?r.total:null,bookmarks:Array.isArray(r?.bookmarks)?r.bookmarks.slice():[],version:r?.version||'pdf-v1'};}
  function syncPdfProgress(file,index,total=null){const found=findRecordByPath(file);if(!found?.r)return null;const {store:s,r}=found;const nextIdx=Math.max(0,Number.isSafeInteger(index)?index:parseInt(index,10)||0);r.index=Number.isSafeInteger(total)&&total>0?Math.min(nextIdx,total-1):nextIdx;if(Number.isSafeInteger(total)&&total>0)r.total=total;r.chapterTitle='第 '+(r.index+1)+' 页';r.updated=Date.now();if(r.inShelf===false)r.inShelf=true;persist(s);renderCurrentOutline();return getPdfState(file);}
  function addPdfBookmark(file,index){const found=findRecordByPath(file);if(!found?.r)throw Error('请先将 PDF 放入当前书库后再添加书签');const {store:s,r}=found;r.bookmarks=Array.isArray(r.bookmarks)?r.bookmarks:[];if(r.bookmarks.length>=200)throw Error('每本书最多200个书签');const pageIdx=Math.max(0,Number.isSafeInteger(index)?index:(r.index||0));r.bookmarks.push({id:crypto.randomUUID(),index:pageIdx,anchor:{block:0,fraction:0},title:'第 '+(pageIdx+1)+' 页'});persist(s);renderCurrentOutline();return r.bookmarks;}
  function removePdfBookmark(file,id){const found=findRecordByPath(file);if(!found?.r)return [];found.r.bookmarks=(found.r.bookmarks||[]).filter(b=>b.id!==id);persist(found.store);renderCurrentOutline();return found.r.bookmarks;}
  function setPdfOutline(file,items){const nf=normalize(file);if(!nf)return;pdfOutlines.set(nf,Array.isArray(items)?items:[]);renderCurrentOutline();}
  function getPdfOutline(file){const nf=normalize(file);return nf?(pdfOutlines.get(nf)||[]):[];}
  function findPdfShell(file){const nf=normalize(file);return [...document.querySelectorAll('.pdf-reader-shell')].find(el=>normalize(el.dataset.pdfPath)===nf)||null;}
  function gotoPdfPage(file,index){const nextIdx=Math.max(0,Number.isSafeInteger(index)?index:parseInt(index,10)||0);syncPdfProgress(file,nextIdx);const shell=findPdfShell(file);if(shell?.__pdfGoto)shell.__pdfGoto(nextIdx);return getPdfState(file);}
  function renderPdfOutline(el,tab){
    const st=getPdfState(tab.path);
    el.replaceChildren();
    const heading=document.createElement('div');
    heading.className='reader-outline-title';
    heading.textContent=tab.name+(st.total?' · 共 '+st.total+' 页':'');
    el.append(heading);
    const curRow=document.createElement('div');
    curRow.className='reader-bookmark';
    curRow.append(button('当前：第 '+(st.index+1)+' 页',()=>gotoPdfPage(tab.path,st.index)));
    el.append(curRow);
    const toc=getPdfOutline(tab.path);
    if(toc.length){
      const tocLabel=document.createElement('div');
      tocLabel.className='reader-outline-title';
      tocLabel.textContent='目录';
      el.append(tocLabel);
      const tree=document.createElement('div');
      tree.className='pdf-outline-tree';
      const build=(nodes)=>{
        const frag=document.createDocumentFragment();
        for(const item of nodes){
          const nodeEl=document.createElement('div');
          nodeEl.className='pdf-outline-node';
          const row=document.createElement('button');
          row.type='button';
          row.className='pdf-outline-row'+(item.pageIndex===st.index?' active':'');
          const lbl=document.createElement('span');
          lbl.className='pdf-outline-label';
          lbl.textContent=item.title;
          lbl.title=item.title;
          row.append(lbl);
          if(Number.isSafeInteger(item.pageIndex)){
            const pg=document.createElement('span');
            pg.className='pdf-outline-pg';
            pg.textContent='P'+(item.pageIndex+1);
            row.append(pg);
            row.onclick=()=>gotoPdfPage(tab.path,item.pageIndex);
          }else{
            row.disabled=true;
          }
          nodeEl.append(row);
          if(item.items?.length){
            const kids=document.createElement('div');
            kids.className='pdf-outline-kids';
            kids.append(build(item.items));
            nodeEl.append(kids);
          }
          frag.append(nodeEl);
        }
        return frag;
      };
      tree.append(build(toc));
      el.append(tree);
    }
    if(st.bookmarks.length){
      const label=document.createElement('div');
      label.className='reader-outline-title';
      label.textContent='书签';
      el.append(label);
      for(const b of st.bookmarks){
        const row=document.createElement('div');
        row.className='reader-bookmark';
        row.append(button(b.title,()=>gotoPdfPage(tab.path,b.index)),button('删除',()=>removePdfBookmark(tab.path,b.id)));
        el.append(row);
      }
    }
  }

  function getComicLayout(){return comicLayout;}
  function setComicLayout(mode){if(!['single','double','strip'].includes(mode))return comicLayout;comicLayout=mode;try{localStorage.setItem(COMIC_LAYOUT_KEY,mode);}catch{}if(live&&!live.disposed&&live.tab?.readerInfo?.kind==='comic'){for(const btn of live.host.querySelectorAll('[data-comic-layout]'))btn.setAttribute('aria-pressed',String(btn.dataset.comicLayout===mode));paint(live,null).catch(e=>showError(live,e));}return comicLayout;}

  function ttsAvailable(){return typeof window.speechSynthesis!=='undefined'&&typeof window.SpeechSynthesisUtterance==='function';}
  function clearTtsHighlight(){if(live?.article)for(const p of live.article.querySelectorAll('.reader-tts-active'))p.classList.remove('reader-tts-active');}
  function highlightTtsPara(){clearTtsHighlight();if(!tts.active||!live?.article||normalize(live.tab?.path)!==normalize(tts.bookPath)||(live.tab?.readerIndex||0)!==tts.chapterIndex)return;const ps=[...live.article.querySelectorAll('p')].filter(p=>p.textContent.trim());const target=ps[tts.paraIndex];if(target){target.classList.add('reader-tts-active');if(!live.userScrolled)target.scrollIntoView?.({block:'nearest',behavior:'smooth'});}}
  function syncTtsUi(){
    const bar=document.getElementById('sb-tts');
    if(bar){
      bar.hidden=!tts.active;
      if(tts.active){
        const titleEl=document.getElementById('sb-tts-title');
        const chapLabel=tts.totalChapters?` · ${tts.chapterIndex+1}/${tts.totalChapters}`:'';
        if(titleEl)titleEl.textContent=(tts.paused?'已暂停：':'正在朗读：')+'《'+tts.bookTitle+'》'+chapLabel;
        const toggleBtn=document.getElementById('sb-tts-toggle');
        if(toggleBtn){
          toggleBtn.title=tts.paused?'继续听书':'暂停听书';
          toggleBtn.setAttribute('aria-label',toggleBtn.title);
          toggleBtn.innerHTML=tts.paused?'<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3.5v9l8-4.5z"/></svg>':'<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 3.5v9M10.5 3.5v9"/></svg>';
          toggleBtn.onclick=()=>toggleTtsPause();
        }
        const stopBtn=document.getElementById('sb-tts-stop');
        if(stopBtn)stopBtn.onclick=()=>stopTts();
        const retBtn=document.getElementById('sb-tts-return');
        if(retBtn)retBtn.onclick=()=>returnToTtsBook();
      }
    }
    const tbBtn=live?.host?.querySelector('[data-reader-tts]');
    const isThisBook=tts.active&&normalize(live?.tab?.path)===normalize(tts.bookPath);
    if(tbBtn){
      tbBtn.textContent=isThisBook?(tts.paused?'继续听书':'暂停听书'):'TTS 听书';
      tbBtn.setAttribute('aria-pressed',String(isThisBook));
    }
    const footTtsBtn=live?.host?.querySelector('[data-reader-tts-foot]');
    if(footTtsBtn){
      footTtsBtn.setAttribute('aria-pressed',String(isThisBook));
      footTtsBtn.classList.toggle('active',isThisBook);
      footTtsBtn.title=isThisBook?(tts.paused?'继续听书':'暂停听书'):'听书朗读';
    }
    highlightTtsPara();
  }
  async function returnToTtsBook(){
    if(!tts.active||!tts.bookPath)return;
    if(tts.spaceMode==='bookshelf'&&window.App?.getSpaceMode?.()!=='bookshelf'){
      if(tts.workspaceRoot&&window.App?.openBookshelfLibrary)await App.openBookshelfLibrary(tts.workspaceRoot);
      else App.switchTool?.('bookshelf');
    }
    await open(tts.bookPath);
    if(live?.tab&&normalize(live.tab.path)===normalize(tts.bookPath)&&live.tab.readerIndex!==tts.chapterIndex){
      await goto(tts.chapterIndex);
    }
  }
  async function loadTtsNextChapter(){
    const seq=tts.seq;
    const nextIdx=tts.chapterIndex+1;
    if(nextIdx>=tts.totalChapters){stopTts();return;}
    tts.chapterIndex=nextIdx;
    tts.paraIndex=0;
    if(live&&!live.disposed&&normalize(live.tab?.path)===normalize(tts.bookPath)&&window.Viewer?.activeTab===live.tab){
      await goto(nextIdx);
      if(!tts.active||tts.seq!==seq)return;
      tts.paragraphs=[...live.article.querySelectorAll('p')].map(p=>p.textContent.trim()).filter(Boolean);
      speakCurrentPara();
      return;
    }
    // 已切回开发/学习空间：后台独立会话续读下一章，不中断听书
    if(!tts.bgSession&&window.myIDE?.reader?.open){
      const opened=await myIDE.reader.open(tts.bookPath);
      if(!tts.active||tts.seq!==seq){if(opened?.session)myIDE.reader.close(opened.session).catch(()=>{});return;}
      if(!opened?.ok){stopTts();MI.toast(opened?.error||'听书续读失败','err');return;}
      tts.bgSession=opened.session;
    }
    if(!tts.bgSession||!window.myIDE?.reader?.page){stopTts();return;}
    const page=await myIDE.reader.page(tts.bgSession,nextIdx);
    if(!tts.active||tts.seq!==seq)return;
    if(!page?.ok){stopTts();MI.toast(page?.error||'听书翻章失败','err');return;}
    tts.paragraphs=(page.blocks||[]).filter(b=>b.type==='text').flatMap(b=>String(b.text||'').split(/\n+/)).map(s=>s.trim()).filter(Boolean);
    const found=findRecordByPath(tts.bookPath);
    if(found?.r){found.r.index=nextIdx;found.r.chapterTitle=tts.chapters[nextIdx]?.title||'';found.r.updated=Date.now();persist(found.store);}
    speakCurrentPara();
  }
  function speakCurrentPara(){
    if(!tts.active||tts.paused)return;
    if(!ttsAvailable()){stopTts();MI.toast('当前环境不支持本地语音合成（TTS）','info');return;}
    while(tts.paraIndex<tts.paragraphs.length&&!tts.paragraphs[tts.paraIndex])tts.paraIndex++;
    if(tts.paraIndex>=tts.paragraphs.length){void loadTtsNextChapter();return;}
    syncTtsUi();
    const seq=++tts.seq;
    try{window.speechSynthesis.cancel();}catch{}
    const u=new window.SpeechSynthesisUtterance(tts.paragraphs[tts.paraIndex]);
    u.rate=tts.rate;
    u.lang='zh-CN';
    tts.utterance=u;
    u.onend=()=>{if(!tts.active||tts.paused||tts.seq!==seq)return;tts.paraIndex++;speakCurrentPara();};
    u.onerror=(ev)=>{if(!tts.active||tts.seq!==seq)return;if(ev?.error==='interrupted'||ev?.error==='canceled')return;stopTts();MI.toast('语音朗读不可用，请检查系统语音包','info');};
    try{window.speechSynthesis.speak(u);}catch{stopTts();MI.toast('当前环境无法启动语音朗读','info');}
  }
  function startTts(tab=live?.tab){
    if(!tab?.readerInfo||tab.readerInfo.kind==='comic'){MI.toast('当前书籍格式暂不支持听书','info');return {ok:false};}
    if(!ttsAvailable()){MI.toast('当前环境不支持本地语音合成（TTS）','info');return {ok:false,unsupported:true};}
    if(tts.active&&normalize(tts.bookPath)===normalize(tab.path)){toggleTtsPause();return {ok:true,paused:tts.paused};}
    stopTts();
    let paras=[];
    if(live?.tab===tab&&live.article){
      paras=[...live.article.querySelectorAll('p')].map(p=>p.textContent.trim()).filter(Boolean);
    }else if(tab.readerPage?.blocks){
      paras=tab.readerPage.blocks.filter(b=>b.type==='text').flatMap(b=>String(b.text||'').split(/\n+/)).map(s=>s.trim()).filter(Boolean);
    }
    if(!paras.length){MI.toast('当前章节没有可朗读的文字','info');return {ok:false};}
    tts.active=true;tts.paused=false;tts.bookPath=tab.path;tts.bookTitle=tab.readerInfo.title||tab.name;tts.chapterIndex=tab.readerIndex||0;tts.totalChapters=tab.readerInfo.chapters.length;tts.chapters=tab.readerInfo.chapters.slice();tts.paragraphs=paras;tts.paraIndex=0;tts.workspaceRoot=tab.readerWorkspace||getCustomLibraryRoot()||null;tts.spaceMode=window.App?.getSpaceMode?.()||'dev';
    speakCurrentPara();
    return {ok:true};
  }
  function toggleTtsPause(){
    if(!tts.active)return;
    tts.paused=!tts.paused;
    if(tts.paused){tts.seq++;try{window.speechSynthesis?.cancel?.();}catch{}syncTtsUi();}
    else speakCurrentPara();
  }
  function stopTts(){
    tts.seq++;tts.active=false;tts.paused=false;tts.utterance=null;tts.paragraphs=[];
    try{window.speechSynthesis?.cancel?.();}catch{}
    if(tts.bgSession){myIDE.reader?.close?.(tts.bgSession).catch(()=>{});tts.bgSession=null;}
    clearTtsHighlight();syncTtsUi();
  }
  function setTtsRate(rate){
    const val=Number(rate);if(![0.8,1,1.25,1.5,2].includes(val))return tts.rate;
    tts.rate=val;try{localStorage.setItem(TTS_RATE_KEY,String(val));}catch{}
    if(tts.active&&!tts.paused)speakCurrentPara();
    return tts.rate;
  }

  function askAiWithContext(mode='explain',customExcerpt=''){
    const tab=live?.tab||currentTab();
    const bookTitle=tab?.readerInfo?.title||tab?.name||'当前书籍';
    const chapterIndex=tab?.readerIndex||0;
    const chapterTitle=tab?.readerInfo?.chapters?.[chapterIndex]?.title||(tab?.path&&/\.pdf$/i.test(tab.path)?'第 '+(getPdfState(tab.path).index+1)+' 页':'');
    let excerpt=String(customExcerpt||'').trim();
    if(!excerpt){try{excerpt=selectedText(tab).text;}catch{}}
    if(!excerpt&&live?.article){excerpt=[...live.article.querySelectorAll('p')].map(p=>p.textContent.trim()).filter(Boolean).join('\n').slice(0,2600);}
    const prompts={
      explain: excerpt?'请结合上下文深入解析这段内容的核心含义与作用：\n\n「'+excerpt.slice(0,800)+'」':'请深入解析当前章节的核心内容与写作意图。',
      summary: '请为《'+bookTitle+'》当前章节「'+chapterTitle+'」做结构化精讲：梳理核心观点、关键情节与值得记录的要点（回答可直接点击「存入本书笔记」保存）。',
      diagram: '请基于当前章节内容提取关键人物或核心概念之间的脉络关系，并生成可直接导入的 `.drawio` XML 关系图。',
      translate: excerpt?'请将以下片段精准翻译为流畅自然的简体中文，并简要解释其中难句或文化背景：\n\n'+excerpt.slice(0,1200):'请翻译当前章节中的关键难句并解析语法与语义要点。',
      feynman: '请围绕当前章节「'+chapterTitle+'」设计 3 道费曼自测题（由浅入深），先提出问题并给出隐藏/参考答案要点，帮助检验理解。',
    };
    return window.AiPanel?.askWithReaderContext?.({
      prompt: prompts[mode]||prompts.explain,
      bookTitle,
      chapterTitle,
      excerpt,
      bookPath: tab?.path||'',
      autoSend: true,
    })||false;
  }

  function button(label,action,cls=''){const b=document.createElement('button');b.type='button';b.className='reader-button '+cls;b.textContent=label;b.onclick=e=>Promise.resolve().then(()=>{if(b.isConnected)return action(e);}).catch(e=>MI.toast(e.message,'err'));return b;}
  function apply(){if(!live)return;const p=context(live.tab).preferences;live.host.dataset.theme=p.theme;live.host.style.setProperty('--reader-font',p.fontSize+'px');live.host.style.setProperty('--reader-leading',p.lineHeight);live.host.style.setProperty('--reader-width',p.width+'px');live.host.style.setProperty('--reader-family',fonts[p.fontFamily]?.[1]||fonts.serif[1]);live.host.style.setProperty('--reader-tracking',(p.letterSpacing||0)+'px');live.host.style.setProperty('--reader-para-gap',(p.paragraphSpacing||1)+'em');live.host.dataset.kind=live.tab.readerInfo?.kind||'text';const isText=live.tab.readerInfo?.kind!=='comic';live.host.classList.toggle('is-paginated',isText&&p.layoutMode==='paginated');live.host.classList.toggle('is-focus',!!p.focusMode);const focusBtn=live.host.querySelector('[data-reader-focus]');if(focusBtn)focusBtn.setAttribute('aria-pressed',String(!!p.focusMode));if(isText&&!live.loading)window.ReaderPlus?.applyArticleTransforms?.(live.article,{scriptMode:p.scriptMode||'off',bionic:!!p.bionic});}
  function setPreferences(value,defer=false){const store=context(live?.tab);const a=anchor();store.preferences={...store.preferences,...sanitize(value)};clearTimeout(store.preferenceTimer);if(defer)store.preferenceTimer=setTimeout(()=>persist(store),180);else persist(store);apply();restore(a);if(live&&!live.loading)window.ReaderNotes?.painted?.(live.notes);return {...store.preferences};}
  function restore(a){if(!live?.scroll?.isConnected)return;if(a?.end){live.scroll.scrollTop=live.scroll.scrollHeight;return;}const el=live.article.children[a?.block||0];if(el)live.scroll.scrollTop+=el.getBoundingClientRect().top-live.scroll.getBoundingClientRect().top+(a?.fraction||0)*el.getBoundingClientRect().height;}
  function settings(parent,tab){
    const box=document.createElement('details');box.className='reader-settings';const summary=document.createElement('summary');summary.textContent='阅读设置';summary.setAttribute('aria-label','阅读设置');summary.title='阅读设置';box.append(summary);
    const controls=document.createElement('div');controls.className='reader-setting-popover';controls.setAttribute('aria-label','阅读设置');
    const title=document.createElement('strong');title.textContent='阅读外观';controls.append(title);const bindings=[];
    const refresh=()=>{const p=context(tab).preferences;for(const fn of bindings)fn(p);};
    const update=value=>{setPreferences(value,true);refresh();};
    const comic=tab.readerInfo?.kind==='comic';
    if(!comic){
      const label=document.createElement('label');label.className='reader-font-label';label.textContent='字体';const select=document.createElement('select');select.setAttribute('aria-label','字体');select.dataset.readerFont='';
      for(const [id,[name,family]]of Object.entries(fonts)){const option=document.createElement('option');option.value=id;option.textContent=name;option.style.fontFamily=family;select.append(option);}select.onchange=()=>update({fontFamily:select.value});label.append(select);controls.append(label);bindings.push(p=>select.value=p.fontFamily);
      for(const [field,name,min,max,step,unit]of [['fontSize','字号',12,36,1,'px'],['lineHeight','行距',1.2,2.6,.1,'倍'],['width','内容宽度',320,1400,20,'px'],['letterSpacing','字距',0,4,.5,'px'],['paragraphSpacing','段距',0.4,2.2,.1,'em']]){
        const row=document.createElement('div');row.className='reader-range-setting';const heading=document.createElement('div');const label=document.createElement('label');const input=document.createElement('input');input.type='range';input.id='reader-setting-'+field;input.min=min;input.max=max;input.step=step;input.setAttribute('aria-label',name);label.htmlFor=input.id;label.textContent=name;const output=document.createElement('output');output.htmlFor=input.id;heading.append(label,output);
        const line=document.createElement('div');line.className='reader-range-controls';const move=delta=>update({[field]:Math.max(min,Math.min(max,Number((context(tab).preferences[field]+delta*step).toFixed(2))))});const down=button('',()=>move(-1)),up=button('',()=>move(1));down.innerHTML='<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8h9"/></svg>';up.innerHTML='<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.5v9M3.5 8h9"/></svg>';down.setAttribute('aria-label','减小'+name);up.setAttribute('aria-label','增大'+name);line.append(down,input,up);input.oninput=()=>update({[field]:Number(input.value)});input.onchange=()=>{clearTimeout(context(tab).preferenceTimer);persist(context(tab));};bindings.push(p=>{const cur=Number.isFinite(p[field])?p[field]:defaults[field];input.value=cur;output.value=cur+unit;down.disabled=cur<=min;up.disabled=cur>=max;});row.append(heading,line);controls.append(row);
      }
      const modeLbl=document.createElement('label');modeLbl.textContent='阅读排版';const modeSel=document.createElement('select');modeSel.setAttribute('aria-label','阅读排版');modeSel.dataset.readerLayout='';for(const [id,name]of [['scroll','连续滚动'],['paginated','分页仿真翻页']]){const o=document.createElement('option');o.value=id;o.textContent=name;modeSel.append(o);}modeSel.onchange=()=>update({layoutMode:modeSel.value});modeLbl.append(modeSel);controls.append(modeLbl);bindings.push(p=>modeSel.value=p.layoutMode||'scroll');
      const scriptLbl=document.createElement('label');scriptLbl.textContent='简繁转换';const scriptSel=document.createElement('select');scriptSel.setAttribute('aria-label','简繁转换');scriptSel.dataset.readerScript='';for(const [id,name]of [['off','保持原文'],['t2s','转为简体'],['s2t','转为繁体']]){const o=document.createElement('option');o.value=id;o.textContent=name;scriptSel.append(o);}scriptSel.onchange=()=>update({scriptMode:scriptSel.value});scriptLbl.append(scriptSel);controls.append(scriptLbl);bindings.push(p=>scriptSel.value=p.scriptMode||'off');
      const bioLbl=document.createElement('label');bioLbl.textContent='Bionic 仿生阅读（英文词首加粗）';const bioChk=document.createElement('input');bioChk.type='checkbox';bioChk.dataset.readerBionic='';bioChk.onchange=()=>update({bionic:bioChk.checked});bioLbl.append(bioChk);controls.append(bioLbl);bindings.push(p=>{bioChk.checked=!!p.bionic;});
    }
    const themes=document.createElement('div');themes.className='reader-theme-options';themes.setAttribute('role','group');themes.setAttribute('aria-label','阅读背景');for(const [id,name]of [['paper','纸张'],['sepia','羊皮纸'],['green','护眼绿'],['eink','墨水屏'],['dark','深色'],['oled','纯黑'],['system','跟随']]){const choice=button(name,()=>update({theme:id}));choice.dataset.readerTheme=id;bindings.push(p=>choice.setAttribute('aria-pressed',String(p.theme===id)));themes.append(choice);}controls.append(themes);
    if(comic){const label=document.createElement('label');label.textContent='翻页方向';const select=document.createElement('select');select.setAttribute('aria-label','漫画翻页');for(const [id,name]of [['ltr','从左向右'],['rtl','从右向左']]){const o=document.createElement('option');o.value=id;o.textContent=name;select.append(o);}select.onchange=()=>update({direction:select.value});label.append(select);controls.append(label);bindings.push(p=>select.value=p.direction);}
    const footer=document.createElement('div');footer.className='reader-setting-footer';footer.append(button('恢复默认',()=>update(defaults)),button('重新读取',()=>reload(tab)));controls.append(footer);box.append(controls);parent.append(box);box.addEventListener('toggle',()=>{if(box.open){refresh();const rect=summary.getBoundingClientRect(),bounds=parent.closest('.reader-view').getBoundingClientRect();controls.style.left=Math.max(4,Math.min(bounds.width-controls.offsetWidth-4,rect.right-bounds.left-controls.offsetWidth))+'px';controls.style.top=(rect.bottom-bounds.top+6)+'px';controls.style.maxHeight=Math.max(80,bounds.bottom-rect.bottom-14)+'px';}});refresh();return box;
  }
  function dispose(view){if(view.disposed)return;window.ReaderNotes?.detach(view.notes);view.parallel?.dispose?.();clearInterval(view.readingTimer);save(view.tab);view.disposed=true;view.events?.abort();clearTimeout(view.timer);view.observer?.disconnect();for(const url of view.urls)URL.revokeObjectURL(url);view.preloadMap?.clear();if(live===view)live=null;}
  function mount(tab,parent){const host=document.createElement('section');host.className='reader-view';host.setAttribute('aria-label','书籍阅读器');const toolbar=document.createElement('div');toolbar.className='reader-toolbar';const title=document.createElement('strong');title.textContent=tab.readerInfo?.title||tab.name;title.title=title.textContent;const goShelf=()=>window.ReadingSpace?.isActive?.()?window.ReadingSpace.showShelf():App.showTool('bookshelf');const goOutline=()=>window.ReadingSpace?.isActive?.()?window.ReadingSpace.showOutline():App.showTool('outline');toolbar.append(button('书架',goShelf),button('目录',goOutline),title);
    const comic=tab.readerInfo?.kind==='comic';
    let searchToggleBtn=null;
    if(comic){
      const layoutSeg=document.createElement('div');layoutSeg.className='reader-comic-layout';layoutSeg.setAttribute('role','group');layoutSeg.setAttribute('aria-label','漫画布局');
      for(const [id,lbl]of [['single','单页'],['double','日漫双页'],['strip','条漫竖滑']]){const b=button(lbl,()=>setComicLayout(id),'reader-comic-seg');b.dataset.comicLayout=id;b.setAttribute('aria-pressed',String(comicLayout===id));layoutSeg.append(b);}
      toolbar.append(layoutSeg);
    }else{
      searchToggleBtn=button('搜索',()=>{if(live)toggleBookSearch(live);},'reader-secondary');searchToggleBtn.dataset.readerSearch='';searchToggleBtn.title='全书跨章搜索 (Ctrl+F)';
      const ttsBtn=button(tts.active&&normalize(tts.bookPath)===normalize(tab.path)?(tts.paused?'继续听书':'暂停听书'):'TTS 听书',()=>startTts(tab),'reader-secondary');ttsBtn.dataset.readerTts='';ttsBtn.setAttribute('aria-pressed',String(tts.active&&normalize(tts.bookPath)===normalize(tab.path)));
      const rateSel=document.createElement('select');rateSel.className='reader-tts-rate reader-secondary';rateSel.setAttribute('aria-label','朗读倍速');rateSel.title='朗读倍速';
      for(const r of [0.8,1,1.25,1.5,2]){const o=document.createElement('option');o.value=String(r);o.textContent=r.toFixed(r===1||r===2?1:2).replace(/\.00$/,'.0')+'x';if(tts.rate===r)o.selected=true;rateSel.append(o);}
      rateSel.onchange=()=>setTtsRate(rateSel.value);
      const aiDetails=document.createElement('details');aiDetails.className='reader-ai-menu reader-secondary';
      const aiSummary=document.createElement('summary');aiSummary.textContent='✦ AI 伴读 ▾';aiSummary.title='AI 伴读：章节精讲 / 关系图 / 难句翻译 / 自测题';
      const aiPop=document.createElement('div');aiPop.className='reader-ai-popover';
      for(const [mode,lbl]of [['summary','章节精讲'],['diagram','提取人物/概念关系图 (.drawio)'],['translate','难句翻译'],['feynman','费曼自测题']]){
        aiPop.append(button(lbl,()=>{aiDetails.open=false;askAiWithContext(mode);}));
      }
      aiDetails.append(aiSummary,aiPop);
      aiDetails.addEventListener('toggle',()=>{if(aiDetails.open){const r=aiSummary.getBoundingClientRect(),bounds=host.getBoundingClientRect();aiPop.style.left=Math.max(4,Math.min(bounds.width-aiPop.offsetWidth-4,r.right-bounds.left-aiPop.offsetWidth))+'px';aiPop.style.top=(r.bottom-bounds.top+6)+'px';}});
      toolbar.append(searchToggleBtn,ttsBtn,rateSel,aiDetails);
    }
    const parallelBtn=button('平行',()=>{live?.parallel?.toggle();},'reader-secondary');parallelBtn.dataset.readerParallel='';parallelBtn.title='双书平行对照阅读（支持联动翻页）';parallelBtn.setAttribute('aria-pressed','false');
    const focusBtn=button('专注',()=>{setPreferences({focusMode:!context(tab).preferences.focusMode});},'reader-secondary');focusBtn.dataset.readerFocus='';focusBtn.title='沉浸阅读模式（Alt+F，自动隐藏工具栏，悬停边缘呼出）';focusBtn.setAttribute('aria-pressed',String(!!context(tab).preferences.focusMode));
    toolbar.append(parallelBtn,focusBtn);
    const settingBox=settings(toolbar,tab);toolbar.append(button('书签',()=>bookmark(),'reader-secondary'));const more=document.createElement('details');more.className='reader-more';const moreSummary=document.createElement('summary');moreSummary.textContent='更多';more.append(moreSummary);const moreMenu=document.createElement('div');moreMenu.className='reader-more-menu';moreMenu.append(button('书架',()=>{more.open=false;goShelf();}),button('目录',()=>{more.open=false;goOutline();}),button('添加书签',()=>{more.open=false;bookmark();}),button('全书搜索',()=>{more.open=false;if(live)toggleBookSearch(live,true);}),button('双书平行对照',()=>{more.open=false;live?.parallel?.toggle();}),button('切换沉浸专注',()=>{more.open=false;setPreferences({focusMode:!context(tab).preferences.focusMode});}));more.append(moreMenu);more.addEventListener('toggle',()=>{if(more.open){const r=moreSummary.getBoundingClientRect(),bounds=host.getBoundingClientRect();moreMenu.style.left=Math.max(4,Math.min(bounds.width-moreMenu.offsetWidth-4,r.right-bounds.left-moreMenu.offsetWidth))+'px';moreMenu.style.top=(r.bottom-bounds.top+6)+'px';}});toolbar.append(more);
    const hotTop=document.createElement('div');hotTop.className='rp-focus-hotspot-top';
    const hotBottom=document.createElement('div');hotBottom.className='rp-focus-hotspot-bottom';
    hotTop.addEventListener('pointerenter',()=>host.classList.add('is-chrome-peek'));
    toolbar.addEventListener('pointerleave',()=>host.classList.remove('is-chrome-peek'));
    hotBottom.addEventListener('pointerenter',()=>host.classList.add('is-chrome-peek-bottom'));
    host.append(hotTop,toolbar);
    const scroll=document.createElement('div');scroll.className='reader-scroll';scroll.tabIndex=0;const article=document.createElement('article');article.className='reader-article';scroll.append(article);const body=document.createElement('div');body.className='reader-body';const viewport=document.createElement('div');viewport.className='reader-viewport';viewport.append(scroll);body.append(viewport);host.append(body);
    const searchPanel=document.createElement('div');searchPanel.className='rp-book-search';searchPanel.hidden=true;searchPanel.setAttribute('aria-label','全书搜索');
    searchPanel.innerHTML='<div class="rp-book-search-head"><input type="search" data-rp-search-input placeholder="全书跨章搜索关键词（回车搜索）"><button type="button" class="reader-button" data-rp-search-close>✕</button></div><div class="rp-book-search-status" data-rp-search-status>输入关键词跨章节检索</div><div class="rp-book-search-list" data-rp-search-list></div>';
    host.append(searchPanel);
    const footer=document.createElement('div');footer.className='reader-footer';
    const previous=button('«',()=>goto(Math.max(0,(tab.readerIndex||0)-1)),'reader-foot-icon');previous.title=comic?'上一页':'上一章';previous.setAttribute('aria-label',previous.title);
    const pagePrev=button('‹',()=>turnPage(-1,false),'reader-foot-icon');pagePrev.title='上一屏';pagePrev.setAttribute('aria-label','上一屏');
    const histBack=button('↩',()=>{if(live)stepHistory(live,-1);},'reader-foot-icon');histBack.title='返回上一阅读位置';histBack.setAttribute('aria-label','返回上一阅读位置');histBack.disabled=true;
    const histFwd=button('↪',()=>{if(live)stepHistory(live,1);},'reader-foot-icon');histFwd.title='前进到下一阅读位置';histFwd.setAttribute('aria-label','前进到下一阅读位置');histFwd.disabled=true;
    const position=document.createElement('span');position.className='reader-foot-pos';position.setAttribute('aria-live','polite');
    const scrubberWrap=document.createElement('div');scrubberWrap.className='reader-footer-scrubber';
    const scrubber=document.createElement('input');scrubber.type='range';scrubber.min='0';scrubber.max='0';scrubber.value='0';scrubber.className='rp-scrubber-range';scrubber.setAttribute('aria-label','阅读进度滑块');
    const scrubberMeta=document.createElement('span');scrubberMeta.className='rp-scrubber-meta';
    const scrubberTip=document.createElement('div');scrubberTip.className='rp-scrubber-tip';scrubberTip.hidden=true;
    scrubberWrap.append(scrubber,scrubberMeta);
    const footTts=comic?null:button('',()=>startTts(tab),'reader-foot-icon');
    if(footTts){footTts.dataset.readerTtsFoot='';footTts.title='听书朗读';footTts.setAttribute('aria-label','听书朗读');footTts.innerHTML='<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 9v3a1.5 1.5 0 0 0 1.5 1.5h.5V8.5H4.5A1.5 1.5 0 0 0 3 9zm10 0v3a1.5 1.5 0 0 1-1.5 1.5H11V8.5h.5A1.5 1.5 0 0 1 13 9zM3 9V8a5 5 0 0 1 10 0v1"/></svg>';}
    const pageNext=button('›',()=>turnPage(1,false),'reader-foot-icon');pageNext.title='下一屏';pageNext.setAttribute('aria-label','下一屏');
    const next=button('»',()=>goto(Math.min((tab.readerInfo?.chapters?.length||1)-1,(tab.readerIndex||0)+1)),'reader-foot-icon');next.title=comic?'下一页':'下一章';next.setAttribute('aria-label',next.title);
    footer.append(previous,pagePrev,histBack,histFwd,position,scrubberWrap,...(footTts?[footTts]:[]),pageNext,next);
    footer.addEventListener('pointerleave',()=>host.classList.remove('is-chrome-peek-bottom'));
    host.append(scrubberTip,footer,hotBottom);parent.append(host);
    const view={host,scroll,viewport,article,settings:settingBox,events:new AbortController(),position,previous,next,histBack,histFwd,history:[],historyPos:-1,scrubber,scrubberMeta,scrubberTip,searchPanel,searchSeq:0,tab,urls:[],preloadMap:new Map(),stripLoaded:new Map(),disposed:false,loading:true,token:0};live=view;
    view.parallel=window.ReaderPlus?.createParallelController?.({
      hostEl:host,
      primaryBodyEl:body,
      getPrimaryProgress:()=>({index:tab.readerIndex||0,total:tab.readerInfo?.chapters?.length||0}),
      syncPrimary:({ratio})=>{const tot=tab.readerInfo?.chapters?.length||0;if(tot>1&&Number.isFinite(ratio))void goto(Math.round(ratio*(tot-1)));},
      onToggle:(opened)=>{parallelBtn.setAttribute('aria-pressed',String(opened));},
    })||null;
    view.readingTimer=setInterval(()=>{if(!view.disposed&&document.visibilityState!=='hidden'&&currentTab()===tab)window.ReaderPlus?.recordReadingTick?.(tab.path,15);},15000);
    scrubber.addEventListener('input',()=>{const tot=tab.readerInfo?.chapters?.length||0;if(!tot)return;const idx=Math.max(0,Math.min(tot-1,Number(scrubber.value)||0));const pct=Math.round(((idx+1)/tot)*100);scrubberTip.textContent=`${idx+1}/${tot} (${pct}%) · ${tab.readerInfo.chapters[idx]?.title||''}`;scrubberTip.hidden=false;});
    scrubber.addEventListener('change',()=>{scrubberTip.hidden=true;const idx=Number(scrubber.value)||0;if(idx!==(tab.readerIndex||0))void goto(idx);});
    searchPanel.querySelector('[data-rp-search-close]').onclick=()=>toggleBookSearch(view,false);
    const sInput=searchPanel.querySelector('[data-rp-search-input]');
    sInput.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();void runBookSearch(view,sInput.value);}else if(e.key==='Escape'){e.preventDefault();toggleBookSearch(view,false);}});
    host.previewDispose=()=>dispose(view);apply();view.notes=window.ReaderNotes?.mount(tab,body,toolbar);wireNavigation(view);
    scroll.addEventListener('wheel',e=>{view.userScrolled=true;if(host.classList.contains('is-paginated')&&!e.ctrlKey&&Math.abs(e.deltaY)>=12){e.preventDefault();void turnPage(e.deltaY>0?1:-1,false);}},{passive:false});scroll.addEventListener('touchmove',()=>{view.userScrolled=true;},{passive:true});
    scroll.addEventListener('scroll',()=>{if(tab.readerInfo?.kind==='comic'&&comicLayout==='strip'&&!view.loading){syncStripScrollIndex(view);}clearTimeout(view.timer);view.timer=setTimeout(()=>save(tab),200);});
    scroll.addEventListener('keydown',e=>{if(e.ctrlKey||e.metaKey||e.altKey||e.shiftKey||e.isComposing||e.target!==scroll)return;const delta=['ArrowRight','PageDown'].includes(e.key)?1:['ArrowLeft','PageUp'].includes(e.key)?-1:0;if(delta){e.preventDefault();turnPage(delta,e.key.startsWith('Arrow')).catch(err=>MI.toast(err.message,'err'));}});
    host.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='f'&&!comic){e.preventDefault();e.stopPropagation();toggleBookSearch(view,true);}else if(e.altKey&&e.key.toLowerCase()==='f'){e.preventDefault();setPreferences({focusMode:!context(tab).preferences.focusMode});}});
    if(tab.error||!tab.readerInfo){article.textContent=tab.error||'书籍读取失败';article.append(button('重新读取',async()=>{release(tab);await load(tab);if(currentTab()===tab){if(window.ReadingSpace?.isActive?.()&&tab.paneEl){tab.paneEl.replaceChildren();mount(tab,tab.paneEl);}else Viewer.renderActive();}}));view.loading=false;return;}
    paint(view,record(tab)?.anchor).catch(e=>showError(view,e));
  }
  function updateFooterScrubber(view,index,count){
    if(!view?.scrubber)return;
    const max=Math.max(0,(count||1)-1);
    view.scrubber.max=String(max);
    view.scrubber.value=String(Math.max(0,Math.min(max,index||0)));
    const pct=count?Math.round(((index+1)/count)*100):0;
    const rem=window.ReaderPlus?.estimateRemainingText?.(index,count,view.tab?.readerInfo?.kind||'text',view.tab?.path||'')||'';
    view.scrubberMeta.textContent=pct+'%'+(rem?' · '+rem:'');
  }
  function toggleBookSearch(view,force){
    if(!view?.searchPanel)return;
    const open=typeof force==='boolean'?force:view.searchPanel.hidden;
    view.searchPanel.hidden=!open;
    if(open){const inp=view.searchPanel.querySelector('[data-rp-search-input]');inp?.focus();inp?.select();}
  }
  async function runBookSearch(view,rawQuery){
    const q=String(rawQuery||'').trim();
    const list=view.searchPanel.querySelector('[data-rp-search-list]');
    const st=view.searchPanel.querySelector('[data-rp-search-status]');
    list.replaceChildren();
    const seq=++view.searchSeq;
    if(!q){st.textContent='输入关键词跨章节检索';return;}
    const info=view.tab?.readerInfo;
    if(!info?.session||!info.chapters?.length){st.textContent='当前书籍不支持全文检索';return;}
    const needle=q.toLowerCase();
    st.textContent='正在全书检索…';
    let hits=0;
    const maxHits=80;
    for(let i=0;i<info.chapters.length;i++){
      if(view.disposed||view.searchSeq!==seq)return;
      try{
        const pg=await myIDE.reader.page(info.session,i);
        if(view.disposed||view.searchSeq!==seq)return;
        if(!pg?.ok)continue;
        const full=(pg.blocks||[]).filter(b=>b.type==='text').map(b=>b.text).join('\n');
        const lower=full.toLowerCase();
        let pos=0;
        while((pos=lower.indexOf(needle,pos))>=0){
          hits++;
          const start=Math.max(0,pos-26),end=Math.min(full.length,pos+q.length+42);
          const item=document.createElement('button');
          item.type='button';item.className='rp-book-search-item';
          const chEl=document.createElement('span');chEl.className='rp-book-search-ch';chEl.textContent=`${i+1}. ${info.chapters[i]?.title||''}`;
          const snEl=document.createElement('span');snEl.className='rp-book-search-snip';
          const before=full.slice(start,pos),match=full.slice(pos,pos+q.length),after=full.slice(pos+q.length,end);
          snEl.append((start>0?'…':'')+before);
          const mk=document.createElement('mark');mk.textContent=match;snEl.append(mk,after+(end<full.length?'…':''));
          item.append(chEl,snEl);
          const chapterIdx=i,matchText=q;
          item.onclick=async()=>{
            await goto(chapterIdx);
            if(view.disposed)return;
            const targetP=[...view.article.querySelectorAll('p')].find(p=>p.textContent.toLowerCase().includes(matchText.toLowerCase()));
            if(targetP){targetP.scrollIntoView?.({block:'center',behavior:'smooth'});targetP.classList.add('reader-tts-active');setTimeout(()=>targetP.classList.remove('reader-tts-active'),2200);}
          };
          list.append(item);
          if(hits>=maxHits)break;
          pos+=q.length;
        }
        if(hits>=maxHits)break;
      }catch{}
      if(i%8===7)st.textContent=`正在检索 (${i+1}/${info.chapters.length} 章)，已命中 ${hits} 处…`;
    }
    if(view.disposed||view.searchSeq!==seq)return;
    st.textContent=hits?(hits>=maxHits?`已显示前 ${maxHits} 处匹配`:`全书共找到 ${hits} 处匹配`):'全书未找到匹配内容';
  }
  function wireNavigation(view){
    const {settings,events,viewport,scroll,article}=view,signal=events.signal;
    const menus=()=>[settings,view.host.querySelector('.reader-more'),view.host.querySelector('.reader-ai-menu')];
    // 只保留当前阅读视图的监听器，切文档即释放，不让旧弹窗继续拦截按键。
    document.addEventListener('pointerdown',e=>{for(const menu of menus())if(menu?.open&&!menu.contains(e.target))menu.open=false;},{capture:true,signal});
    document.addEventListener('focusin',e=>{for(const menu of menus())if(menu?.open&&!menu.contains(e.target))menu.open=false;},{signal});
    document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!e.isComposing){const menu=menus().find(m=>m?.open);if(menu){e.preventDefault();e.stopImmediatePropagation();menu.open=false;menu.querySelector('summary').focus();}}},{capture:true,signal});
    for(const [side,delta]of [['left',-1],['right',1]]){
      const edge=button('',()=>{if(view.edgeHadSelection){view.edgeHadSelection=false;return;}return turnPage(delta);},'reader-edge reader-edge-'+side);
      edge.setAttribute('aria-label',side==='left'?'向左翻页':'向右翻页');edge.title=(side==='left'?'向左':'向右')+'翻页：先翻一屏，到边界切换章节';
      edge.innerHTML='<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="'+(side==='left'?'m10 3-5 5 5 5':'m6 3 5 5-5 5')+'"/></svg>';
      edge.addEventListener('pointerdown',e=>{view.edgeStart={x:e.clientX,y:e.clientY};const selection=window.getSelection();view.edgeHadSelection=!!selection&&!selection.isCollapsed&&article.contains(selection.anchorNode);},{signal});edge.addEventListener('pointerup',e=>{if(view.edgeStart&&Math.hypot(e.clientX-view.edgeStart.x,e.clientY-view.edgeStart.y)>5)view.edgeHadSelection=true;},{signal});viewport.append(edge);
    }
    scroll.addEventListener('pointerdown',e=>{view.pointerStart={x:e.clientX,y:e.clientY};},{signal});
    scroll.addEventListener('click',e=>{
      if(view.pointerStart&&Math.hypot(e.clientX-view.pointerStart.x,e.clientY-view.pointerStart.y)>5)return;
      if(e.button||e.ctrlKey||e.metaKey||e.shiftKey||e.altKey||e.detail>1||e.target.closest('button,a,input,select,textarea'))return;
      const selection=window.getSelection();if(selection&&!selection.isCollapsed)return;
      const area=scroll.getBoundingClientRect(),text=article.getBoundingClientRect();
      if(e.clientX>=area.right-scroll.offsetWidth+scroll.clientWidth)return; // 滚动条不能触发翻页。
      if(e.clientX<text.left)turnPage(-1).catch(err=>MI.toast(err.message,'err'));
      else if(e.clientX>text.right)turnPage(1).catch(err=>MI.toast(err.message,'err'));
    },{signal});
  }
  async function turnPage(delta,physical=true){
    const view=live;if(!view||view.disposed||view.loading||view.turning||window.Modal?.stack?.length)return {moved:false};
    const tab=view.tab;if(currentTab()!==tab||window.App?.getPageContext?.().id!=='reader')return {moved:false};
    const comic=tab.readerInfo?.kind==='comic';
    if(physical&&comic&&context(tab).preferences.direction==='rtl')delta=-delta;
    if(comic&&comicLayout==='strip'){
      const scroll=view.scroll,max=Math.max(0,scroll.scrollHeight-scroll.clientHeight),top=scroll.scrollTop;
      const nextTop=Math.max(0,Math.min(max,top+delta*Math.max(1,scroll.clientHeight*.85)));
      if(Math.abs(nextTop-top)<2)return {moved:false};
      scroll.scrollTop=nextTop;view.userScrolled=true;syncStripScrollIndex(view);save(tab);return {moved:true,chapter:false};
    }
    const scroll=view.scroll;
    if(!comic&&view.host.classList.contains('is-paginated')){
      const maxX=Math.max(0,scroll.scrollWidth-scroll.clientWidth),left=scroll.scrollLeft;
      if(delta>0&&left<maxX-4||delta<0&&left>4){
        const stepX=Math.max(200,scroll.clientWidth-32);
        scroll.scrollLeft=Math.max(0,Math.min(maxX,left+delta*stepX));
        view.userScrolled=true;save(tab);return {moved:true,chapter:false};
      }
    }
    const max=Math.max(0,scroll.scrollHeight-scroll.clientHeight),top=scroll.scrollTop;
    if(!view.host.classList.contains('is-paginated')&&(delta>0&&top<max-2||delta<0&&top>2)){scroll.scrollTop=Math.max(0,Math.min(max,top+delta*Math.max(1,scroll.clientHeight*.9)));view.userScrolled=true;save(tab);return {moved:true,chapter:false};}
    const step=comic&&comicLayout==='double'?2:1;
    const cur=tab.readerIndex||0;
    const index=delta>0?cur+step:Math.max(0,cur-step);
    if(delta>0&&index>=tab.readerInfo.chapters.length)return {moved:false};
    if(delta<0&&cur===0)return {moved:false};
    view.turning=true;try{await goto(index,delta<0&&step===1?{end:true}:null);if(live===view&&!view.disposed&&delta<0&&step===1){scroll.scrollTop=scroll.scrollHeight;save(tab);}return {moved:true,chapter:true};}finally{view.turning=false;}
  }
  async function reload(tab=currentTab()){
    const view=live;if(!view||view.tab!==tab||view.disposed||currentTab()!==tab)throw Error('阅读标签已切换，请重新读取');if(view.reloading)return;
    const before=tab.readerInfo,generation=tab.readerGeneration,root=project();let opened;view.reloading=true;
    const current=()=>live===view&&!view.disposed&&currentTab()===tab&&tab.reader&&tab.readerInfo===before&&tab.readerGeneration===generation&&project()===root;
    try{
      await sync();if(!current())throw Error('阅读标签已切换，请重新读取');
      const notes=JSON.stringify(window.ReaderNotes?.snapshot());opened=await myIDE.reader.open(tab.path);if(!opened.ok)throw Error(opened.error||'书籍读取失败');
      await sync();if(!current()||notes!==JSON.stringify(window.ReaderNotes?.snapshot()))throw Error('阅读标签或笔记已变化，请重新读取');
      // 新会话就绪才替换旧画面；失败或切换期间不丢旧目录、笔记与阅读位置。
      dispose(view);install(tab,opened,{preserveUpdated:true});opened=null;tab.readerGeneration=(generation||0)+1;
      if(before)myIDE.reader.close(before.session).catch(()=>{});
      if(window.ReadingSpace?.isActive?.()&&tab.paneEl){tab.paneEl.replaceChildren();mount(tab,tab.paneEl);}else Viewer.renderActive();
      renderCurrentOutline();
      return {ok:true,total:tab.readerInfo.chapters.length};
    }finally{view.reloading=false;if(opened?.session)await myIDE.reader.close(opened.session).catch(()=>{});}
  }
  function showError(view,error){if(view.disposed)return;view.loading=false;view.article.replaceChildren();const text=document.createElement('p');text.textContent=error.message;view.article.append(text,button('重新读取',()=>reload(view.tab)));}
  function syncStripScrollIndex(view){
    if(!view?.article||view.disposed)return;
    const slots=[...view.article.querySelectorAll('.reader-comic-slot')];
    if(!slots.length)return;
    const top=view.scroll.getBoundingClientRect().top+40;
    let best=0;
    for(let i=0;i<slots.length;i++){
      const r=slots[i].getBoundingClientRect();
      if(r.bottom>top){best=i;break;}
      best=i;
    }
    const tab=view.tab,count=tab.readerInfo.chapters.length;
    if(tab.readerIndex!==best){
      tab.readerIndex=best;
      const rec=record(tab);
      if(rec){rec.index=best;rec.chapterTitle=tab.readerInfo.chapters[best]?.title||'';}
      view.position.textContent=(best+1)+' / '+count+' · '+tab.readerInfo.chapters[best].title;
      view.previous.disabled=best===0;
      view.next.disabled=best===count-1;
      renderCurrentOutline();
    }
  }
  function trimStripMemory(view,centerIdx){
    if(!view.stripLoaded||view.stripLoaded.size<=16)return;
    for(const [idx,entry]of view.stripLoaded){
      if(Math.abs(idx-centerIdx)<=10)continue;
      if(entry.url){URL.revokeObjectURL(entry.url);}
      entry.slot.replaceChildren();
      const ph=document.createElement('div');ph.className='reader-comic-placeholder';ph.textContent='第 '+(idx+1)+' 页';
      entry.slot.append(ph);
      delete entry.slot.dataset.loaded;
      view.stripLoaded.delete(idx);
      view.observer?.observe(entry.slot);
    }
  }
  function syncHistoryButtons(view){
    if(!view?.histBack||!view?.histFwd)return;
    view.histBack.disabled=view.historyPos<=0;
    view.histFwd.disabled=view.historyPos<0||view.historyPos>=view.history.length-1;
  }
  function pushHistory(view,index){
    if(!view||!Number.isSafeInteger(index))return;
    if(view.history[view.historyPos]===index){syncHistoryButtons(view);return;}
    view.history=view.history.slice(0,view.historyPos+1);
    view.history.push(index);
    if(view.history.length>50)view.history.shift();
    view.historyPos=view.history.length-1;
    syncHistoryButtons(view);
  }
  function stepHistory(view,delta){
    if(!view)return;
    const nextPos=view.historyPos+delta;
    if(nextPos<0||nextPos>=view.history.length)return;
    view.historyPos=nextPos;
    syncHistoryButtons(view);
    void goto(view.history[nextPos],null,{fromHistory:true});
  }
  function renderRichBlocks(article,richBlocks,observer){
    for(const block of richBlocks){
      if(block.type==='image'){
        const img=document.createElement('img');
        img.alt=block.alt||'书籍图片';
        img.dataset.resource=block.resource;
        article.append(img);
        observer.observe(img);
        continue;
      }
      if(block.type==='code'){
        const pre=document.createElement('pre');
        pre.className='reader-code-block';
        const code=document.createElement('code');
        const rawCode=String(block.text||'');
        if(block.lang)code.className='language-'+block.lang;
        if(window.hljs){
          try{
            const res=block.lang&&window.hljs.getLanguage?.(block.lang)
              ? window.hljs.highlight(rawCode,{language:block.lang,ignoreIllegals:true})
              : window.hljs.highlightAuto(rawCode,['python','javascript','typescript','java','cpp','c','go','rust','bash','sql','json','xml','css']);
            code.innerHTML=res.value;
            code.classList.add('hljs');
          }catch{code.textContent=rawCode;}
        }else{
          code.textContent=rawCode;
        }
        pre.append(code);
        article.append(pre);
        continue;
      }
      if(block.type==='text'){
        const tag=block.tag||'p';
        let el;
        if(/^h[1-4]$/.test(tag)){
          el=document.createElement(tag);
        }else if(tag==='h5'||tag==='h6'){
          el=document.createElement('h4');
        }else if(tag==='blockquote'){
          el=document.createElement('blockquote');
          el.className='reader-quote';
        }else{
          el=document.createElement('p');
          if(tag==='li')el.className='reader-li';
          else if(tag==='figcaption')el.className='reader-caption';
        }
        if(block.html)el.innerHTML=block.html;
        else el.textContent=block.text||'';
        article.append(el);
      }
    }
  }
  async function paint(view,at,opts={}){const token=++view.token,tab=view.tab;view.loading=true;view.userScrolled=false;tab.readerPage=null;view.observer?.disconnect();for(const url of view.urls)URL.revokeObjectURL(url);view.urls=[];view.stripLoaded?.clear();view.article.classList.remove('is-comic-double','is-comic-strip','is-rtl');view.article.textContent='正在读取…';const count=tab.readerInfo.chapters.length,index=tab.readerIndex||0,comic=tab.readerInfo.kind==='comic';view.previous.title=comic?'上一页':'上一章';view.next.title=comic?'下一页':'下一章';if(!opts.fromHistory)pushHistory(view,index);
    const alive=()=>!view.disposed&&view.token===token;
    const fetchResourceUrl=async(resourceName)=>{
      const cached=view.preloadMap?.get(resourceName);
      if(cached){view.preloadMap.delete(resourceName);view.urls.push(cached);return cached;}
      const data=await myIDE.reader.resource(tab.readerInfo.session,resourceName);
      if(!alive())return null;
      if(!data.ok)throw Error(data.error);
      const url=URL.createObjectURL(new Blob([data.bytes],{type:data.mime}));
      view.urls.push(url);
      return url;
    };

    if(comic&&comicLayout==='double'){
      const hasSecond=index+1<count;
      view.position.textContent=(hasSecond?(index+1)+'-'+(index+2):(index+1))+' / '+count+' · '+tab.readerInfo.chapters[index].title;
      view.previous.disabled=index===0;
      view.next.disabled=index+2>=count;
      const [p1,p2]=await Promise.all([
        myIDE.reader.page(tab.readerInfo.session,index),
        hasSecond?myIDE.reader.page(tab.readerInfo.session,index+1):Promise.resolve(null),
      ]);
      if(!alive())return;
      if(!p1.ok)throw Error(p1.error);
      if(p2&&!p2.ok)throw Error(p2.error);
      tab.readerPage=p1;
      view.article.replaceChildren();
      view.article.classList.add('is-comic-double');
      if(context(tab).preferences.direction==='rtl')view.article.classList.add('is-rtl');
      const pagesToDraw=[p1,p2].filter(Boolean);
      for(const pg of pagesToDraw){
        for(const block of pg.blocks||[]){
          if(block.type!=='image')continue;
          const img=document.createElement('img');img.alt=block.alt||'漫画页面';img.dataset.resource=block.resource;view.article.append(img);
          fetchResourceUrl(block.resource).then(url=>{if(url&&alive()){img.onerror=()=>{img.alt='图片解码失败';img.classList.add('reader-image-error');};img.src=url;}}).catch(e=>{if(alive()){img.alt=e.message;img.classList.add('reader-image-error');}});
        }
      }
      view.scroll.scrollTop=0;view.loading=false;updateFooterScrubber(view,index,count);renderCurrentOutline();
      // 预加载下两页
      for(const preIdx of [index+2,index+3]){
        if(preIdx>=count)continue;
        myIDE.reader.page(tab.readerInfo.session,preIdx).then(async pg=>{
          if(!alive()||!pg?.ok)return;
          const res=pg.blocks?.find(b=>b.type==='image')?.resource;
          if(!res||view.preloadMap.has(res)||view.preloadMap.size>=4)return;
          const data=await myIDE.reader.resource(tab.readerInfo.session,res);
          if(!alive()||!data?.ok)return;
          view.preloadMap.set(res,URL.createObjectURL(new Blob([data.bytes],{type:data.mime})));
        }).catch(()=>{});
      }
      return;
    }

    if(comic&&comicLayout==='strip'){
      view.position.textContent=(index+1)+' / '+count+' · '+tab.readerInfo.chapters[index].title;
      view.previous.disabled=index===0;
      view.next.disabled=index===count-1;
      view.article.replaceChildren();
      view.article.classList.add('is-comic-strip');
      const loadSlot=async(slot)=>{
        const slotIdx=Number(slot.dataset.comicIndex);
        if(!alive()||slot.dataset.loaded)return;
        slot.dataset.loaded='1';
        try{
          const pg=await myIDE.reader.page(tab.readerInfo.session,slotIdx);
          if(!alive()||!pg?.ok)throw Error(pg?.error||'读取失败');
          const block=pg.blocks?.find(b=>b.type==='image');
          if(!block)return;
          const data=await myIDE.reader.resource(tab.readerInfo.session,block.resource);
          if(!alive()||!data?.ok)throw Error(data?.error||'图片读取失败');
          const url=URL.createObjectURL(new Blob([data.bytes],{type:data.mime}));
          const img=document.createElement('img');img.alt='第 '+(slotIdx+1)+' 页';img.src=url;
          slot.replaceChildren(img);
          view.stripLoaded.set(slotIdx,{slot,url});
          trimStripMemory(view,tab.readerIndex||0);
        }catch(e){
          if(alive()){slot.textContent=e.message;slot.classList.add('reader-image-error');}
        }
      };
      view.observer=new IntersectionObserver(entries=>{
        for(const item of entries){
          if(item.isIntersecting){view.observer.unobserve(item.target);void loadSlot(item.target);}
        }
      },{root:view.scroll,rootMargin:'600px 0px'});
      for(let i=0;i<count;i++){
        const slot=document.createElement('div');
        slot.className='reader-comic-slot';
        slot.dataset.comicIndex=String(i);
        const ph=document.createElement('div');ph.className='reader-comic-placeholder';ph.textContent='第 '+(i+1)+' 页';
        slot.append(ph);
        view.article.append(slot);
        view.observer.observe(slot);
      }
      view.loading=false;updateFooterScrubber(view,index,count);
      const targetSlot=view.article.querySelector(`[data-comic-index="${index}"]`);
      if(targetSlot){
        void loadSlot(targetSlot);
        requestAnimationFrame(()=>{if(alive())targetSlot.scrollIntoView?.({block:'start'});});
      }
      renderCurrentOutline();
      return;
    }

    view.position.textContent=(index+1)+' / '+count+' · '+tab.readerInfo.chapters[index].title;view.previous.disabled=index===0;view.next.disabled=index===count-1;
    const page=await myIDE.reader.page(tab.readerInfo.session,index);if(view.disposed||view.token!==token)return;if(!page.ok)throw Error(page.error);tab.readerPage=page;view.article.replaceChildren();let pending=0;
    const loadImage=async img=>{if(!alive()||img.dataset.loading)return;img.dataset.loading='true';pending++;try{const url=await fetchResourceUrl(img.dataset.resource);if(!url||!alive())return;img.onload=()=>{if(alive()&&at&&!view.userScrolled)restore(at);};img.onerror=()=>{if(alive()){img.alt='图片解码失败';img.classList.add('reader-image-error');}};img.src=url;}catch(e){if(alive()){img.alt=e.message;img.classList.add('reader-image-error');}}finally{pending--;}};
    view.observer=new IntersectionObserver(entries=>{for(const item of entries)if(item.isIntersecting){view.observer.unobserve(item.target);loadImage(item.target);}}, {root:view.scroll,rootMargin:'400px'});
    if(Array.isArray(page.richBlocks)&&page.richBlocks.length){
      renderRichBlocks(view.article,page.richBlocks,view.observer);
    }else{
      for(const block of page.blocks){if(block.type==='text'){for(const text of block.text.split(/\n+/)){if(!text.trim())continue;const p=document.createElement('p');p.textContent=text;view.article.append(p);}}else if(block.type==='image'){const img=document.createElement('img');img.alt=block.alt||'书籍图片';img.dataset.resource=block.resource;view.article.append(img);view.observer.observe(img);}}
    }
    if(!view.article.children.length)view.article.textContent='本章没有可显示的文字或图片';
    const pref=context(tab).preferences;
    window.ReaderPlus?.applyArticleTransforms?.(view.article,{scriptMode:pref.scriptMode||'off',bionic:!!pref.bionic});
    view.scroll.scrollTop=0;view.scroll.scrollLeft=0;view.loading=false;updateFooterScrubber(view,index,count);view.parallel?.notifyPrimaryProgress?.({index,total:count});window.ReaderNotes?.painted(view.notes);requestAnimationFrame(()=>{if(alive()&&at&&!view.userScrolled)restore(at);});renderCurrentOutline();highlightTtsPara();
  }
  async function goto(index,at=null,opts={}){const view=live,tab=view?.tab,active=currentTab();if(!tab?.readerInfo&&active&&/\.pdf$/i.test(active.path||'')){return gotoPdfPage(active.path,index);}if(!window.ReadingSpace?.isActive?.()&&window.App?.getTool()==='bookshelf')App.showTool('outline');if(!tab?.readerInfo)throw Error('请先打开阅读标签');if(!Number.isSafeInteger(index)||index<0||index>=tab.readerInfo.chapters.length)throw Error('已到书籍边界');
    if(tab.readerInfo.kind==='comic'&&comicLayout==='strip'&&view.article?.classList.contains('is-comic-strip')){
      const slot=view.article.querySelector(`[data-comic-index="${index}"]`);
      if(slot){tab.readerIndex=index;const r=record(tab);if(r){r.index=index;r.chapterTitle=tab.readerInfo.chapters[index]?.title||'';r.updated=Date.now();persist(context(tab));}view.position.textContent=(index+1)+' / '+tab.readerInfo.chapters.length+' · '+tab.readerInfo.chapters[index].title;view.previous.disabled=index===0;view.next.disabled=index===tab.readerInfo.chapters.length-1;slot.scrollIntoView?.({block:'start'});renderCurrentOutline();return state();}
    }
    save(tab);tab.readerIndex=index;record(tab).index=index;record(tab).anchor=at;persist(context(tab));await paint(view,at,opts).catch(e=>{showError(view,e);throw e;});return state();}
  function bookmark(remove=false,id){const tab=live?.tab;if(!tab?.readerInfo)throw Error('请先打开书籍');const r=record(tab);if(remove){r.bookmarks=r.bookmarks.filter(b=>b.id!==id);}else{if(r.bookmarks.length>=200)throw Error('每本书最多200个书签');r.bookmarks.push({id:crypto.randomUUID(),index:tab.readerIndex||0,anchor:anchor(),title:tab.readerInfo.chapters[tab.readerIndex||0].title});}persist(context(tab));renderCurrentOutline();return r.bookmarks;}
  function renderCurrentOutline(){if(window.ReadingSpace?.isActive?.()){window.ReadingSpace.refreshOutline();return;}if(window.App?.isSidePanelVisible?.('outline')||window.App?.getTool?.()==='outline')App.refreshOutline(Viewer.activeTab);}
  function renderOutline(el,tab){el.replaceChildren();const info=tab.readerInfo;if(!info){el.textContent=tab.error||'正在读取目录…';return;}const heading=document.createElement('div');heading.className='reader-outline-title';heading.textContent=info.title;el.append(heading);if(info.kind==='text'){const help=document.createElement('details');help.className='reader-chapter-help';const summary=document.createElement('summary');summary.textContent=info.segmentation?.headings?'TXT分章规则 · '+info.segmentation.headings+'个标题':'未识别到章节标题';const p=document.createElement('p');p.textContent='支持独占一行的“第一章 标题”“第 1 章 标题”“Chapter 1 标题”或“## 标题”。未识别时显示正文，长文按段分块。改动文件后点“重新读取”，正文不会被改写。';help.append(summary,p,button('重新读取',()=>reload(tab)));el.append(help);}const list=document.createElement('div');list.className='reader-toc';let start=Math.floor((tab.readerIndex||0)/200)*200;
    const draw=()=>{list.replaceChildren();if(start>0)list.append(button('上一组目录',()=>{start=Math.max(0,start-200);draw();}));const end=Math.min(info.chapters.length,start+200);for(let i=start;i<end;i++){const c=info.chapters[i],b=button((i+1)+'. '+c.title,()=>goto(i));b.classList.toggle('active',i===tab.readerIndex);if(i===tab.readerIndex)b.setAttribute('aria-current','page');list.append(b);}if(end<info.chapters.length)list.append(button('下一组目录',()=>{start=end;draw();}));};draw();el.append(list);
    const marks=record(tab)?.bookmarks||[];if(marks.length){const label=document.createElement('div');label.className='reader-outline-title';label.textContent='书签';el.append(label);for(const b of marks){const row=document.createElement('div');row.className='reader-bookmark';row.append(button(b.title,()=>goto(b.index,b.anchor)),button('删除',()=>bookmark(true,b.id)));el.append(row);}}
  }
  function state(){
    const tab=currentTab();
    if(tab&&!tab.readerInfo&&/\.pdf$/i.test(tab.path||'')){
      const st=getPdfState(tab.path),shell=findPdfShell(tab.path);
      const total=shell?.__pdfApi?.getTotalPages?.()||st.total||0;
      const index=shell?.__pdfApi?.getCurrentPage?.()??st.index??0;
      return {book:String(tab.id),title:tab.name.replace(/\.pdf$/i,''),kind:'pdf',segmentation:null,version:st.version||'pdf-v1',libraryBook:st.bookId||null,dataDirectory:null,index,total,position:{block:0,fraction:0},workspace:st.root||null,preferences:{...context().preferences},bookmarks:st.bookmarks||[],outlineCount:getPdfOutline(tab.path).length};
    }
    if(!tab?.readerInfo||!tab.reader||window.App?.getPageContext?.().id!=='reader')throw Error('当前标签不是已就绪的书籍');
    return {book:String(tab.id),title:tab.readerInfo.title,kind:tab.readerInfo.kind,segmentation:tab.readerInfo.segmentation||null,version:tab.readerInfo.version,libraryBook:record(tab)?.id||null,dataDirectory:record(tab)?.dataDirectory||null,index:tab.readerIndex||0,total:tab.readerInfo.chapters.length,position:anchor(),workspace:tab.readerWorkspace||null,preferences:{...context(tab).preferences},bookmarks:record(tab)?.bookmarks||[]};
  }
  async function read(offset=0,limit=12000){
    const s=state(),tab=currentTab();
    if(s.kind==='pdf'){
      const shell=findPdfShell(tab.path);
      const text=shell?.__pdfApi?.getPageText ? await shell.__pdfApi.getPageText(s.index) : '';
      return {...s,text:text.slice(offset,offset+limit),offset,nextOffset:Math.min(text.length,offset+limit),textLength:text.length,images:0};
    }
    const page=await myIDE.reader.page(tab.readerInfo.session,s.index);if(!page.ok)throw Error(page.error);if(currentTab()!==tab||tab.readerIndex!==s.index)throw Error('阅读标签或章节已切换');const text=page.blocks.filter(b=>b.type==='text').map(b=>b.text).join('\n');return {...s,text:text.slice(offset,offset+limit),offset,nextOffset:Math.min(text.length,offset+limit),textLength:text.length,images:page.blocks.filter(b=>b.type==='image').length};
  }
  // 旧版只有阅读历史，升级时补稳定ID；保留未知字段和已隐藏记录，不靠标题识别书籍。
  let migrated=false;
  for(const r of Object.values(store.books))if(r&&typeof r.path==='string'&&/\.(txt|epub|cbz)$/i.test(r.path)&&!r.id){r.id=crypto.randomUUID();r.inShelf=true;migrated=true;}
  if(migrated)persist();
  function library(includeRemoved=false){if(myIDE.reader.workspace&&(!project()||!workspaces.has(normalize(project()))))return [];const store=context();return Object.values(store.books).filter(r=>r&&(includeRemoved||r.present!==false)&&typeof r.id==='string'&&typeof r.path==='string'&&BOOK_EXT_RE.test(r.path)&&(includeRemoved||r.inShelf!==false)).map(r=>{const ext=r.path.split('.').pop().toLowerCase();const kind=r.kind||((ext==='cbz'||ext==='zip')?'comic':ext==='epub'?'epub':ext==='pdf'?'pdf':(ext==='md'||ext==='markdown')?'markdown':'text');const total=Number.isSafeInteger(r.total)&&r.total>0?r.total:null;const index=Number.isSafeInteger(r.index)?Math.max(0,r.index):0;const completed=r.completed===true||(!!total&&r.updated>0&&index>=total-1);return {id:r.id,title:String(r.title||r.path.split(/[\\/]/).pop()).replace(BOOK_EXT_RE,'').slice(0,300),author:String(r.author||'').slice(0,120),tags:Array.isArray(r.tags)?r.tags.slice(0,12):[],customCoverTone:typeof r.customCoverTone==='string'?r.customCoverTone:'',path:r.path,relativePath:r.relativePath||null,dataDirectory:r.dataDirectory||null,kind,format:(ext==='markdown'?'MD':ext.toUpperCase()),index,total,chapterTitle:String(r.chapterTitle||'').slice(0,300),updated:Number.isFinite(r.updated)?r.updated:0,addedAt:Number.isFinite(r.addedAt)?r.addedAt:0,inShelf:r.inShelf!==false,present:r.present!==false,pinned:Boolean(r.pinned),completed,shelves:Array.isArray(r.shelves)?r.shelves.slice():[],coverUrl:r.coverUrl||null,noteCount:Number(r.noteCount)||0,bookmarkCount:Array.isArray(r.bookmarks)?r.bookmarks.length:0,fileSize:Number(r.fileSize)||0};}).sort((a,b)=>Number(b.pinned)-Number(a.pinned)||b.updated-a.updated||b.addedAt-a.addedAt||a.id.localeCompare(b.id));}
  function libraryBook(id){const r=Object.values(context().books).find(r=>r?.id===id);if(!r)throw Error('书籍不在阅读记录中，请刷新书架');return r;}
  function setListed(id,listed){const r=libraryBook(id);if(listed&&r.inShelf===false&&library().length>=(myIDE.reader.workspace?2000:200))throw Error(myIDE.reader.workspace?'工作区最多2000本书籍':'书架最多200本，请先移出部分书籍');const before=r.inShelf;r.inShelf=listed;if(!persist()){r.inShelf=before;throw Error('书架保存失败，条目已保留，请检查本地存储空间');}return library(true).find(b=>b.id===id);}
  function setBatchListed(ids,listed){const store=context(),targets=new Set(ids||[]),touched=[];for(const r of Object.values(store.books)){if(!r||!targets.has(r.id))continue;if(r.inShelf!==listed){touched.push([r,r.inShelf]);r.inShelf=listed;}}if(!touched.length)return 0;if(!persist(store)){for(const [r,prev]of touched)r.inShelf=prev;throw Error('批量操作保存失败，已还原');}return touched.length;}
  function updateBookMeta(id,patch={}){const r=libraryBook(id),before={pinned:r.pinned,completed:r.completed,shelves:Array.isArray(r.shelves)?r.shelves.slice():[],title:r.title,author:r.author,tags:Array.isArray(r.tags)?r.tags.slice():[],customCoverTone:r.customCoverTone,coverUrl:r.coverUrl};let needPersist=false;if(Object.hasOwn(patch,'pinned')){r.pinned=Boolean(patch.pinned);needPersist=true;}if(Object.hasOwn(patch,'completed')){r.completed=Boolean(patch.completed);needPersist=true;}if(Object.hasOwn(patch,'shelves')&&Array.isArray(patch.shelves)){r.shelves=[...new Set(patch.shelves.map(s=>String(s||'').trim().slice(0,40)).filter(Boolean))].slice(0,20);needPersist=true;}if(Object.hasOwn(patch,'title')&&String(patch.title||'').trim()){r.title=String(patch.title).trim().slice(0,300);needPersist=true;}if(Object.hasOwn(patch,'author')){r.author=String(patch.author||'').trim().slice(0,120);needPersist=true;}if(Object.hasOwn(patch,'tags')&&Array.isArray(patch.tags)){r.tags=[...new Set(patch.tags.map(t=>String(t||'').trim().slice(0,24)).filter(Boolean))].slice(0,12);needPersist=true;}if(Object.hasOwn(patch,'customCoverTone')){r.customCoverTone=['teal','indigo','sage','terra','plum','amber'].includes(patch.customCoverTone)?patch.customCoverTone:'';needPersist=true;}if(Object.hasOwn(patch,'coverUrl')){r.coverUrl=patch.coverUrl||null;}if(needPersist&&!persist()){Object.assign(r,before);throw Error('书籍属性保存失败');}else if(!needPersist){try{window.Bookshelf?.refresh?.();}catch{}}return library(true).find(b=>b.id===id);}
  function shelvesList(){const store=context(),names=new Set(Array.isArray(store.preferences?.customShelves)?store.preferences.customShelves:[]);for(const r of Object.values(store.books||{})){if(r?.present===false||r?.inShelf===false)continue;for(const s of (r.shelves||[]))if(s)names.add(s);}return [...names].sort((a,b)=>a.localeCompare(b,'zh-CN'));}
  function createShelf(name){const clean=String(name||'').trim().slice(0,40);if(!clean)throw Error('书单名称不能为空');const store=context(),prev=Array.isArray(store.preferences.customShelves)?store.preferences.customShelves.slice():[];if(!prev.includes(clean)){store.preferences={...store.preferences,customShelves:[...prev,clean].slice(0,50)};if(!persist(store)){store.preferences={...store.preferences,customShelves:prev};throw Error('书单保存失败');}}return shelvesList();}
  function renameShelf(oldName,newName){const prevName=String(oldName||'').trim(),nextName=String(newName||'').trim().slice(0,40);if(!prevName||!nextName)throw Error('书单名称不能为空');if(prevName===nextName)return shelvesList();const store=context(),prev=Array.isArray(store.preferences.customShelves)?store.preferences.customShelves.slice():[];const nextShelves=[...new Set(prev.map(s=>s===prevName?nextName:s))].slice(0,50);if(!nextShelves.includes(nextName))nextShelves.push(nextName);store.preferences={...store.preferences,customShelves:nextShelves};for(const r of Object.values(store.books||{})){if(Array.isArray(r?.shelves)&&r.shelves.includes(prevName))r.shelves=[...new Set(r.shelves.map(s=>s===prevName?nextName:s))];}if(!persist(store)){store.preferences={...store.preferences,customShelves:prev};throw Error('书单重命名保存失败');}return shelvesList();}
  function deleteShelf(name){const clean=String(name||'').trim();const store=context(),prev=Array.isArray(store.preferences.customShelves)?store.preferences.customShelves.slice():[];store.preferences={...store.preferences,customShelves:prev.filter(s=>s!==clean)};for(const r of Object.values(store.books||{})){if(Array.isArray(r?.shelves)&&r.shelves.includes(clean))r.shelves=r.shelves.filter(s=>s!==clean);}persist(store);return shelvesList();}
  function setBatchShelf(ids,shelfName,assign=true){const clean=String(shelfName||'').trim().slice(0,40);if(!clean)return 0;const store=context(),targets=new Set(ids||[]);let changed=0;for(const r of Object.values(store.books||{})){if(!r||!targets.has(r.id))continue;const cur=Array.isArray(r.shelves)?r.shelves:[];const has=cur.includes(clean);if(assign&&!has){r.shelves=[...cur,clean].slice(0,20);changed++;}else if(!assign&&has){r.shelves=cur.filter(s=>s!==clean);changed++;}}if(changed)persist(store);return changed;}
  async function getBookCover(id){const root=project();if(!root||!myIDE.reader.cover)return null;const r=Object.values(context().books||{}).find(b=>b?.id===id);if(!r)return null;if(r.coverUrl)return r.coverUrl;const keyId=normalize(root)+'|'+id;if(coverPending.has(keyId))return coverPending.get(keyId);const task=(async()=>{try{const res=await myIDE.reader.cover(root,id);if(res?.ok&&res.url){r.coverUrl=res.url;return res.url;}return null;}catch{return null;}finally{coverPending.delete(keyId);}})();coverPending.set(keyId,task);return task;}
  async function setBookCover(id,imagePath){const root=project();if(!root||!myIDE.reader.setCover)throw Error('当前书库不支持自定义封面');const r=libraryBook(id);const res=await myIDE.reader.setCover(root,id,imagePath||null);if(!res?.ok)throw Error(res?.error||'设置封面失败');r.coverUrl=res.coverUrl||null;try{window.Bookshelf?.refresh?.();}catch{}return res;}
  async function getAllNotes(force=false){const root=project();if(!root||!myIDE.reader.notesAll)return {ok:false,items:[]};const k=normalize(root);if(!force&&allNotesCache.has(k))return {ok:true,items:allNotesCache.get(k).items};const res=await myIDE.reader.notesAll(root);if(!res?.ok)return {ok:false,error:res?.error||'读取笔记失败',items:[]};const items=Array.isArray(res.items)?res.items:[];const byBook=new Map();for(const item of items){if(!byBook.has(item.bookId))byBook.set(item.bookId,[]);byBook.get(item.bookId).push(item);}allNotesCache.set(k,{items,byBook});return {ok:true,items};}
  function getCachedNotesMap(){const root=project();if(!root)return null;return allNotesCache.get(normalize(root))?.byBook||null;}
  function invalidateAllNotesCache(){const root=project();if(root)allNotesCache.delete(normalize(root));}
  async function importBook(file){const root=project();if(!root)throw Error('请先选择或打开一个书库目录');await ensureWorkspace(root,false,getScanOptions());if(!file)file=await myIDE.fs.pickFile('导入书籍到书库',[{name:'书籍与文档',extensions:['txt','epub','cbz','zip','pdf','md','markdown']}]);if(!file)return {cancelled:true};if(!BOOK_EXT_RE.test(file))throw Error('支持导入 TXT、EPUB、CBZ、ZIP、PDF、MD');let targetPath=file;if(myIDE.reader.importFile){const imported=await myIDE.reader.importFile(root,file);if(!imported?.ok)throw Error(imported?.error||'导入书籍失败');targetPath=imported.path;}
    if(/\.pdf$/i.test(targetPath)){const store=context(),k=key({path:targetPath}),old=store.books[k];store.books[k]={...old,id:old?.id||crypto.randomUUID(),path:targetPath,title:old?.title||targetPath.split(/[\\/]/).pop().replace(/\.pdf$/i,''),kind:'pdf',inShelf:true,manual:true,present:true,addedAt:old?.addedAt||Date.now(),updated:old?.updated||0,bookmarks:old?.bookmarks||[],shelves:old?.shelves||[]};persist(store);await drain(store);return {ok:true,book:library().find(b=>b.id===store.books[k].id)};}
    const added=await addToLibrary(targetPath);if(added?.book){const rec=libraryBook(added.book.id);rec.manual=true;persist();}return added;}
  async function addToLibrary(file){const root=project();await ensureWorkspace(root);if(!file)file=await myIDE.fs.pickFile('添加书籍',[{name:'书籍与文档',extensions:['txt','epub','cbz','zip','pdf','md','markdown']}]);if(!file)return {cancelled:true};if(project()!==root)throw Error('工作区已切换，请重试');if(!BOOK_EXT_RE.test(file))throw Error('支持TXT、EPUB、CBZ、ZIP、PDF、MD');
    if(myIDE.reader.workspace&&!within(root,file))throw Error('请将书籍放入当前书库后刷新书架');
    if(/\.pdf$/i.test(file)){const store=context(),k=key({path:file}),old=store.books[k];store.books[k]={...old,id:old?.id||crypto.randomUUID(),path:file,title:old?.title||file.split(/[\\/]/).pop().replace(/\.pdf$/i,''),kind:'pdf',inShelf:true,manual:true,present:true,addedAt:old?.addedAt||Date.now(),updated:old?.updated||0,bookmarks:old?.bookmarks||[],shelves:old?.shelves||[]};if(!persist(store)){if(old)store.books[k]=old;else delete store.books[k];throw Error('添加未保存，请检查本地存储空间后重试');}await drain(store);if(store.error)throw Error(store.error);return {ok:true,book:library().find(b=>b.id===store.books[k].id)};}
    const result=await myIDE.reader.open(file);if(!result.ok)throw Error(result.error||'书籍读取失败');
    try{if(project()!==root)throw Error('工作区已切换，请重试');const store=context();const k=key({path:file}),old=store.books[k];if(old?.inShelf!==true&&library().length>=(myIDE.reader.workspace?2000:200))throw Error('书架最多200本，请先移出部分书籍');const same=old?.version===result.version,index=same&&Number.isSafeInteger(old.index)?Math.max(0,Math.min(result.chapters.length-1,old.index)):0;
      store.books[k]={...(same?old:{}),id:old?.id||crypto.randomUUID(),path:file,title:old?.title||result.title,author:old?.author||result.author||'',tags:Array.isArray(old?.tags)?old.tags:[],customCoverTone:old?.customCoverTone||'',kind:result.kind,total:result.chapters.length,version:result.version,index,chapterTitle:result.chapters[index].title,anchor:same?old.anchor:null,bookmarks:same&&Array.isArray(old.bookmarks)?old.bookmarks:[],shelves:old?.shelves||[],pinned:Boolean(old?.pinned),completed:Boolean(old?.completed),updated:same?old.updated||0:0,addedAt:old?.addedAt||Date.now(),inShelf:true,present:true};if(!persist(store)){if(old)store.books[k]=old;else delete store.books[k];throw Error('添加未保存，请检查本地存储空间后重试');}await drain(store);if(store.error)throw Error(store.error);return {ok:true,book:library().find(b=>b.id===store.books[k].id)};
    }finally{await myIDE.reader.close(result.session);}
  }
  function workbenchState(){const page=window.App?.getPageContext?.().id,cur=currentTab();return {page,workspace:workspaceInfo(),notes:window.ReaderNotes?.snapshot()||null,current:page==='reader'&&(cur?.readerInfo||cur?.isPdf)?state():null,library:library(true)};}
  function notesContext(tab=currentTab()){if(tab&&!tab.readerInfo&&/\.pdf$/i.test(tab.path||'')){const found=findRecordByPath(tab.path);if(!found?.root||!found.r)return null;return {root:found.root,book:found.r.id,index:found.r.index||0,chapterTitle:'第 '+((found.r.index||0)+1)+' 页',version:found.r.version||'pdf-v1',anchor:{block:0,fraction:0}};}const r=tab&&record(tab);if(!tab?.readerInfo||!tab.readerWorkspace||!r)return null;return {root:tab.readerWorkspace,book:r.id,index:tab.readerIndex||0,chapterTitle:tab.readerInfo.chapters[tab.readerIndex||0]?.title||'',version:tab.readerInfo.version,anchor:anchor()};}
  function selectedText(tab){
    if(live?.tab!==tab||live.loading)throw Error('请先等待当前章节显示');const selection=window.getSelection();if(!selection?.rangeCount||selection.isCollapsed)throw Error('请先选中要摘录的正文');const range=selection.getRangeAt(0);if(!live.article.contains(range.startContainer)||!live.article.contains(range.endContainer))throw Error('只能摘录当前书籍的正文');const text=selection.toString().trim();if(!text||text.length>4000)throw Error('每条摘录需为1至4000字');const children=[...live.article.children];
    const boundary=(node,n,end=false)=>{if(node===live.article){const block=end?n-1:n,el=children[block];if(!el)throw Error('选区不包含可摘录的正文');return {block,offset:end?el.textContent.length:0};}let el=node.nodeType===1?node:node.parentElement;while(el&&el.parentElement!==live.article)el=el.parentElement;if(!el)throw Error('选区不包含可摘录的正文');const prefix=document.createRange();prefix.selectNodeContents(el);prefix.setEnd(node,n);return {block:children.indexOf(el),offset:prefix.toString().length};};const start=boundary(range.startContainer,range.startOffset),end=boundary(range.endContainer,range.endOffset,true);
    return {text,anchor:{block:start.block,fraction:0},range:{startBlock:start.block,startOffset:start.offset,endBlock:end.block,endOffset:end.offset}};
  }
  function flush(){if(live)clearTimeout(live.timer);save();}
  let closing=false;
  async function prepareClose(){await sync();for(const c of workspaces.values()){await drain(c);if(c.error)throw Error(c.error);}closing=true;}
  window.addEventListener('beforeunload',()=>{if(!closing)flush();});
  return {archive,load,release,open,mount,renderOutline,renderPdfOutline,setPdfOutline,getPdfOutline,state,read,goto,reload,bookmark,turnPage,setPreferences,getComicLayout,setComicLayout,getPdfState,syncPdfProgress,addPdfBookmark,removePdfBookmark,gotoPdfPage,setPendingPdfPage,consumePendingPdfPage,startTts,stopTts,toggleTtsPause,setTtsRate,getTtsRate:()=>tts.rate,ttsState:()=>({...tts}),askAiWithContext,library,libraryBook,setListed,setBatchListed,updateBookMeta,shelvesList,createShelf,renameShelf,deleteShelf,setBatchShelf,getBookCover,setBookCover,getAllNotes,getCachedNotesMap,invalidateAllNotesCache,importBook,addToLibrary,getCustomLibraryRoot,setLibraryRoot,getScanOptions,setScanOptions,workbenchState,flush,ensureWorkspace,workspaceInfo,sync,syncProgress,notesContext,selectedText,retrySave,prepareClose};
})();
