// 原生网页只接受宿主登记的工具和面板快捷键。
const panelToggles = new Set(['toggle-sidebar', 'button:btn-editor-collapse', 'toggle-sidebar-right']);
const allowed=new Set(['tool-sessions','tool-clipboard','tool-project','tool-outline','search-panel','commit-tool-window','tool-browser','tool-study','tool-bookshelf','tool-remote','tool-db','tool-tasks','tool-launch','tool-quick-launch','git-log','tool-ai','ai-toggle',...panelToggles]);
function codeToKey(code){
 if(typeof code!=='string'||!code)return '';
 if(/^Digit[0-9]$/.test(code))return code.slice(5);
 if(/^Key[A-Z]$/.test(code))return code.slice(3).toLowerCase();
 if(/^F(?:[1-9]|1[0-2])$/.test(code))return code.toLowerCase();
 return ({Backquote:'`',Minus:'-',Equal:'=',BracketLeft:'[',BracketRight:']',Backslash:'\\',Semicolon:';',Quote:'\'',Comma:',',Period:'.',Slash:'/'})[code]||'';
}
function createService(){
 let keys=new Map();
 return {
  set(entries){
   if(!Array.isArray(entries)||entries.length>allowed.size)return {ok:false};
   const next=new Map(),seen=new Set();
   for(const item of entries){
    if(!item||!allowed.has(item.id)||seen.has(item.id)||!Array.isArray(item.combos)||item.combos.length>10)return {ok:false};seen.add(item.id);
    for(const combo of item.combos){if(typeof combo!=='string'||combo.length>80||!(/^(?:ctrl\+|alt\+)|^f(?:[1-9]|1[0-2])$/.test(combo))||next.has(combo))return {ok:false};next.set(combo,item.id);}
   }
   keys=next;return {ok:true};
  },
  match(input){if(input.type!=='keyDown'||input.isComposing)return null;const modifiers=[input.control||input.meta?'ctrl':'',input.alt?'alt':'',input.shift?'shift':''].filter(Boolean);
    const key=(input.key||'').toLowerCase();
    const exact=keys.get([...modifiers,key===' '?'space':key].join('+'));
    if(exact)return exact;
    const mapped=codeToKey(input.code);
    if(mapped&&(modifiers.length||/^f(?:[1-9]|1[0-2])$/.test(mapped))){
      const fallback=keys.get([...modifiers,mapped].join('+'));
      if(fallback)return fallback;
    }
    return null;}
 };
}
module.exports={createService};
