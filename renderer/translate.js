// translate.js —— 翻译插件：选中文本 → Ctrl+Alt+T → LLM 翻译（OpenAI 兼容接口）
// 配置在 设置 → 翻译（服务地址 / API Key / 模型 / 目标语言），请求走主进程 llm:chat
//
// 弹窗三件事（用户反馈）：
//   ① 必须居中 —— 根因是 #modal-mask 里遗留了一个空的 560px 宽 #modal-box（旧版 Modal 的容器），
//      它作为一个 flex 子项占着整行，把弹窗整体挤偏。已把那个空 div 从 HTML/CSS 删掉。
//   ② 原文框可以自己填 —— .tr-src 从 div 改成 textarea（未选中文本时进来就是空的，直接写/粘贴）。
//   ③ 未选中文本按快捷键也能弹 —— 原实现只弹个 toast 就 return，现在照常开框。
const Translate = (() => {
  const CFG_KEY = 'myide-translate-cfg';
  const LANGUAGES = ['中文','英文','日文','韩文','法文','德文','西班牙文','俄文','葡萄牙文','阿拉伯文'];
  function store() {
    let c;try { c=JSON.parse(localStorage.getItem(CFG_KEY)||'{}')||{}; } catch { c={}; }
    const profiles=Array.isArray(c.profiles)?c.profiles.filter(p=>p&&typeof p.id==='string').map(p=>({...p})):c.baseUrl||c.model||c.apiKey?[{id:'legacy',name:'原有翻译服务',provider:presets().find(p=>p.baseUrl&&p.baseUrl.replace(/\/+$/,'')===String(c.baseUrl||'').replace(/\/+$/,''))?.id||'custom',baseUrl:c.baseUrl||'',apiKey:c.apiKey||'',model:c.model||''}]:[];
    return {profiles,activeId:profiles.some(p=>p.id===c.activeId)?c.activeId:profiles[0]?.id||'',source:c.source||'自动检测',target:c.target||'中文'};
  }
  function saveStore(c){localStorage.setItem(CFG_KEY,JSON.stringify(c));}
  function getProfiles(){return store().profiles;}
  function saveProfiles(profiles,activeId,language={}){saveStore({...store(),...language,profiles,activeId});}
  function selectProfile(id){const c=store();if(c.profiles.some(p=>p.id===id))saveStore({...c,activeId:id});}
  function setLanguages(source,target){saveStore({...store(),source:source||'自动检测',target:target||'中文'});}
  function presets(){return (window.AiPanel?.PROVIDERS||[]).map(p=>({...p,models:[...p.models]}));}

  function getConfig() {
    const c=store(),{providerConfigs,...active}=c.profiles.find(p=>p.id===c.activeId)||{};return {...active,source:c.source,target:c.target};
  }
  function setConfig(c) {
    saveStore(c||{});
  }

  // 获取当前选中文本：CM6 编辑器（md/code）→ 输入框 → 页面选区
  function selectionText() {
    try {
      const cm = window.Viewer && Viewer.cm;
      if (cm && cm.view && cm.view.hasFocus) {
        const s = cm.view.state.selection.main;
        if (!s.empty) return cm.view.state.sliceDoc(s.from, s.to);
      }
    } catch {}
    const ae = document.activeElement;
    if (ae && /^(TEXTAREA|INPUT)$/.test(ae.tagName) &&
        ae.selectionStart != null && ae.selectionEnd > ae.selectionStart) {
      return ae.value.slice(ae.selectionStart, ae.selectionEnd);
    }
    const sel = window.getSelection && window.getSelection();
    return sel ? String(sel) : '';
  }

  // 网页位于独立视图，右键菜单直接传入选区，不能从宿主DOM重新读取选区。
  function run(srcOverride) {
    const cfg = getConfig();
    if (!cfg.baseUrl || !cfg.model) {
      MI.toast('请先配置 LLM：设置 → 翻译', 'err');
      if (window.Settings) Settings.open('translate');
      return;
    }
    const src = String(srcOverride != null ? srcOverride : (selectionText() || '')).trim();
    showBox(src);   // 未选中文本也照常开框（原实现只弹 toast 不打开，用户明确要求改）
  }

  // ---------- 结果弹窗（原文可编辑 + 译文 + 复制） ----------
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let box = null;
  let requestSerial=0;
  function closeBox() {
    if (!box) return;
    // 栈顶时用 Modal.hide 弹栈；被覆盖时直接移除（防错杀上层面板）
    if (window.Modal && Modal.stack[Modal.stack.length - 1] === box) Modal.hide();
    else box.remove();
    box = null;
    requestSerial++;
  }

  const IC_X = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
  const IC_SWAP = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 5.5h9.5M9.5 2.8L12.5 5.5l-3 2.7M13 10.5H3.5M6.5 7.8L3.5 10.5l3 2.7"/></svg>';
  const IC_GEAR = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="2.2"/><path d="M8 2.2v1.4M8 12.4v1.4M2.2 8h1.4M12.4 8h1.4M3.9 3.9l1 1M11.1 11.1l1 1M12.1 3.9l-1 1M4.9 11.1l-1 1"/></svg>';
  const IC_COPY = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="5.5" y="5.5" width="7.5" height="7.5" rx="1.4"/><path d="M3.5 10.5h-.5a1 1 0 0 1-1-1V3.5a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v.5"/></svg>';
  const IC_CHECK = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.2 8.5l3.1 3.1 6.5-6.8"/></svg>';

  function showBox(initialSrc) {
    closeBox();
    const initCfg = getConfig();
    const srcLangs = ['自动检测', ...LANGUAGES, ...(LANGUAGES.includes(initCfg.source) || initCfg.source === '自动检测' ? [] : [initCfg.source])];
    box = document.createElement('div');
    box.className = 'modal-panel tr-box';
    // 自管 Esc：焦点在文本框里时也关掉（否则全局 Esc 的语义在这里就不一致了）
    box.dataset.selfEsc = '1';
    box.innerHTML = `
      <div class="tr-top-strip">
        <select class="tr-lang-select" id="tr-source" aria-label="原文语言" title="原文语言">${srcLangs.map(x=>`<option value="${esc(x)}" ${x===initCfg.source?'selected':''}>${esc(x)}</option>`).join('')}</select>
        <button type="button" class="tr-ic-btn" id="tr-swap" aria-label="互换语言" title="互换原文与目标语言">${IC_SWAP}</button>
        <input class="tr-lang-target" id="tr-target" list="tr-languages" value="${esc(initCfg.target)}" aria-label="目标语言" title="目标语言（可直接输入自定义语言）">
        <datalist id="tr-languages">${LANGUAGES.map(x=>`<option value="${esc(x)}">`).join('')}</datalist>
        <span class="tr-top-spacer"></span>
        <select class="tr-svc-select" id="tr-provider" aria-label="翻译服务" title="切换翻译服务">${getProfiles().map(p=>`<option value="${esc(p.id)}" ${p.id===store().activeId?'selected':''}>${esc(p.name||p.model||'翻译服务')}</option>`).join('')}</select>
        <button type="button" class="tr-ic-btn" id="tr-settings" aria-label="管理翻译服务" title="管理翻译服务">${IC_GEAR}</button>
        <button type="button" class="tr-ic-btn x" id="tr-x" aria-label="关闭" title="关闭（Esc）">${IC_X}</button>
      </div>
      <div class="tr-body">
        <div class="tr-src-box">
          <textarea class="tr-src" id="tr-src" spellcheck="false" rows="3"
            placeholder="输入或粘贴要翻译的词句…"></textarea>
          <button type="button" class="tr-ic-btn tr-clear-btn" id="tr-clear" aria-label="清空原文" title="清空原文" hidden>${IC_X}</button>
        </div>
        <div class="tr-dst-card">
          <div class="tr-dst" id="tr-dst"></div>
          <button type="button" class="tr-ic-btn tr-copy-ic" id="tr-copy-ic" aria-label="复制译文" title="复制译文" hidden>${IC_COPY}</button>
        </div>
      </div>
      <div class="tr-foot">
        <span class="tr-hint">回车翻译 · Shift+Enter 换行</span>
        <button type="button" class="tr-btn-ghost" id="tr-close">关闭</button>
        <button type="button" class="tr-btn-ghost" id="tr-copy">复制</button>
        <button type="button" class="tr-btn-primary" id="tr-do">翻译</button>
      </div>`;
    Modal.show(box);

    const srcEl = box.querySelector('#tr-src');
    const dstEl = box.querySelector('#tr-dst');
    const sourceEl = box.querySelector('#tr-source');
    const targetEl = box.querySelector('#tr-target');
    const clearBtn = box.querySelector('#tr-clear');
    const copyIcBtn = box.querySelector('#tr-copy-ic');
    const copyBtn = box.querySelector('#tr-copy');
    const currentBox = box, button = box.querySelector('#tr-do');
    let translated = false;
    let copyTimer = null;
    srcEl.value = initialSrc || '';

    function syncUtilityButtons() {
      if (clearBtn) clearBtn.hidden = !srcEl.value;
      if (copyIcBtn) copyIcBtn.hidden = !translated || dstEl.classList.contains('tr-pending') || !(dstEl.textContent || '').trim();
    }
    function resetCopyFeedback() {
      if (copyTimer) { clearTimeout(copyTimer); copyTimer = null; }
      if (copyIcBtn) { copyIcBtn.classList.remove('copied'); copyIcBtn.innerHTML = IC_COPY; }
      if (copyBtn) { copyBtn.classList.remove('copied'); copyBtn.textContent = '复制'; }
    }
    syncUtilityButtons();

    async function doTranslate() {
      const src = srcEl.value.trim();
      if (!src) { MI.toast('请输入要翻译的文本', 'err'); srcEl.focus(); return; }
      const cfg = getConfig();
      if(!cfg.baseUrl||!cfg.model){MI.toast('请先配置翻译服务','err');return;}
      const target = cfg.target || '中文';
      const ticket=++requestSerial;translated=false;button.disabled=true;
      resetCopyFeedback();
      dstEl.classList.add('tr-pending');
      dstEl.textContent = '翻译中…';
      syncUtilityButtons();
      let r;
      try {
        r = await window.myIDE.llm.chat(cfg, [
          {
            role: 'system',
            content: '你是翻译引擎。'+(cfg.source&&cfg.source!=='自动检测'?'原文语言是'+cfg.source+'。':'自动检测原文语言。')+'将用户文本翻译成' + target +
              '。只输出译文本身，不要任何解释、原文复读或额外标记。若原文已是' + target + '则原样返回。',
          },
          { role: 'user', content: src },
        ]);
      } catch (e) { r = { error: (e && e.message) || String(e) }; }
      if(ticket!==requestSerial||box!==currentBox||!currentBox.isConnected)return;
      button.disabled=false;
      dstEl.classList.remove('tr-pending');
      if (r?.error || !r?.text) MI.toast('翻译失败：' + (r?.error || '服务没有返回结果'), 'err');
      else dstEl.textContent = r.text;
      translated=!!(r&&!r.error&&r.text);
      syncUtilityButtons();
    }

    function copyResult() {
      const txt = dstEl.textContent || '';
      if (!translated || !txt.trim() || dstEl.classList.contains('tr-pending')) { MI.toast('还没有译文', 'err'); return; }
      MI.copyText(txt);
      resetCopyFeedback();
      if (copyIcBtn) { copyIcBtn.classList.add('copied'); copyIcBtn.innerHTML = IC_CHECK; }
      if (copyBtn) { copyBtn.classList.add('copied'); copyBtn.innerHTML = IC_CHECK + '<span>已复制</span>'; }
      copyTimer = setTimeout(() => resetCopyFeedback(), 1300);
    }

    box.querySelector('#tr-x').onclick = closeBox;
    box.querySelector('#tr-close').onclick = closeBox;
    box.querySelector('#tr-do').onclick = () => doTranslate();
    box.querySelector('#tr-copy').onclick = copyResult;
    if (copyIcBtn) copyIcBtn.onclick = copyResult;
    if (clearBtn) {
      clearBtn.onclick = () => {
        requestSerial++; button.disabled = false; translated = false;
        resetCopyFeedback();
        srcEl.value = '';
        dstEl.classList.remove('tr-pending'); dstEl.textContent = '';
        syncUtilityButtons();
        srcEl.focus();
      };
    }
    box.querySelector('#tr-swap').onclick = () => {
      const prevSrc = sourceEl.value;
      const prevDst = targetEl.value.trim() || '中文';
      const nextSrc = prevDst;
      const nextDst = prevSrc === '自动检测' ? (prevDst === '中文' ? '英文' : '中文') : prevSrc;
      if (![...sourceEl.options].some((o) => o.value === nextSrc)) {
        const opt = document.createElement('option');
        opt.value = nextSrc; opt.textContent = nextSrc;
        sourceEl.appendChild(opt);
      }
      sourceEl.value = nextSrc;
      targetEl.value = nextDst;
      setLanguages(nextSrc, nextDst);
      if (translated && (dstEl.textContent || '').trim()) {
        srcEl.value = dstEl.textContent.trim();
        syncUtilityButtons();
      }
      if (srcEl.value.trim()) doTranslate();
    };
    box.querySelector('#tr-settings').onclick=()=>{
      const before=JSON.stringify(getConfig());
      // 设置覆盖在翻译上方，返回时更新实际选用的服务，原文和已完成的译文仍留在原弹窗。
      currentBox.style.display='none';
      Settings.open('translate',undefined,()=>{
        if(box!==currentBox||!currentBox.isConnected)return;
        currentBox.style.display='';
        const cfg=getConfig(),service=currentBox.querySelector('#tr-provider');
        service.innerHTML=getProfiles().map(p=>`<option value="${esc(p.id)}">${esc(p.name||p.model||'翻译服务')}</option>`).join('');service.value=cfg.id||'';
        targetEl.value=cfg.target;
        if(before!==JSON.stringify(cfg)){
          requestSerial++;button.disabled=false;translated=false;resetCopyFeedback();dstEl.classList.remove('tr-pending');dstEl.textContent='';syncUtilityButtons();
          if(srcEl.value.trim())doTranslate();
        }
      });
    };
    const changeLanguage=()=>{setLanguages(sourceEl.value,targetEl.value.trim());if(srcEl.value.trim())doTranslate();};
    sourceEl.onchange=changeLanguage;targetEl.onchange=changeLanguage;
    box.querySelector('#tr-provider').onchange=e=>{selectProfile(e.target.value);if(srcEl.value.trim())doTranslate();};
    srcEl.addEventListener('input',()=>{requestSerial++;button.disabled=false;translated=false;resetCopyFeedback();dstEl.classList.remove('tr-pending');dstEl.textContent='';syncUtilityButtons();});
    box.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeBox(); }
    });
    srcEl.addEventListener('keydown', (e) => {
      // 回车直接翻译（2026-11-03 用户要求），Ctrl+Enter 保留。
      // ⚠ 必须排除输入法组合态：中文输入时按回车是「上屏候选词」，
      //   不排除的话打「你好」按回车就会直接触发翻译（isComposing / keyCode 229 是
      //   Chromium 在组合态下的两种标记，两者都要判）。
      // Shift+Enter 留给换行 —— 多行原文（尤其是粘贴的段落）需要它。
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Enter' && !e.shiftKey && !e.altKey) { e.preventDefault(); doTranslate(); }
    });

    srcEl.focus();
    if (initialSrc) doTranslate();   // 带着选中文本进来的：直接翻，少一次点击
  }

  return { run, getConfig, setConfig, getProfiles, saveProfiles, selectProfile, setLanguages, presets, LANGUAGES, showBox, closeBox };
})();
window.Translate = Translate;

// 快捷键注册（Shortcuts.register 内部 rebuild，任意时机可调）
if (window.Shortcuts) {
  Shortcuts.register('translate', {
    desc: '翻译（选中文本直接翻；未选中则打开输入框）',
    keys: ['ctrl+alt+t'],
    run: () => Translate.run(),
  });
  const syncBrowserKeys=()=>{const keys=Shortcuts.bindings().find(x=>x.id==='translate')?.effectiveCombos||[];window.myIDE?.browser?.setTranslationKeys?.(keys).catch(error=>console.error('[translate keys]',error));};
  Shortcuts.onChanged(syncBrowserKeys);syncBrowserKeys();
}
