const fs=require('fs'),path=require('path');
const workspace=require('./reader-workspace'),FileWrite=require('../files/file-write');
const MAX_BYTES=4*1024*1024;
function text(value,max){if(typeof value!=='string'||value.length>max)throw Error('笔记文本无效或超出长度限制');return value;}
function validate(notes){
 if(!Array.isArray(notes)||notes.length>200)throw Error('每本书最多200条笔记');
 const ids=new Set();
 return notes.map(note=>{
  if(!note||typeof note.id!=='string'||!/^[a-zA-Z0-9-]{1,80}$/.test(note.id)||ids.has(note.id))throw Error('笔记标识无效或重复');
  ids.add(note.id);if(!['excerpt','note','summary'].includes(note.kind))throw Error('笔记类型无效');
  const title=text(note.title,120),body=text(note.body,10000),quote=text(note.quote,4000),source=note.source;
  if(!source||!Number.isSafeInteger(source.index)||source.index<0||source.index>9999||typeof source.version!=='string'||source.version.length>512)throw Error('笔记来源无效');
  const anchor=source.anchor||{block:0,fraction:0};
  if(!Number.isSafeInteger(anchor.block)||anchor.block<0||anchor.block>1000000||!Number.isFinite(anchor.fraction)||anchor.fraction<0||anchor.fraction>1)throw Error('笔记位置无效');
  if(!Number.isFinite(note.created)||!Number.isFinite(note.updated))throw Error('笔记日期无效');
  let range;if(source.range!=null){range=source.range;for(const field of ['startBlock','endBlock','startOffset','endOffset'])if(!Number.isSafeInteger(range[field])||range[field]<0||range[field]>1000000)throw Error('摘录范围无效');if(range.endBlock<range.startBlock||(range.endBlock===range.startBlock&&range.endOffset<=range.startOffset))throw Error('摘录范围无效');range={startBlock:range.startBlock,endBlock:range.endBlock,startOffset:range.startOffset,endOffset:range.endOffset};}
  let rects;if(source.rects!=null){if(!Array.isArray(source.rects)||source.rects.length>64)throw Error('高亮区域无效');rects=source.rects.map(r=>{if(!r||typeof r!=='object')throw Error('高亮区域无效');const x=Number(r.x),y=Number(r.y),w=Number(r.w),h=Number(r.h);if(![x,y,w,h].every(Number.isFinite)||x<0||y<0||w<=0||h<=0||x>1||y>1||w>1||h>1)throw Error('高亮坐标超出范围');return {x,y,w,h};});}
  let areaImage;if(source.areaImage!=null){if(typeof source.areaImage!=='string'||source.areaImage.length>600000||!/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(source.areaImage))throw Error('图摘图片数据无效');areaImage=source.areaImage;}
  let color;if(note.color!=null){if(!['yellow','green','blue','pink'].includes(note.color))throw Error('高亮颜色无效');color=note.color;}
  let style;if(note.style!=null){if(!['highlight','underline','squiggly'].includes(note.style))throw Error('批注样式无效');style=note.style;}
  if(note.kind==='excerpt'&&!quote.trim())throw Error('摘录需要原文');
  return {id:note.id,kind:note.kind==='note'&&quote?'excerpt':note.kind,...(color?{color}:{}),...(style?{style}:{}),title,body,quote,source:{index:source.index,version:source.version,chapterTitle:text(source.chapterTitle,300),anchor:{block:anchor.block,fraction:anchor.fraction},...(range?{range}:{}),...(rects?{rects}:{}),...(areaImage?{areaImage}:{})},created:note.created,updated:note.updated};
 });
}
async function locate(root,book,create=false){
 const loc=await workspace.bookLocation(root,book,create),file=path.join(loc.dir,'notes.json');
 try{if((await fs.promises.lstat(file)).isSymbolicLink())throw Error('笔记文件不能是符号链接');}catch(e){if(e.code!=='ENOENT')throw e;}
 return {...loc,file};
}
async function read(root,book){
 const loc=await locate(root,book),snapshot=FileWrite.readSnapshot(loc.file,fs,MAX_BYTES);
 if(snapshot.tooLarge)throw Error('笔记文件超过4MB，未覆盖原文件');
 if(snapshot.absent)return {notes:[],version:snapshot.version};
 let data;try{data=JSON.parse(snapshot.bytes.toString('utf8'));}catch{throw Error('笔记文件无法解析，原文件已保留');}
 if(data.schema!==1||data.book!==book)throw Error('笔记格式或书籍标识不兼容，原文件已保留');
 return {notes:validate(data.notes),version:snapshot.version};
}
async function save(root,book,notes,expectedVersion){
 const clean=validate(notes),loc=await locate(root,book,true),bytes=Buffer.from(JSON.stringify({schema:1,book,notes:clean},null,2)+'\n');
 if(bytes.length>MAX_BYTES)throw Error('笔记文件超过4MB');
 const result=FileWrite.atomicWrite(loc.file,bytes,{expectedVersion,requireVersion:true});
 return {version:result.version};
}
async function listAll(root){
 const loc=await workspace.location(root,false),{data}=workspace.read(loc),bookMap=new Map((data.books||[]).map(b=>[b.id,b])),booksDir=path.join(loc.dir,'books'),items=[];
 let entries=[];
 try{const st=await fs.promises.lstat(booksDir);if(st.isSymbolicLink()||!st.isDirectory())return {items:[]};entries=await fs.promises.readdir(booksDir,{withFileTypes:true});}
 catch(e){if(e.code==='ENOENT')return {items:[]};throw e;}
 for(const entry of entries){
  if(!entry.isDirectory()||!/^[a-zA-Z0-9-]{1,80}$/.test(entry.name))continue;
  const file=path.join(booksDir,entry.name,'notes.json');
  try{if((await fs.promises.lstat(file)).isSymbolicLink())continue;}catch{continue;}
  const snapshot=FileWrite.readSnapshot(file,fs,MAX_BYTES);
  if(snapshot.absent||snapshot.tooLarge)continue;
  let parsed;try{parsed=JSON.parse(snapshot.bytes.toString('utf8'));}catch{continue;}
  if(!parsed||parsed.schema!==1||parsed.book!==entry.name||!Array.isArray(parsed.notes))continue;
  let validNotes;try{validNotes=validate(parsed.notes);}catch{continue;}
  const book=bookMap.get(entry.name),relPath=book?.path||null,ext=relPath?path.extname(relPath).slice(1).toUpperCase():'';
  const format=ext==='MARKDOWN'?'MD':ext,bookTitle=book?.title||(relPath?path.basename(relPath,path.extname(relPath)):entry.name);
  const bookKind=book?.kind||(relPath?workspace.inferKind(relPath):'text'),bookPath=relPath?path.join(loc.root,relPath):null;
  for(const n of validNotes)items.push({...n,bookId:entry.name,bookTitle,relativePath:relPath,bookPath,bookKind,format});
 }
 items.sort((a,b)=>(b.updated||0)-(a.updated||0)||(b.created||0)-(a.created||0));
 return {items};
}
module.exports={read,save,validate,listAll};
