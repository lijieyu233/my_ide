const assert=require('assert/strict'),fs=require('fs'),os=require('os'),path=require('path'),{webcrypto}=require('crypto'),{JSDOM}=require('jsdom');
const workspace=require('../src/main/reader/reader-workspace'),notes=require('../src/main/reader/reader-notes');
const temp=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'myide-reader-notes-')));
async function book(name){const root=path.join(temp,name);fs.mkdirSync(root);fs.writeFileSync(path.join(root,'小说.txt'),'原文');const found=await workspace.scan(root);await workspace.save(root,found.books,{},found.version);return {root,book:found.books[0].id,index:0,chapterTitle:'第一章',version:'book-v1',anchor:{block:2,fraction:.2}};}
const wait=async fn=>{for(let i=0;i<200;i++){if(fn())return;await new Promise(r=>setTimeout(r,5));}throw Error('笔记测试等待超时');};
function fixture(ctx){const dom=new JSDOM('<div id="toolbar"></div><div id="body"></div>',{url:'https://myide.test',runScripts:'outside-only',pretendToBeVisual:true}),w=dom.window;Object.defineProperty(w,'crypto',{value:webcrypto});w.document.getElementById('body').getBoundingClientRect=()=>({width:1000});let current=ctx,deny=false,gate=null;w.MI={toast(){}};w.App={};w.Modal={confirm:async()=>true};w.Reader={notesContext:tab=>tab?.ctx||current,ensureWorkspace:async()=>{},syncProgress:async()=>{},goto:async(index,anchor)=>{w.jumped={index,anchor};},selectedText:()=>({text:'测试摘录原文',anchor:{block:3,fraction:0}})};w.myIDE={clip:{copy:async value=>{w.copied=value;}},reader:{notesRead:async(...args)=>{try{if(gate)await gate;return {ok:true,...await notes.read(...args)};}catch(e){return {ok:false,error:e.message};}},notesSave:async(...args)=>{try{if(deny)throw Error('磁盘拒绝写入');return {ok:true,...await notes.save(...args)};}catch(e){return {ok:false,error:e.message};}}}};w.eval(fs.readFileSync(path.join(__dirname,'../renderer/reader-notes.js'),'utf8'));return {w,dom,setContext:value=>{current=value;},deny:value=>{deny=value;},gate:value=>{gate=value;}};}
(async()=>{let f;try{
 const a=await book('工作区甲'),b=await book('工作区乙'),file=path.join(a.root,'.myide','reader','books',a.book,'notes.json'),source={index:0,chapterTitle:'第一章',version:'book-v1',anchor:{block:2,fraction:.2}},entry={id:webcrypto.randomUUID(),kind:'note',title:'测试笔记',body:'想法',quote:'原文',source,created:1,updated:2};
 const ranged={...entry,kind:'excerpt',source:{...source,range:{startBlock:2,startOffset:1,endBlock:2,endOffset:3}}};assert.deepEqual(notes.validate([ranged])[0].source.range,ranged.source.range);assert.equal(notes.validate([entry])[0].kind,'excerpt');assert.throws(()=>notes.validate([{...ranged,quote:''}]),/需要原文/);assert.throws(()=>notes.validate([{...ranged,source:{...source,range:{startBlock:2,startOffset:5,endBlock:2,endOffset:3}}}]),/范围/);assert.throws(()=>notes.validate([{...ranged,source:{...source,range:{startBlock:2,startOffset:0,endBlock:1,endOffset:3}}}]),/范围/);console.log('PASS 摘录类型、精确选区与旧记录归类，空原文和倒置范围拒绝');
 let state=await notes.read(a.root,a.book);assert.deepEqual(state.notes,[]);const saved=await notes.save(a.root,a.book,[entry],state.version);assert.equal((await notes.read(a.root,a.book)).notes[0].body,'想法');assert.equal(fs.readFileSync(path.join(a.root,'小说.txt'),'utf8'),'原文');console.log('PASS 笔记固定写入书籍资料目录，原书保持只读');
 await assert.rejects(notes.save(a.root,a.book,[{...entry,body:'陈旧覆盖'}],state.version),/变化|创建/);assert.equal((await notes.read(a.root,a.book)).notes[0].body,'想法');await assert.rejects(notes.read(b.root,a.book),/不属于/);await assert.rejects(notes.read(a.root,'../越界'),/无效/);console.log('PASS 陈旧版本、跨项目书籍ID与路径穿越均拒绝');
 await assert.rejects(notes.save(a.root,a.book,[{...entry,body:'长'.repeat(10001)}],saved.version),/长度/);assert.equal((await notes.read(a.root,a.book)).notes.length,1);const original=fs.readFileSync(file);fs.writeFileSync(file,'{坏JSON');await assert.rejects(notes.read(a.root,a.book),/无法解析/);assert.equal(fs.readFileSync(file,'utf8'),'{坏JSON');fs.writeFileSync(file,original);console.log('PASS 超长笔记和坏文件不覆盖磁盘已有内容');
 f=fixture(a);const w=f.w,tab={ctx:a},view=w.ReaderNotes.mount(tab,w.document.getElementById('body'),w.document.getElementById('toolbar'));w.document.querySelector('#toolbar button:last-child').click();await wait(()=>!w.document.querySelector('.reader-notes').hidden);w.document.querySelector('[data-note-new]').click();await wait(()=>w.document.querySelector('.reader-notes').dataset.screen==='edit');const textarea=w.document.querySelector('[data-note-body]');textarea.value='未等待防抖的输入';textarea.dispatchEvent(new w.Event('input'));const rev=w.ReaderNotes.snapshot().revision;await w.ReaderNotes.flushAll();assert(w.ReaderNotes.snapshot().revision>rev);assert((await notes.read(a.root,a.book)).notes.some(n=>n.body==='未等待防抖的输入'));console.log('PASS 自动保存与离开前flush保存尚在防抖中的正文');
 w.document.querySelector('[data-selection-note]').click();await wait(()=>w.document.querySelector('blockquote').textContent==='测试摘录原文');await w.ReaderNotes.flushAll();assert(!(await w.ReaderNotes.read()).notes.some(n=>n.quote==='测试摘录原文'));textarea.value='原文笔记';textarea.dispatchEvent(new w.Event('input'));await w.ReaderNotes.flushAll();let list=(await w.ReaderNotes.read()).notes;const excerpt=list.find(n=>n.quote==='测试摘录原文');assert.equal(excerpt.source.anchor.block,3);assert(!Object.hasOwn(excerpt,'pendingNote'));assert((await w.ReaderNotes.read(0,20,'note')).notes.some(n=>n.id===excerpt.id));w.document.querySelector('[data-note-source]').click();assert.equal(w.jumped.anchor.block,3);console.log('PASS 选文摘录保存原文和来源段落，回到来源调用对应位置');
 await w.ReaderNotes.write({operation:'save',note:excerpt.id,kind:'summary',body:'本章总结'});list=(await w.ReaderNotes.read()).notes;assert.equal(list.find(n=>n.id===excerpt.id).quote,'测试摘录原文');assert.equal(list.find(n=>n.id===excerpt.id).kind,'summary');await assert.rejects(w.ReaderNotes.write({operation:'remove',note:'另一本书的ID'}),/不存在/);console.log('PASS AI式部分更新保留摘录和来源，未知笔记ID不能修改');
 f.deny(true);textarea.value='失败后仍保留的正文';textarea.dispatchEvent(new w.Event('input'));await assert.rejects(w.ReaderNotes.flushAll(),/拒绝写入/);assert.equal(textarea.value,'失败后仍保留的正文');assert.match(w.document.querySelector('.reader-notes-status').textContent,/尚未保存/);f.deny(false);await w.ReaderNotes.retry();assert((await notes.read(a.root,a.book)).notes.some(n=>n.body==='失败后仍保留的正文'));console.log('PASS 保存拒绝时输入与错误可见，重试后实际落盘');
 const external=await notes.read(a.root,a.book);await notes.save(a.root,a.book,external.notes.map(n=>n.id===excerpt.id?{...n,body:'外部较新的内容'}:n),external.version);textarea.value='冲突时保留的本地输入';textarea.dispatchEvent(new w.Event('input'));await assert.rejects(w.ReaderNotes.flushAll(),/变化/);assert.equal(textarea.value,'冲突时保留的本地输入');await w.ReaderNotes.reload();assert.equal(textarea.value,'外部较新的内容');console.log('PASS 外部写入冲突不覆盖磁盘，用户确认重新载入后可继续编辑');

 textarea.value='换项目之前的输入';textarea.dispatchEvent(new w.Event('input'));w.ReaderNotes.detach(view);f.setContext(b);await w.ReaderNotes.flushAll();assert((await notes.read(a.root,a.book)).notes.some(n=>n.body==='换项目之前的输入'));assert.deepEqual((await notes.read(b.root,b.book)).notes,[]);console.log('PASS 面板销毁和项目切换把末尾输入保存到原书，不串库');
 let unblock;f.gate(new Promise(r=>{unblock=r;}));const delayed=w.ReaderNotes.write({operation:'save',body:'不能迟到写进乙'});await new Promise(r=>setTimeout(r,0));f.setContext(a);unblock();await assert.rejects(delayed,/已切换/);assert.deepEqual((await notes.read(b.root,b.book)).notes,[]);console.log('PASS 笔记读取期间切换项目，迟到AI写入无副作用');
 const third=await book('刚打开笔记就关闭');f.setContext(third);let releaseRead;f.gate(new Promise(r=>{releaseRead=r;}));w.ReaderNotes.mount({ctx:third},w.document.getElementById('body'),w.document.getElementById('toolbar'));[...w.document.querySelectorAll('[data-selection-excerpt]')].at(-1).click();const closing=w.ReaderNotes.flushAll();setTimeout(()=>releaseRead(),10);await closing;assert((await notes.read(third.root,third.book)).notes.some(n=>n.quote==='测试摘录原文'));console.log('PASS 点击摘录后立即关闭仍等待首次载入，摘录不会丢失');
 const fourth=await book('摘录后立即切标签');f.setContext(fourth);let finishRead;f.gate(new Promise(r=>{finishRead=r;}));const delayedView=w.ReaderNotes.mount({ctx:fourth},w.document.getElementById('body'),w.document.getElementById('toolbar'));[...w.document.querySelectorAll('[data-selection-excerpt]')].at(-1).click();await new Promise(r=>setTimeout(r,0));w.ReaderNotes.detach(delayedView);f.setContext(b);finishRead();await w.ReaderNotes.flushAll();assert((await notes.read(fourth.root,fourth.book)).notes.some(n=>n.quote==='测试摘录原文'));assert.deepEqual((await notes.read(b.root,b.book)).notes,[]);console.log('PASS 摘录载入期间切标签，仍保存到原书且不抢新页面焦点');

 f.dom.window.close();f=null;const moved=path.join(temp,'搬迁后');assert.equal(path.dirname(moved),temp);fs.renameSync(a.root,moved);const after=await notes.read(moved,a.book);assert(after.notes.some(n=>n.body==='换项目之前的输入'));console.log('PASS 整个工作区搬迁后笔记与总结仍按稳定书籍ID读取');

 // 阶段三：漫画三布局切换、PDF 页码记忆联动、TTS 安全边界与 AI 伴读入口
 const dom3=new JSDOM('<div id="viewer"></div><div id="statusbar"><div id="sb-tts" hidden><span id="sb-tts-title"></span><button id="sb-tts-toggle"></button><button id="sb-tts-stop"></button><button id="sb-tts-return"></button></div></div>',{url:'https://reader-stage3.test',runScripts:'outside-only',pretendToBeVisual:true});
 const w3=dom3.window;
 Object.defineProperty(w3,'crypto',{value:webcrypto});
 w3.IntersectionObserver=class{observe(){}unobserve(){}disconnect(){}};
 w3.requestAnimationFrame=fn=>fn();
 const toasts=[],aiCalls=[];
 w3.MI={toast:(m,t)=>toasts.push({m,t}),log(){}};
 w3.App={root:moved,getTool:()=>'reader',showTool(){},backToEditor(){},refreshOutline(){},isSidePanelVisible:()=>false,getSpaceMode:()=>'bookshelf',getPageContext:()=>({id:'reader'})};
 w3.AiPanel={askWithReaderContext:(payload)=>{aiCalls.push(payload);return true;}};
 w3.Viewer={activeTab:null,openFile:async()=>({ok:true}),renderActive(){}};
 w3.myIDE={fs:{pickFile:async()=>null},reader:{
   workspace:async(...args)=>({ok:true,...await workspace.scan(...args)}),
   workspaceSave:async(...args)=>({ok:true,...await workspace.save(...args)}),
   notesRead:async(...args)=>({ok:true,...await notes.read(...args)}),
   notesSave:async(...args)=>({ok:true,...await notes.save(...args)}),
   open:async(file)=>({ok:true,session:'s-comic',title:path.basename(file),kind:/\.cbz$/i.test(file)?'comic':'text',version:'v1',chapters:[{id:0,title:'p1'},{id:1,title:'p2'},{id:2,title:'p3'}]}),
   page:async(_s,i)=>({ok:true,blocks:/\.cbz$/i.test(w3.Viewer.activeTab?.path||'')?[{type:'image',resource:'p'+i+'.png'}]:[{type:'text',text:'第一段\n\n第二段'}]}),
   resource:async()=>({ok:true,bytes:new Uint8Array([137,80,78,71]),mime:'image/png'}),
   close:async()=>({ok:true}),
 }};
 w3.eval(fs.readFileSync(path.join(__dirname,'../renderer/reader.js'),'utf8'));
 try{
   await w3.Reader.ensureWorkspace(moved);
   // 1. 无 speechSynthesis 环境安全兜底不报错
   const txtTab={id:'t-txt',path:path.join(moved,'小说.txt'),name:'小说.txt',reader:true};
   w3.Viewer.activeTab=txtTab;
   await w3.Reader.load(txtTab);
   w3.Reader.mount(txtTab,w3.document.getElementById('viewer'));
   await new Promise(r=>setTimeout(r,20));
   const ttsRes=w3.Reader.startTts(txtTab);
   assert.equal(ttsRes.unsupported,true);
   assert(toasts.some(x=>/不支持/.test(x.m)));

   // 2. 有 speechSynthesis 时支持朗读、暂停、切回阅读条 #sb-tts 及 AI 伴读上下文
   const spoken=[];
   w3.SpeechSynthesisUtterance=class{constructor(t){this.text=t;this.rate=1;} };
   w3.speechSynthesis={speak(u){spoken.push(u);},cancel(){}};
   w3.Reader.startTts(txtTab);
   assert.equal(w3.Reader.ttsState().active,true);
   assert.equal(w3.document.getElementById('sb-tts').hidden,false);
   w3.Reader.setTtsRate(1.5);
   assert.equal(w3.Reader.ttsState().rate,1.5);
   w3.Reader.toggleTtsPause();
   assert.equal(w3.Reader.ttsState().paused,true);
   w3.Reader.stopTts();
   assert.equal(w3.document.getElementById('sb-tts').hidden,true);
   w3.Reader.askAiWithContext('summary','重点片段');
   assert.equal(aiCalls.length,1);
   assert.equal(aiCalls[0].excerpt,'重点片段');

   // 3. 漫画三布局切换与持久化
   const comicFile=path.join(moved,'漫画.cbz');fs.writeFileSync(comicFile,'dummy');
   await w3.Reader.ensureWorkspace(moved,true);
   const comicTab={id:'t-comic',path:comicFile,name:'漫画.cbz',reader:true};
   w3.Viewer.activeTab=comicTab;
   await w3.Reader.load(comicTab);
   w3.document.getElementById('viewer').innerHTML='';
   w3.Reader.mount(comicTab,w3.document.getElementById('viewer'));
   await new Promise(r=>setTimeout(r,20));
   w3.Reader.setComicLayout('double');
   await new Promise(r=>setTimeout(r,20));
   assert.equal(w3.localStorage.getItem('myide-reader-comic-layout'),'double');
   assert(w3.document.querySelector('.reader-article.is-comic-double'));
   w3.Reader.setComicLayout('strip');
   await new Promise(r=>setTimeout(r,20));
   assert.equal(w3.document.querySelectorAll('.reader-comic-slot').length,3);

   // 4. PDF 页码记忆、书签与笔记上下文
   const pdfFile=path.join(moved,'手册.pdf');fs.writeFileSync(pdfFile,'%PDF-1.4\n');
   await w3.Reader.ensureWorkspace(moved,true,{includePdf:true});
   w3.Reader.syncPdfProgress(pdfFile,4,12);
   w3.Reader.addPdfBookmark(pdfFile,4);
   const pdfSt=w3.Reader.getPdfState(pdfFile);
   assert.equal(pdfSt.index,4);assert.equal(pdfSt.total,12);assert.equal(pdfSt.bookmarks.length,1);
   const pdfCtx=w3.Reader.notesContext({path:pdfFile});
   assert.equal(pdfCtx.index,4);assert.equal(pdfCtx.chapterTitle,'第 5 页');
   console.log('PASS 漫画三布局、PDF 页码书签记忆、TTS 安全边界与 AI 伴读上下文');
 }finally{dom3.window.close();}
 }finally{f?.dom.window.close();assert.equal(path.dirname(temp),fs.realpathSync.native(os.tmpdir()));assert(path.basename(temp).startsWith('myide-reader-notes-'));fs.rmSync(temp,{recursive:true,force:true});}})().catch(e=>{console.error(e);process.exitCode=1;});
