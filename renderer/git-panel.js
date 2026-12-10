// git-panel.js —— Git 提交（PyCharm 式左侧工具窗口：Ctrl+K / Alt+0 / Ctrl+3 / Ctrl+4）
// 布局：侧栏上半变更文件树 · 下半提交信息；选中文件 diff 显示在右侧主编辑区；日志窗口见 git-log.js
const GitPanel = (() => {
  let root = null;
  let rootGeneration=0;
  let state = null; // {isRepo, branch, changed, unborn}
  let lastTracked = null, lastTrackedVersion = null, lastTrackedRoot = null;
  let panelDirty = false;
  const checked = new Set(); // 勾选的待提交文件（跨刷新保留）
  let knownFiles = new Set(); // 只对首次出现的已跟踪改动使用默认选择，手动选择跨刷新保留
  let commitMsg = ''; // 刷新时保留未发出的提交信息
  // M4：进行中的 Git 操作与冲突清单（无本机 git 时后端返回 NORMAL / 空列表 → 天然隐藏）
  let op = null;            // { state, target, onto, step, total }
  let conflictFiles = [];   // [{ file, resolved }]

  // 面板 DOM（index.html 静态结构，init 时绑定事件）
  let filesEl = null; // #cd-files 上半文件区

  // ---------- 刷新 ----------
  let refreshSeq = 0; // 并发保护：仅最后一次调用的结果生效（旧响应晚到时丢弃，防状态闪回）
  const statusComplete=()=>!!state?.isRepo&&!state.error&&(!state.completeness||state.completeness==='complete');
  const allowMutation=()=>{if(statusComplete())return true;MI.toast('Git状态未完成，请刷新后再操作','err');return false;};
  let refreshActive = null;
  function refresh(options={}) {
    if (!root) return Promise.resolve();
    const request={operationRoot:root,generation:rootGeneration,seq:++refreshSeq,options:{...options}};
    // 保存和文件监听可能同时通知；合并为一次尾随扫描，仍读取最新磁盘，不能复用旧状态。
    if(refreshActive?.operationRoot===root&&refreshActive.generation===rootGeneration){
      const queued=refreshActive.queued;
      if(queued){queued.seq=request.seq;queued.options={...queued.options,...options,force:!!queued.options.force||!!options.force};return queued.promise;}
      request.promise=new Promise((resolve,reject)=>{request.resolve=resolve;request.reject=reject;});
      refreshActive.queued=request;return request.promise;
    }
    return startRefresh(request);
  }
  function refreshBusy(on){
    const button=document.getElementById('cd-refresh');
    if(button){button.disabled=on;button.setAttribute('aria-busy',String(on));button.title=on?'正在读取 Git 状态…':'刷新 Git 状态 (Ctrl+R)';}
  }
  function startRefresh(request){
    const job={...request,queued:null};refreshActive=job;refreshBusy(true);
    const finish=()=>{
      if(refreshActive===job){refreshActive=null;if(!job.queued)refreshBusy(false);}
      const next=job.queued;if(!next)return;
      if(next.operationRoot!==root||next.generation!==rootGeneration){next.resolve();return;}
      const pending=startRefresh(next);pending.then(next.resolve,next.reject);return pending;
    };
    return refreshOnce(job).then(async value=>{await finish();return value;},async error=>{await finish();throw error;});
  }
  async function refreshOnce({operationRoot,seq,options}) {
    const canReuseTracked = !options?.force && lastTrackedRoot === operationRoot && lastTrackedVersion && Array.isArray(lastTracked);
    const statusOpts = canReuseTracked ? { ...options, trackedVersion: lastTrackedVersion } : options;
    const [statusResult,opR,cfR]=await Promise.all([Promise.resolve().then(()=>window.myIDE.git.status(operationRoot,statusOpts)).catch(e=>({error:String(e.message||e),completeness:'error'})),gitSafe('opState',operationRoot),gitSafe('conflicts',operationRoot)]);
    let st=statusResult;
    if (seq !== refreshSeq||root!==operationRoot) return; // 期间又发起了新刷新：本响应已过期
    st=st||{error:'状态服务未返回结果',completeness:'error'};
    if (st.trackedUnchanged && lastTrackedRoot === operationRoot && Array.isArray(lastTracked)) {
      st = { ...st, tracked: lastTracked };
    } else if (Array.isArray(st.tracked)) {
      lastTracked = st.tracked;
      lastTrackedVersion = st.trackedVersion || null;
      lastTrackedRoot = operationRoot;
    }
    const incomplete=st.completeness&& !['complete','not-repo'].includes(st.completeness)||st.error&&st.isRepo!==false;
    if (incomplete && (options.force || state?.error !== st.error) && window.App?.getTool?.() === 'git') {
      MI.toast('读取 Git 状态失败：' + (st.error || '返回结果不完整'), 'err');
    }
    if(incomplete){state={...(state||{}),...st,isRepo:true,branch:st.branch||state?.branch||'Git',changed:st.changed||state?.changed||[],tracked:st.tracked||state?.tracked,error:st.error||'Git状态未完成',completeness:st.completeness||'error'};}
    else state={...st,...(!st.isRepo?{isRepo:false}:{}),completeness:st.completeness||'complete'};
    // M4：进行中的 Git 操作 + 冲突清单（并行取；失败/不支持就当没有 —— 软依赖，不阻塞主流程）
    if(seq!==refreshSeq||root!==operationRoot)return;
    op = opR && opR.state ? opR : null;
    conflictFiles = cfR && Array.isArray(cfR.files) ? cfR.files : [];
    if(statusComplete())syncChecked();
    render();
    if(!statusComplete())document.querySelectorAll('.hunk-act').forEach(b=>{b.disabled=true;});
    updateAheadBehind();
    App.updateStatusbar({ branch: state.branch, changed: statusComplete()?state.changed?.length:0, noRepo: !state.isRepo,gitStatusError:incomplete });
    // 文件树 Git 状态着色（PyCharm 式）
    // ⚠ 路径基准是**仓库根**（statusMatrix 返回的就是 repo 相对路径），不是项目根 ——
    //   把子目录当项目打开时，用项目根拼键会全部对不上（老写法就是这个毛病）。
    const repoRoot = state.root || root;
    const sep = String(repoRoot).includes('\\') ? '\\' : '/';
    const statusMap = {};
    if (state.isRepo && state.changed) {
      for (const c of state.changed) statusMap[repoRoot + sep + c.file] = c.status;
    }
    // M4：未解决的冲突文件改标「冲突」（比"已修改"更要紧，颜色单独一档）。
    // 冲突清单来自原生 git（cwd = 项目根）→ 项目根与仓库根不同时两套前缀都挂，保证能对上
    if (state.isRepo) {
      const psep = String(root || '').includes('\\') ? '\\' : '/';
      for (const f of conflictFiles) {
        if (!f || !f.file || f.resolved) continue;
        statusMap[repoRoot + sep + f.file] = 'conflict';
        if (root && root !== repoRoot) statusMap[root + psep + f.file] = 'conflict';
      }
    }
    // 顺带把「被 git 管理的文件」全量清单下发给文件树（「只看 Git 文件」过滤用）
    if (window.Tree) Tree.setGitStatus(statusMap, {
      isRepo: !!state.isRepo,
      root: repoRoot,
      tracked: state.tracked,
      trackedVersion: state.trackedVersion,
      completeness:state.completeness,
    });
  }

  // 新文件必须由用户主动选择；已选的新文件仍保留，消失/只读暂存项及时移除。
  function syncChecked() {
    if (!state || !state.changed) return;
    const entries=new Map(state.changed.map(c=>[c.file,c]));
    for(const file of checked){const c=entries.get(file);if((!c||c.inIndexOnly)&&!ignoredAll.has(file))checked.delete(file);}
    for(const c of entries.values())if(!knownFiles.has(c.file)&&!c.inIndexOnly&&c.status!=='added'&&c.xy!=='??')checked.add(c.file);
    knownFiles=new Set(entries.keys());
  }
  const isInIndexOnly = (f) => {
    const c = state && state.changed ? state.changed.find((x) => x.file === f) : null;
    return !!(c && c.inIndexOnly);
  };

  // ---------- 变更列表（Changelist）：命名分组 + 活动列表 + 随项目持久化 ----------
  // 存储：<项目根>/.myide/changelists.json（与 tasks.json 同思路：随项目走、可进 git）；
  // 写失败 / 只读盘 → 降级 localStorage（数据不能丢）。文件归属只记「非 Default 列表」，
  // 不在任何列表里 = 属于 Default —— 工作区永远是事实来源，列表只存归属覆盖。
  const CL_LSKEY = (p) => 'myide-changelists:' + p;
  const CL_FILE = (p) => (p ? String(p).replace(/[\\/]+$/, '') + '/.myide/changelists.json' : null);
  const configVersions = new Map(), configWrites = new Map();
  async function readConfig(f) {
    const r = await window.myIDE.fs.readFile(f);
    configVersions.set(f, r && r.version && r.version.absent ? r.version : null);
    if (!r || r.content == null) return null;
    const data = JSON.parse(r.content); configVersions.set(f, r.version); return data;
  }
  function writeConfig(f, data) {
    const tail = (configWrites.get(f) || Promise.resolve()).then(async () => {
      await window.myIDE.fs.mkdir(f.slice(0, f.lastIndexOf('/')));
      const r = await window.myIDE.fs.writeFile(f, data, undefined, { expectedVersion: configVersions.get(f) });
      if (r && r.ok) configVersions.set(f, r.version);
      else MI.toast('项目配置保存失败，已保留本地副本：' + (r?.error || '未返回成功'), 'err');
    }).catch((e) => MI.toast('项目配置保存失败，已保留本地副本：' + String(e.message || e), 'err'));
    configWrites.set(f, tail); tail.then(() => { if (configWrites.get(f) === tail) configWrites.delete(f); });
  }
  let cls = { active: 'default', lists: [] };   // lists: [{id, name, files:[posix 相对路径]}]
  const clPath = (f) => String(f == null ? '' : f).replace(/\\/g, '/');
  function clNormalize(raw) {
    const o = raw && typeof raw === 'object' ? raw : {};
    const lists = Array.isArray(o.lists) ? o.lists
      .filter((l) => l && l.id && l.id !== 'default' && l.name)
      .map((l) => ({ id: String(l.id), name: String(l.name), files: Array.isArray(l.files) ? l.files.map(clPath) : [] })) : [];
    const active = o.active && (o.active === 'default' || lists.some((l) => l.id === o.active)) ? o.active : 'default';
    return { active, lists };
  }
  async function loadCls() {
    const f = CL_FILE(root);
    if (!f) { cls = { active: 'default', lists: [] }; return; }
    let raw = null;
    try { raw = await readConfig(f); } catch {}
    if (!raw) { try { raw = JSON.parse(localStorage.getItem(CL_LSKEY(root)) || 'null'); } catch {} }
    cls = clNormalize(raw);
    render();
  }
  function saveCls() {
    // 锁定写入目标：排队期间用户可能已经切项目（tasks.js 踩过这个串档坑）
    const snapRoot = root, f = CL_FILE(root), data = JSON.stringify(cls, null, 2);
    try { localStorage.setItem(CL_LSKEY(snapRoot), data); } catch {}
    if (!f) return;
    writeConfig(f, data);
  }
  const clNameOf = (id) => (id === 'default' ? 'Default' : ((cls.lists.find((l) => l.id === id) || {}).name || id));
  function clListOf(file) {
    const p = clPath(file);
    for (const l of cls.lists) if (l.files.indexOf(p) >= 0) return l.id;
    return 'default';
  }
  function clMoveTo(file, lid) {
    const p = clPath(file);
    for (const l of cls.lists) l.files = l.files.filter((x) => x !== p);
    const t = cls.lists.find((l) => l.id === lid);
    if (t && t.files.indexOf(p) < 0) t.files.push(p);
    saveCls();
    render();
  }
  function clNew(name) {
    const id = 'cl' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    cls.lists.push({ id, name: String(name).trim(), files: [] });
    saveCls();
    return id;
  }
  function clSetActive(lid) {
    cls.active = lid;
    saveCls();
    render();
  }

  // ---------- 远程凭证（localStorage myide-git-auth-map：按主机 {host:{username,password}}，多主机互不覆盖）----------
  function getGitAuthMap() {
    try {
      const m = JSON.parse(localStorage.getItem('myide-git-auth-map') || 'null');
      if (m && typeof m === 'object') return m;
    } catch {}
    try { // 旧版全局单份凭证迁移 → 兜底键 '*'（对任何主机生效，优先级低于按 host 保存的）
      const old = JSON.parse(localStorage.getItem('myide-git-auth') || 'null');
      if (old && old.username) {
        const m = { '*': { username: old.username, password: old.password || '' } };
        localStorage.setItem('myide-git-auth-map', JSON.stringify(m));
        localStorage.removeItem('myide-git-auth');
        return m;
      }
    } catch {}
    return {};
  }
  function saveGitAuthMap(host, cred) {
    const m = getGitAuthMap();
    if (cred && cred.username) m[host] = cred; else delete m[host];
    localStorage.setItem('myide-git-auth-map', JSON.stringify(m));
  }
  // 远程 URL → 主机（含端口），用于按主机读写凭证；解析失败返回 null
  function hostOfUrl(url) {
    try { return new URL(url).host; } catch { return null; }
  }

  // ---------- 远程管理弹窗（remote 列表 + 新增 + 认证凭证）----------
  // 远程地址拆解 + 打码：界面上只显示 host / path（凭证不该明文铺在列表里），
  // 但 tooltip 要给出完整地址（打码后）——不然用户没法核对到底配的是哪个仓库。
  function splitRemote(u) {
    const full = String(u || '');
    let rest = full, scheme = '';
    const m = rest.match(/^([a-zA-Z+]+):\/\//);
    if (m) { scheme = m[1] + '://'; rest = rest.slice(m[0].length); }
    const at = rest.lastIndexOf('@');
    let cred = '';
    if (at >= 0 && rest.slice(0, at).indexOf('/') === -1) { cred = rest.slice(0, at); rest = rest.slice(at + 1); }
    const slash = rest.indexOf('/');
    const host = slash >= 0 ? rest.slice(0, slash) : rest;
    const path = slash >= 0 ? rest.slice(slash + 1) : '';
    return { scheme, cred, host, path, hasCred: !!cred };
  }
  function maskRemote(u) {
    const p = splitRemote(u);
    return p.scheme + p.host + (p.path ? '/' + p.path : '');
  }
  const httpRemote = url => /^https?:\/\//i.test(url);

  async function openRemoteDialog({ remote, target, authenticate = false, runDiagnose = false } = {}) {
    if (!root) { MI.toast('请先打开一个文件夹', 'err'); return; }
    const operationRoot = root, epoch = rootGeneration;
    const valid = () => root === operationRoot && rootGeneration === epoch;
    let r;
    try { r = await window.myIDE.git.listRemotes(operationRoot); }
    catch (error) { if (valid()) MI.toast('远程仓库读取失败: ' + safeSyncText(error.message), 'err'); return; }
    if (!valid()) return;
    if (r.error) { MI.toast(safeSyncText(r.error), 'err'); return; }
    const box = document.createElement('div');
    box.id = 'br-box'; box.className = 'git-remote-dialog';
    Modal.show(box);
    const primary = (r.remotes || []).find(x => x.name === 'origin') || (r.remotes || [])[0];
    let activeRemote = (r.remotes || []).find(x => x.name === remote) || (!remote ? primary : null);
    let activeHost = activeRemote && httpRemote(activeRemote.url) ? hostOfUrl(activeRemote.url) || '' : '';
    let editingRemote = null, testing = false, diagnosing = false;
    const connResults = new Map(); // remoteName -> { state: 'busy'|'ok'|'err', text }
    // 主机草稿与已保存配置分开，切换时保留尚未保存的输入。
    const drafts = new Map();
    const credential = h => drafts.get(h) || getGitAuthMap()[h] || {};
    const attr = value => esc(value).replace(/"/g, '&quot;');
    const RM_IC = {
      cloud: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.6 12.2h7a2.6 2.6 0 0 0 .3-5.2A3.7 3.7 0 0 0 4.8 6a2.8 2.8 0 0 0-.2 6.2z"/></svg>',
      pulse: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M1.8 8.2h2.7l1.6-4 2.4 7.6 1.7-3.6h4"/></svg>',
      key: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><circle cx="5.5" cy="8" r="2.7"/><path d="M8.2 8h5.2M11.6 8v2.2M13.4 8v1.6"/></svg>',
      more: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><circle cx="3.5" cy="8" r="1.1" fill="currentColor" stroke="none"/><circle cx="8" cy="8" r="1.1" fill="currentColor" stroke="none"/><circle cx="12.5" cy="8" r="1.1" fill="currentColor" stroke="none"/></svg>',
      shield: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2l5 1.8v3.8c0 3.1-2.1 5.3-5 6.4-2.9-1.1-5-3.3-5-6.4V3.8z"/><path d="M6 8l1.4 1.4 2.8-3"/></svg>',
      ok: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.8"/><path d="M5.4 8.2l1.8 1.8 3.5-3.8"/></svg>',
      err: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.8"/><path d="M6 6l4 4M10 6l-4 4"/></svg>',
      copy: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="5.5" y="5.5" width="7.8" height="7.8" rx="1.4"/><path d="M3.2 10.5V3.9A1.2 1.2 0 0 1 4.4 2.7h6.6"/></svg>',
    };
    const protoLabel = (url) => {
      if (/^https:\/\//i.test(url)) return 'HTTPS';
      if (/^http:\/\//i.test(url)) return 'HTTP';
      if (/^ssh:\/\//i.test(url) || /^[^/]+@[^:]+:/.test(url)) return 'SSH';
      return 'GIT';
    };
    const dirtyEl = document.getElementById('cd-dirty');
    const aheadN = Number(dirtyEl?.dataset.ahead || 0) || 0;
    const behindN = Number(dirtyEl?.dataset.behind || 0) || 0;
    const deltaHtml = (aheadN || behindN)
      ? `<span class="rm-delta">${aheadN ? '↑' + aheadN : ''}${aheadN && behindN ? ' ' : ''}${behindN ? '↓' + behindN : ''}</span>`
      : '';
    box.innerHTML = `
      <div class="m-head rm-head-calm">
        <span class="rm-head-ic">${RM_IC.cloud}</span>
        <div class="rm-head-tx">
          <div class="rm-head-row">
            <span class="rm-title">远程仓库与连接诊断</span>
            <span class="rm-track-pill" id="rm-track-pill" hidden></span>
          </div>
          <p class="rm-cap" id="rm-target"></p>
        </div>
        <div class="rm-head-acts">
          <button type="button" class="tb-btn" id="rm-toggle-add" aria-expanded="false">${IC.plus} 添加仓库</button>
          ${closeBtn('rm-x')}
        </div>
      </div>
      <div class="m-body">
        <section class="rm-section">
          <div id="rm-list"></div>
          <form id="rm-add-form" class="rm-form" hidden>
            <div class="rm-add-fields"><label>远程名称<input id="rm-name" value="origin" spellcheck="false" required></label><label>克隆地址<input id="rm-url" placeholder="从仓库页面复制克隆地址" spellcheck="false" required></label></div>
            <div class="rm-form-actions"><button type="button" class="tb-btn" id="rm-cancel-add">取消</button><button class="tb-btn primary" id="rm-add" type="submit">添加仓库</button></div>
          </form>
        </section>
        <details class="rm-auth" id="rm-auth">
          <summary><span><strong>连接认证</strong><span class="rm-auth-summary" id="rm-auth-summary"></span></span><span class="rm-chevron">${IC.chevDown}</span></summary>
          <form id="rm-auth-form" class="rm-form">
            <label>主机<input id="rm-host" list="rm-hosts" spellcheck="false" placeholder="git.example.com:3000" value="${attr(activeHost)}" required></label><datalist id="rm-hosts"></datalist>
            <p class="rm-cap" id="rm-auth-note" role="status"></p>
            <div class="rm-credentials" id="rm-credentials" hidden><label>用户名<input id="rm-user" spellcheck="false" autocomplete="off" placeholder="Git 服务账号"></label><label>密码 / 访问令牌<input id="rm-pass" type="password" autocomplete="off" placeholder="有仓库写入权限的令牌"></label></div>
            <div class="rm-auth-foot"><div class="rm-form-actions"><button class="tb-btn" id="rm-edit-auth" type="button" aria-controls="rm-credentials" aria-expanded="false">填写 KiraKira 凭证</button><button class="tb-btn" id="rm-check" type="button">验证推送连接</button><button class="tb-btn primary" id="rm-save-auth" type="submit" hidden>保存认证</button></div></div>
            <div id="rm-check-result" class="rm-note" role="status" hidden></div>
          </form>
        </details>
        <section class="rm-diag-card" id="rm-diag-card">
          <div class="rm-diag-head">
            <span class="rm-diag-title">${RM_IC.shield}<span>环境与一键连接体检</span></span>
            <button type="button" class="tb-btn primary" id="rm-run-diag">${RM_IC.pulse} 一键连接体检</button>
          </div>
          <div class="rm-diag-env" id="rm-diag-env"></div>
          <div class="rm-diag-steps" id="rm-diag-steps" hidden></div>
        </section>
      </div>`;
    const q = selector => box.querySelector(selector);
    const closeMoreMenus = (except = null) => {
      for (const m of box.querySelectorAll('.rm-more-menu')) {
        if (m !== except) m.hidden = true;
      }
    };
    const onBoxClick = () => closeMoreMenus();
    box.addEventListener('click', onBoxClick);
    const showAuthNote = h => {
      const saved = getGitAuthMap();
      const embedded = activeRemote && h === hostOfUrl(activeRemote.url) && splitRemote(activeRemote.url).hasCred;
      q('#rm-auth-note').textContent = saved[h]?.username
        ? '此主机已保存 KiraKira 凭证。验证会使用这份凭证。'
        : embedded ? '此仓库地址已带凭证，KiraKira 未单独保存。'
          : 'KiraKira 未保存凭证，验证时会尝试匿名访问或系统 Git 凭证。';
      q('#rm-auth-summary').textContent = saved[h] ? '已保存凭证' : '使用地址或系统认证';
      q('#rm-edit-auth').textContent = saved[h]?.username ? '编辑 KiraKira 凭证' : '填写 KiraKira 凭证';
      q('#rm-hosts').replaceChildren(...[...new Set([...(r.remotes || []).map(x => hostOfUrl(x.url)), ...Object.keys(saved)])].filter(x => x && x !== '*').map(h => { const o = document.createElement('option'); o.value = h; return o; }));
      q('#rm-check').disabled = testing || !activeRemote || !httpRemote(activeRemote.url) || h !== hostOfUrl(activeRemote.url);
    };
    const showCredentialFields = visible => {
      q('#rm-credentials').hidden = !visible;
      q('#rm-save-auth').hidden = !visible;
      q('#rm-edit-auth').setAttribute('aria-expanded', String(visible));
      q('#rm-user').required = visible;
    };
    q('#rm-edit-auth').onclick = () => {
      if (!valid() || testing) return;
      const fields = q('#rm-credentials');
      showCredentialFields(fields.hidden);
      if (!fields.hidden) q('#rm-user').focus();
    };
    const rememberDraft = () => drafts.set(activeHost, { username: q('#rm-user').value, password: q('#rm-pass').value });
    const selectHost = h => {
      rememberDraft(); activeHost = h;
      q('#rm-host').value = h;
      const c = credential(h);
      q('#rm-user').value = c.username || ''; q('#rm-pass').value = c.password || '';
      q('#rm-check-result').hidden = true;
      showCredentialFields(Boolean(c.username || c.password));
      showAuthNote(h);
    };
    q('#rm-host').onchange = () => selectHost(q('#rm-host').value.trim());
    for (const selector of ['#rm-host', '#rm-user', '#rm-pass']) {
      q(selector).addEventListener('input', () => { q('#rm-check-result').hidden = true; });
    }
    q('#rm-user').value = credential(activeHost).username || '';
    q('#rm-pass').value = credential(activeHost).password || '';
    showAuthNote(activeHost);
    q('#rm-x').onclick = () => Modal.hide();
    const toggleAdd = (show, edit = null) => {
      editingRemote = edit;
      const form = q('#rm-add-form');
      const row = edit && [...q('#rm-list').children].find(item => item.dataset.remote === edit.name);
      if (row) row.appendChild(form);
      else q('#rm-list').after(form);
      form.hidden = !show;
      q('#rm-toggle-add').setAttribute('aria-expanded', String(show && !edit));
      if (show) {
        q('#rm-name').value = edit?.name || ((r.remotes || []).some(x => x.name === 'origin') ? '' : 'origin');
        q('#rm-name').readOnly = !!edit;
        q('#rm-url').value = edit ? (httpRemote(edit.url) ? maskRemote(edit.url) : edit.url) : '';
        q('#rm-add').textContent = edit ? '保存地址' : '添加仓库';
        q('#rm-url').focus();
      }
    };
    q('#rm-toggle-add').onclick = () => {
      if (!q('#rm-add').disabled && !testing) toggleAdd(q('#rm-add-form').hidden || !!editingRemote);
    };
    q('#rm-cancel-add').onclick = () => toggleAdd(false);
    const authSection = q('#rm-auth');
    function renderAuthStatuses() {
      const saved = getGitAuthMap();
      for (const row of q('#rm-list').children) {
        const rm = (r.remotes || []).find(item => item.name === row.dataset.remote);
        if (!rm) continue;
        const status = row.querySelector('.rm-cred');
        status.textContent = !httpRemote(rm.url) ? '系统 Git' : saved[hostOfUrl(rm.url)] ? '已保存凭证' :
          splitRemote(rm.url).hasCred ? '地址已带凭证' : '自动认证';
        const badge = row.querySelector('.rm-conn-badge');
        const cr = connResults.get(rm.name);
        if (badge) {
          badge.hidden = !cr;
          if (cr) {
            badge.className = 'rm-conn-badge ' + cr.state;
            badge.textContent = cr.text;
          }
        }
      }
    }
    function openAuth(rm, row, failed = false) {
      if (testing || !httpRemote(rm.url)) return;
      activeRemote = rm;
      row.appendChild(authSection);
      selectHost(hostOfUrl(rm.url) || '');
      authSection.hidden = false;
      authSection.open = true;
      if (failed) showCredentialFields(true);
      q(q('#rm-credentials').hidden ? '#rm-edit-auth' : '#rm-user').focus();
    }
    async function migrateEmbeddedCred(rm) {
      if (!valid() || !box.isConnected || !rm || !httpRemote(rm.url)) return;
      let parsed;
      try { parsed = new URL(rm.url); } catch { return; }
      const host = parsed.host;
      const cleanUrl = maskRemote(rm.url);
      if (!host || cleanUrl === rm.url) return;
      const user = decodeURIComponent(parsed.username || '');
      const pass = decodeURIComponent(parsed.password || '');
      try {
        if (user) {
          const saved = getGitAuthMap();
          if (!saved[host]?.username) saveGitAuthMap(host, { username: user, password: pass });
        }
        const ar = await window.myIDE.git.addRemote(operationRoot, { name: rm.name, url: cleanUrl, previousUrl: rm.url });
        if (!valid() || !box.isConnected) return;
        if (!ar?.ok) { MI.toast('迁出凭证失败：' + safeSyncText(ar?.error || '未知错误'), 'err'); return; }
        const rr = await window.myIDE.git.listRemotes(operationRoot);
        if (valid() && box.isConnected && !rr?.error) {
          r.remotes = rr.remotes || [];
          activeRemote = r.remotes.find(item => item.name === rm.name) || activeRemote;
          renderList(r.remotes);
          loadDiagEnv(false);
        }
        MI.toast('已将内嵌凭证迁出到 KiraKira 安全凭证并清理仓库地址', 'ok');
      } catch (e) {
        if (valid() && box.isConnected) MI.toast('迁出凭证失败：' + safeSyncText(e.message || e), 'err');
      }
    }
    async function quickTestRemote(rm, row) {
      if (!valid() || testing || !rm || !httpRemote(rm.url)) return;
      const started = Date.now();
      testing = true;
      activeRemote = rm;
      connResults.set(rm.name, { state: 'busy', text: '测试中…' });
      renderAuthStatuses();
      try {
        const receipt = await window.myIDE.git.checkRemote(operationRoot, { name: rm.name, auth: getGitAuthMap() });
        if (!valid() || !box.isConnected) return;
        const ms = Math.max(1, Date.now() - started);
        if (receipt?.ok) {
          connResults.set(rm.name, { state: 'ok', text: `已连通 · ${ms}ms` });
          MI.toast(`已连通 ${rm.name} 推送服务（${ms}ms）`, 'ok');
        } else {
          const err = safeSyncText(receipt?.error || '连接失败');
          const isAuthErr = /40[13]|拒绝访问|认证|令牌|用户名|permission|auth/i.test(err);
          connResults.set(rm.name, { state: 'err', text: isAuthErr ? '认证失败' : '连接异常' });
          MI.toast(err, 'err');
          if (isAuthErr && row?.isConnected) { testing = false; openAuth(rm, row, true); }
        }
      } catch (e) {
        if (valid() && box.isConnected) {
          connResults.set(rm.name, { state: 'err', text: '连接异常' });
          MI.toast('测试连接失败：' + safeSyncText(e.message || e), 'err');
        }
      } finally {
        testing = false;
        if (box.isConnected) { renderAuthStatuses(); showAuthNote(activeHost); }
      }
    }
    const renderList = remotes => {
      const list = q('#rm-list');
      if (list.contains(authSection)) list.after(authSection);
      if (list.contains(q('#rm-add-form'))) toggleAdd(false);
      authSection.open = false;
      authSection.hidden = true;
      const preferred = remotes.find(x => x.name === 'origin') || remotes[0];
      const trackPill = q('#rm-track-pill');
      const targetStr = target && remotes.some(item => item.name === remote) ? target
        : (preferred && state?.branch && state.branch !== '(无提交)' ? preferred.name + '/' + state.branch : '');
      if (trackPill) {
        if (targetStr && state?.branch && state.branch !== '(无提交)') {
          trackPill.hidden = false;
          trackPill.innerHTML = `${IC.branch}<span>${esc(state.branch)} → ${esc(targetStr)}</span>${deltaHtml}`;
        } else {
          trackPill.hidden = true;
        }
      }
      q('#rm-target').textContent = target && remotes.some(item => item.name === remote) ? '操作目标 ' + target :
        preferred && state?.branch && state.branch !== '(无提交)'
        ? '默认推送到 ' + preferred.name + '/' + state.branch
        : preferred ? '已绑定 ' + preferred.name : '添加克隆地址后可拉取和推送';
      list.replaceChildren();
      if (!remotes.length) { const empty = document.createElement('div'); empty.className = 'rm-empty'; empty.textContent = '尚未连接远程仓库'; list.append(empty); toggleAdd(true); }
      for (const rm of remotes) {
        const sp = splitRemote(rm.url), row = document.createElement('article'); row.className = 'rm-item';
        row.dataset.remote = rm.name;
        const isHttp = httpRemote(rm.url);
        const migrateBanner = isHttp && sp.hasCred
          ? `<div class="rm-migrate">${IC.warn}<span>仓库地址内嵌了账号密码，改密码后容易 401 或与新凭证打架。</span><button type="button" class="tb-btn rm-migrate-btn">一键迁出到安全凭证</button></div>`
          : '';
        row.innerHTML = `
          <div class="rm-item-head">
            <span class="rm-name"></span>
            <span class="rm-cred"></span>
            <span class="rm-conn-badge" hidden></span>
            <span class="rm-acts">
              <button type="button" class="tb-btn rm-test-btn" ${isHttp ? '' : 'hidden'}>${RM_IC.pulse} 测试连接</button>
              <button type="button" class="rm-config tb-btn">${RM_IC.key} 配置认证</button>
              <button type="button" class="tb-btn rm-more-btn" aria-label="更多操作" title="更多操作">${RM_IC.more}</button>
              <div class="rm-more-menu" hidden>
                <button type="button" class="rm-more-item rm-fetch">${IC.refresh} 立即抓取</button>
                <button type="button" class="rm-more-item rm-edit">编辑地址</button>
                <button type="button" class="rm-more-item rm-copy-url">${RM_IC.copy} 复制干净地址</button>
                <div class="rm-more-sep"></div>
                <button type="button" class="rm-more-item rm-del rm-remove" title="移除本机的远程连接">${IC.trash} 移除</button>
              </div>
            </span>
          </div>
          <div class="rm-item-url">
            <span class="rm-proto">${esc(protoLabel(rm.url))}</span>
            <span class="rm-host"></span><span class="rm-path"></span>
          </div>
          ${migrateBanner}
          <details class="rm-branch-list"><summary>远程分支</summary><div class="rm-branches"></div></details>`;
        row.querySelector('.rm-name').textContent = rm.name;
        row.querySelector('.rm-host').textContent = sp.host || '';
        row.querySelector('.rm-path').textContent = sp.path ? ' / ' + sp.path : '';
        row.querySelector('.rm-item-url').title = '完整地址（凭证已打码）：' + maskRemote(rm.url);
        const config = row.querySelector('.rm-config');
        config.hidden = !isHttp;
        config.onclick = () => { if (valid()) { closeMoreMenus(); openAuth(rm, row); } };
        const testBtn = row.querySelector('.rm-test-btn');
        if (testBtn) testBtn.onclick = () => { closeMoreMenus(); quickTestRemote(rm, row); };
        const moreBtn = row.querySelector('.rm-more-btn');
        const moreMenu = row.querySelector('.rm-more-menu');
        if (moreBtn && moreMenu) {
          moreBtn.onclick = (e) => {
            e.stopPropagation();
            const willOpen = moreMenu.hidden;
            closeMoreMenus(moreMenu);
            moreMenu.hidden = !willOpen;
          };
          moreMenu.onclick = (e) => e.stopPropagation();
        }
        const fetchBtn = row.querySelector('.rm-fetch');
        if (fetchBtn) fetchBtn.onclick = async () => {
          closeMoreMenus();
          if (!valid() || testing) return;
          connResults.set(rm.name, { state: 'busy', text: '抓取中…' });
          renderAuthStatuses();
          try {
            const fr = await window.myIDE.git.fetch(operationRoot, { auth: getGitAuthMap() });
            if (!valid() || !box.isConnected) return;
            if (fr?.ok) {
              connResults.set(rm.name, { state: 'ok', text: '已抓取最新' });
              const rr = await window.myIDE.git.listRemotes(operationRoot);
              if (valid() && box.isConnected && !rr?.error) { r.remotes = rr.remotes || []; renderList(r.remotes); }
              MI.toast('已抓取远程分支更新', 'ok');
              updateAheadBehind();
            } else {
              connResults.set(rm.name, { state: 'err', text: '抓取失败' });
              renderAuthStatuses();
              MI.toast('抓取失败：' + safeSyncText(fr?.error || '未知错误'), 'err');
            }
          } catch (e) {
            if (valid() && box.isConnected) {
              connResults.set(rm.name, { state: 'err', text: '抓取失败' });
              renderAuthStatuses();
              MI.toast('抓取失败：' + safeSyncText(e.message || e), 'err');
            }
          }
        };
        const copyBtn = row.querySelector('.rm-copy-url');
        if (copyBtn) copyBtn.onclick = () => {
          closeMoreMenus();
          const clean = isHttp ? maskRemote(rm.url) : rm.url;
          MI.copyText?.(clean);
          MI.toast('已复制不含凭证的仓库地址', 'ok');
        };
        const migBtn = row.querySelector('.rm-migrate-btn');
        if (migBtn) migBtn.onclick = () => migrateEmbeddedCred(rm);
        row.querySelector('.rm-edit').onclick = () => { closeMoreMenus(); if (valid() && !testing && !q('#rm-add').disabled) toggleAdd(true, rm); };
        row.querySelector('.rm-remove').onclick = async () => {
          closeMoreMenus();
          const button = row.querySelector('.rm-remove');
          if (!valid() || testing || button.disabled) return;
          button.disabled = true;
          try {
            const yes = await Modal.confirm('移除远程连接', '移除「' + rm.name + '」？远端仓库和本地文件均保留。');
            if (!yes || !valid() || !box.isConnected) return;
            const dr = await window.myIDE.git.removeRemote(operationRoot, rm.name);
            if (!valid() || !box.isConnected) return;
            if (dr.ok) {
              const rr = await window.myIDE.git.listRemotes(operationRoot);
              if (valid() && box.isConnected) {
                if (rr.error) MI.toast('远程仓库读取失败: ' + safeSyncText(rr.error), 'err');
                else {
                  r.remotes = rr.remotes || [];
                  if (activeRemote?.name === rm.name) { activeRemote = null; selectHost(''); }
                  if (editingRemote?.name === rm.name) toggleAdd(false);
                  renderList(r.remotes);
                }
                refresh();
              }
            } else MI.toast('移除失败: ' + safeSyncText(dr.error), 'err');
          } catch (error) { if (valid() && box.isConnected) MI.toast('移除失败: ' + safeSyncText(error.message), 'err'); }
          finally { button.disabled = false; }
        };
        const branches = row.querySelector('.rm-branches');
        for (const branch of rm.branches || []) {
          const el = document.createElement('div'); el.className = 'rm-br' + (branch.head ? ' rm-br-head' : '');
          el.innerHTML = '<span class="rm-br-dot">' + (branch.head ? '●' : '○') + '</span><span class="rm-br-name"></span><span class="rm-br-oid"></span>';
          el.querySelector('.rm-br-name').textContent = branch.name; el.querySelector('.rm-br-oid').textContent = branch.oid || ''; branches.append(el);
        }
        if (!(rm.branches || []).length) branches.innerHTML = '<div class="rm-br-empty">拉取后显示远程分支</div>';
        row.querySelector('.rm-branch-list > summary').textContent = '远程分支' + (rm.branches?.length ? ' · ' + rm.branches.length : '');
        if (isHttp && rm.name === activeRemote?.name) {
          row.appendChild(authSection);
          authSection.hidden = false;
        }
        list.append(row);
      }
      renderAuthStatuses();
    };
    const renderDiagEnv = (env) => {
      const wrap = q('#rm-diag-env');
      if (!wrap || !env) return;
      const userChip = env.userName && env.userEmail
        ? `${esc(env.userName)} &lt;${esc(env.userEmail)}&gt;`
        : '<span class="rm-env-warn">未配置</span>';
      const proxyChip = env.proxy ? esc(safeSyncText(env.proxy)) : '直连';
      const repoChip = env.indexLock?.exists
        ? '<span class="rm-env-err">存在 index.lock</span>'
        : (env.opState && env.opState !== 'NORMAL' ? `<span class="rm-env-warn">进行中: ${esc(env.opState)}</span>` : '正常');
      wrap.innerHTML = `
        <span class="rm-env-chip"><b>提交身份</b> ${userChip}</span>
        <span class="rm-env-chip"><b>网络代理</b> ${proxyChip}</span>
        <span class="rm-env-chip"><b>仓库状态</b> ${repoChip}</span>`;
    };
    const renderDiagSteps = (diag) => {
      const stepsEl = q('#rm-diag-steps');
      if (!stepsEl) return;
      const steps = diag?.steps || [];
      stepsEl.hidden = !steps.length;
      stepsEl.replaceChildren();
      for (const s of steps) {
        const el = document.createElement('div');
        el.className = 'rm-diag-step ' + (s.state || 'ok');
        const ic = s.state === 'ok' ? RM_IC.ok : s.state === 'err' ? RM_IC.err : IC.warn;
        el.innerHTML = `<span class="rm-step-ic ${esc(s.state || 'ok')}">${ic}</span><div class="rm-step-body"><div class="rm-step-title"></div><div class="rm-step-desc"></div></div>`;
        el.querySelector('.rm-step-title').textContent = s.title || '';
        el.querySelector('.rm-step-desc').textContent = s.desc || '';
        const addFix = (label, primaryBtn, fn) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'tb-btn rm-step-fix' + (primaryBtn ? ' primary' : '');
          b.textContent = label;
          b.onclick = () => { if (valid() && box.isConnected) fn(); };
          el.appendChild(b);
        };
        if (s.code === 'INDEX_LOCK') {
          addFix('一键清理锁文件', true, async () => {
            const cr = await window.myIDE.git.clearIndexLock?.(operationRoot);
            if (!valid() || !box.isConnected) return;
            if (cr?.ok) { MI.toast('已清理残留的 .git/index.lock', 'ok'); loadDiagEnv(true); }
            else MI.toast(safeSyncText(cr?.error || '清理失败'), 'err');
          });
        } else if (s.code === 'PROXY_UNREACHABLE' && diag?.env?.origin) {
          addFix('为此主机设为直连', true, async () => {
            const sr = await window.myIDE.git.setHostDirectProxy?.(operationRoot, { url: diag.env.origin });
            if (!valid() || !box.isConnected) return;
            if (sr?.ok) { MI.toast(`已为 ${diag.env.host} 配置直连绕过代理`, 'ok'); loadDiagEnv(true); }
            else MI.toast(safeSyncText(sr?.error || '写入配置失败'), 'err');
          });
        } else if (s.code === 'AUTH') {
          addFix('填写新凭证', true, () => {
            const rm = activeRemote || (r.remotes || [])[0];
            const row = rm && [...q('#rm-list').children].find(item => item.dataset.remote === rm.name);
            if (rm && row) openAuth(rm, row, true);
          });
        } else if (s.code === 'EMBEDDED_CRED') {
          addFix('一键迁出', false, () => {
            const rm = activeRemote || (r.remotes || []).find(x => httpRemote(x.url) && splitRemote(x.url).hasCred);
            if (rm) migrateEmbeddedCred(rm);
          });
        } else if (s.code === 'MISSING_USER') {
          addFix('配置姓名邮箱', false, () => {
            Modal.hide();
            if (window.Settings?.open) window.Settings.open('git');
            else openAuthorDialog();
          });
        } else if (s.code === 'UNFINISHED') {
          addFix('去处理冲突', true, () => {
            Modal.hide();
            window.App?.showTool?.('git');
            document.getElementById('cd-op-bar')?.scrollIntoView?.({ block: 'nearest' });
          });
        } else if (s.code === 'REMOTE_MISSING') {
          addFix('添加仓库', true, () => toggleAdd(true));
        }
        stepsEl.appendChild(el);
      }
    };
    async function loadDiagEnv(probe = false) {
      if (!window.myIDE?.git?.diagnoseRemote || diagnosing) return;
      const btn = q('#rm-run-diag');
      if (probe) {
        diagnosing = true;
        if (btn) { btn.disabled = true; btn.textContent = '体检中…'; }
      }
      try {
        const res = await window.myIDE.git.diagnoseRemote(operationRoot, {
          name: activeRemote?.name,
          auth: getGitAuthMap(),
          probe,
        });
        if (!valid() || !box.isConnected) return;
        if (res?.ok) {
          renderDiagEnv(res.env);
          if (probe) {
            renderDiagSteps(res);
            if (activeRemote && res.steps?.length) {
              const hs = res.steps.find(x => x.id === 'handshake');
              if (hs?.state === 'ok') connResults.set(activeRemote.name, { state: 'ok', text: '体检通过' });
              else if (hs?.code === 'AUTH') connResults.set(activeRemote.name, { state: 'err', text: '认证失败' });
              else if (res.steps.some(x => x.state === 'err')) connResults.set(activeRemote.name, { state: 'err', text: '体检发现问题' });
              renderAuthStatuses();
            }
          }
        }
      } catch (e) {
        if (probe && valid() && box.isConnected) MI.toast('连接体检失败：' + safeSyncText(e.message || e), 'err');
      } finally {
        if (probe) {
          diagnosing = false;
          if (btn && box.isConnected) { btn.disabled = false; btn.innerHTML = `${RM_IC.pulse} 重新体检`; }
        }
      }
    }
    q('#rm-run-diag').onclick = () => loadDiagEnv(true);
    renderList(r.remotes || []);
    loadDiagEnv(!!runDiagnose);
    if (authenticate && activeRemote && httpRemote(activeRemote.url)) {
      const row = [...q('#rm-list').children].find(item => item.dataset.remote === activeRemote.name);
      if (row) openAuth(activeRemote, row, true);
    }
    q('#rm-add-form').onsubmit = async e => {
      e.preventDefault(); if (!valid() || testing || q('#rm-add').disabled) return;
      const name = q('#rm-name').value.trim(), url = q('#rm-url').value.trim();
      if (!name || !url) { MI.toast('请填写远程名称和仓库地址', 'err'); return; }
      const previous = editingRemote;
      if (!previous && (r.remotes || []).some(item => item.name === name)) {
        MI.toast('已存在同名仓库，请使用「编辑地址」', 'err');
        return;
      }
      if (httpRemote(url) && splitRemote(url).hasCred) {
        MI.toast('请填写不含凭证的克隆地址，再单独配置认证', 'err');
        return;
      }
      q('#rm-add').disabled = true;
      try {
        const ar = await window.myIDE.git.addRemote(operationRoot, { name, url, ...(previous ? { previousUrl: previous.url } : {}) });
        if (!valid() || !box.isConnected) return;
        if (ar.ok) {
          q('#rm-url').value = ''; toggleAdd(false);
          const rr = await window.myIDE.git.listRemotes(operationRoot);
          if (valid() && box.isConnected) {
            if (rr.error) MI.toast('远程仓库读取失败: ' + safeSyncText(rr.error), 'err');
            else {
              r.remotes = rr.remotes || [];
              activeRemote = r.remotes.find(item => item.name === name);
              renderList(r.remotes);
              const config = [...q('#rm-list').children].find(row => row.dataset.remote === name)?.querySelector('.rm-config');
              config?.click();
            }
            refresh();
          }
        }
        else MI.toast('保存仓库失败：' + safeSyncText(ar.error), 'err');
      } catch (error) { if (valid() && box.isConnected) MI.toast('保存仓库失败：' + safeSyncText(error.message), 'err'); }
      finally { q('#rm-add').disabled = false; }
    };
    q('#rm-auth-form').onsubmit = e => {
      e.preventDefault(); if (!valid() || testing) return;
      const host = q('#rm-host').value.trim(), username = q('#rm-user').value.trim(), password = q('#rm-pass').value;
      if (!host || /[\/\s]/.test(host) || !username) { MI.toast('请填写有效主机和用户名', 'err'); return; }
      try {
        saveGitAuthMap(host, { username, password });
        drafts.set(host, { username, password }); activeHost = host;
        q('#rm-check-result').hidden = true;
        renderAuthStatuses();
        showAuthNote(host);
      }
      catch { MI.toast('本机认证保存失败，请重试', 'err'); }
    };
    q('#rm-check').onclick = async () => {
      if (!valid() || testing || !activeRemote || !httpRemote(activeRemote.url)) return;
      const target = activeRemote, host = hostOfUrl(target.url);
      if (!host || q('#rm-host').value.trim() !== host) return;
      const saved = getGitAuthMap(), credential = saved[host] || {};
      if (q('#rm-user').value.trim() !== (credential.username || '') || q('#rm-pass').value !== (credential.password || '')) {
        MI.toast('请先保存认证，再验证连接', 'err');
        return;
      }
      const result = q('#rm-check-result');
      testing = true;
      q('#rm-check').disabled = true;
      q('#rm-save-auth').disabled = true;
      result.hidden = false;
      result.textContent = '正在验证 ' + target.name + ' 的推送连接…';
      try {
        const receipt = await window.myIDE.git.checkRemote(operationRoot, { name: target.name, auth: saved });
        if (!valid() || !box.isConnected || target !== activeRemote || host !== activeHost || result.hidden) return;
        const sources = {
          myide: 'KiraKira 保存的凭证',
          url: '仓库地址中的凭证',
          system: '系统 Git 凭证',
          legacy: '旧版保存的凭证',
        };
        if (!receipt?.ok) result.textContent = safeSyncText(receipt?.error || '未能验证连接');
        else if (receipt.authSource === 'anonymous') result.textContent = '已连接推送服务。本次未使用凭证，分支写权限仍需实际推送确认。';
        else if (sources[receipt.authSource]) result.textContent = '已连接推送服务。本次携带' + sources[receipt.authSource] + '，分支写权限仍需实际推送确认。';
        else result.textContent = '已连接推送服务。凭证来源和分支写权限未确认。';
      } catch (error) {
        if (valid() && box.isConnected && target === activeRemote && host === activeHost && !result.hidden) result.textContent = safeSyncText(error.message);
      } finally {
        testing = false;
        q('#rm-save-auth').disabled = false;
        showAuthNote(activeHost);
      }
    };
  }

  // ---------- 拉取 / 推送 ----------
  let syncing = false;
  let syncNoticeTimer = null;
  const safeSyncText = value => String(value || '').replace(/(https?:\/\/)[^\s/@]+(?::[^\s/@]*)?@/gi, '$1***@');
  function guideForNotice(notice) {
    const code = notice.code || '';
    const isPush = notice.kind === 'push-error';
    const raw = String(notice.text || '') + '\n' + String(notice.detail || '');
    const resolved = code
      || (/index\.lock|Another git process/i.test(raw) ? 'INDEX_LOCK'
      : /Author identity unknown|Please tell me who you are|user\.name|user\.email/i.test(raw) ? 'MISSING_USER'
      : /已分叉|fast-forward|diverg/i.test(raw) ? 'DIVERGED'
      : /would be overwritten|local changes|本地修改挡住|本地有未提交/i.test(raw) ? 'LOCAL_CHANGES'
      : /MERGE_HEAD|unmerged|上一次合并或变基/i.test(raw) ? 'UNFINISHED'
      : /40[13]|认证|令牌|Permission denied|Authentication failed/i.test(raw) ? 'AUTH'
      : /超时|timed? out|ECONNREFUSED|ECONNRESET|TLS|SSL|代理|无法连接/i.test(raw) ? 'NETWORK'
      : '');
    const map = {
      DIVERGED: {
        badge: 'DIVERGED',
        tip: '双方都有新提交，不能直接快进：保留合并记录选「拉取并合并」，保持线性历史选「拉取并变基」。',
      },
      LOCAL_CHANGES: {
        badge: 'LOCAL_CHANGES',
        tip: '远端更新会覆盖本地未提交修改（仅暂存不能避免）：可先「搁置改动」或提交后再拉取。',
      },
      AUTH: {
        badge: 'AUTH',
        tip: '账号或访问令牌失效、或缺少该分支写入权限；若地址内嵌旧密码建议先迁出到安全凭证。',
      },
      PUSH_BEHIND: {
        badge: 'PUSH_BEHIND',
        tip: '远端有新提交：常规协作请先拉取合并后再推送；若确认要覆盖远端可改用「安全强推」。',
      },
      PUSH_REJECTED: {
        badge: 'PUSH_REJECTED',
        tip: '远端拒绝写入该分支（常见为分支保护或服务端钩子），可新建分支推送或展开原始输出查看原因。',
      },
      NETWORK: {
        badge: 'NETWORK',
        tip: '网络不可达、代理拦截或证书校验失败（内网/自建服务高频）。点「一键连接体检」自动排查代理与端口。',
      },
      PUSH_TIMEOUT: {
        badge: 'TIMEOUT',
        tip: '推送等待超时，可先「一键连接体检」确认网络与代理状态，再重试普通推送。',
      },
      INDEX_LOCK: {
        badge: 'INDEX_LOCK',
        tip: '仓库存在残留锁文件 .git/index.lock（常由异常中断留下），确认无其他 Git 进程后可一键清理。',
      },
      UNFINISHED: {
        badge: 'UNFINISHED',
        tip: '上一次合并/变基尚未收尾，请先处理提交面板中的冲突文件，或直接终止当前操作。',
      },
      MISSING_USER: {
        badge: 'USER_CONFIG',
        tip: 'Git 尚未配置提交者姓名和邮箱（user.name / user.email），配置后即可正常提交。',
      },
      REMOTE_MISSING: {
        badge: 'NO_REMOTE',
        tip: '当前仓库尚未绑定远程仓库地址，点「远程设置」添加后即可拉取和推送。',
      },
      PULL_TARGET_CHANGED: {
        badge: 'UPSTREAM',
        tip: '当前分支的上游拉取目标与推送目标不一致，请在远程设置中核对仓库与分支映射。',
      },
    };
    return { code: resolved, isPush, ...(map[resolved] || {}) };
  }
  function showSyncNotice(notice) {
    if (syncNoticeTimer) { clearTimeout(syncNoticeTimer); syncNoticeTimer = null; }
    const box = document.getElementById('cd-sync-status');
    for (const id of ['cd-pull','cd-push','cd-pull-options']) {
      const b=document.getElementById(id);if(b)b.disabled=syncing;
    }
    document.getElementById('cd-pull')?.setAttribute('aria-busy',String(syncing));
    if (!box) return;
    box.replaceChildren();box.hidden=!notice;
    if (!notice) return;
    box.dataset.kind=notice.kind;
    const isErr = notice.kind === 'error' || notice.kind === 'push-error';
    const guide = isErr ? guideForNotice(notice) : null;
    const head = document.createElement('div');
    head.className = 'git-sync-head';
    const summary=document.createElement('div');
    summary.className = 'git-sync-summary';
    summary.textContent=notice.text;
    head.appendChild(summary);
    if (guide?.badge) {
      const badge = document.createElement('span');
      badge.className = 'git-sync-code';
      badge.textContent = guide.badge;
      head.appendChild(badge);
    }
    box.appendChild(head);
    if(notice.target || notice.proxy){
      const meta=document.createElement('div');
      meta.className='git-sync-target';
      const parts = [];
      if (notice.target) parts.push('目标：'+safeSyncText(notice.target));
      if (notice.proxy) parts.push('生效代理：'+safeSyncText(notice.proxy));
      meta.textContent=parts.join(' · ');
      box.appendChild(meta);
    }
    if (guide?.tip) {
      const tip = document.createElement('div');
      tip.className = 'git-sync-guide';
      tip.textContent = '建议：' + guide.tip;
      box.appendChild(tip);
    }
    if (isErr) {
      const operationRoot = root, epoch = rootGeneration;
      const actions=document.createElement('div');actions.className='git-sync-actions';
      const configure = ['配置认证', () => openRemoteDialog({ remote: notice.remote, target: notice.target, authenticate: true }), true];
      const settings = ['远程设置', () => openRemoteDialog({ remote: notice.remote, target: notice.target }), false];
      const diagnose = ['一键连接体检', () => openRemoteDialog({ remote: notice.remote, target: notice.target, runDiagnose: true }), true];
      const retryPull = ['重试拉取', () => doPull(notice.strategy), false];
      const retryPush = ['重试推送', () => openPushPreview(notice.remote), false];
      const retryCur = notice.kind === 'push-error' ? retryPush : retryPull;
      const code = guide?.code || notice.code || '';
      let choices;
      if (code === 'PULL_TARGET_CHANGED') {
        choices = [[settings[0], settings[1], true]];
      } else if (code === 'REMOTE_MISSING') {
        choices = [[settings[0], settings[1], true]];
      } else if (code === 'INDEX_LOCK') {
        choices = [
          ['一键清理锁文件', async () => {
            const cr = await window.myIDE.git.clearIndexLock?.(operationRoot);
            if (root !== operationRoot || rootGeneration !== epoch) return;
            if (cr?.ok) { MI.toast('已清理残留的 .git/index.lock，请重试操作', 'ok'); showSyncNotice(null); }
            else MI.toast(safeSyncText(cr?.error || '清理失败'), 'err');
          }, true],
          retryCur,
        ];
      } else if (code === 'MISSING_USER') {
        choices = [
          ['配置姓名邮箱', () => { if (window.Settings?.open) window.Settings.open('git'); else openAuthorDialog(); }, true],
        ];
      } else if (code === 'DIVERGED') {
        choices = [
          ['拉取并合并', () => doPull('merge', notice.target), true],
          ['拉取并变基', () => doPull('rebase', notice.target), false],
          retryPull,
        ];
      } else if (code === 'LOCAL_CHANGES') {
        choices = [
          ['搁置改动', () => openShelveDialog(), true],
          ['去提交', () => { window.App?.showTool?.('git'); focusMessage(); }, false],
          retryPull,
        ];
      } else if (code === 'UNFINISHED') {
        choices = [
          ['定位冲突', () => { window.App?.showTool?.('git'); document.getElementById('cd-op-bar')?.scrollIntoView?.({ block: 'nearest' }); }, true],
          ['终止当前操作', () => doAbort(), false],
          retryPull,
        ];
      } else if (code === 'AUTH') {
        choices = [configure, ['连接体检', diagnose[1], false], retryCur];
      } else if (code === 'NETWORK' || code === 'PUSH_TIMEOUT') {
        choices = [diagnose, retryCur];
      } else if (notice.kind === 'error') {
        choices = [settings, retryPull];
      } else if (code === 'PUSH_BEHIND') {
        choices = [
          ['先拉取', () => doPull('ff', notice.target), true],
          ['拉取并合并', () => doPull('merge', notice.target), false],
          ['安全强推', async () => {
            const yes = await Modal.confirm('安全强推（--force-with-lease）', '以当前本地记录的远程提交为租约强推，若远端又被他人更新将被自动拒绝。确认继续？');
            if (yes && root === operationRoot && rootGeneration === epoch) doPush(true, { remote: notice.remote, lease: true });
          }, false],
          retryPush,
        ];
      } else if (code === 'PUSH_REJECTED') {
        choices = [
          ['切换/新建分支', () => openBranchDialog(), true],
          settings,
          retryPush,
        ];
      } else {
        choices = [settings, retryPush];
      }
      for (const [label, act, isPrimary] of choices) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'tb-btn' + (isPrimary ? ' primary' : '');
        button.textContent = label;
        button.onclick = () => {
          if (root === operationRoot && rootGeneration === epoch && box.contains(button)) return act();
        };
        actions.append(button);
      }
      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'tb-btn git-sync-copy';
      copyBtn.textContent = '复制诊断';
      copyBtn.title = '复制脱敏后的报错与环境信息';
      copyBtn.onclick = () => {
        const report = [
          '操作: ' + (notice.kind === 'push-error' ? 'Git 推送' : 'Git 拉取/操作'),
          code ? '错误码: ' + code : '',
          notice.target ? '目标: ' + safeSyncText(notice.target) : '',
          notice.proxy ? '生效代理: ' + safeSyncText(notice.proxy) : '',
          '说明: ' + safeSyncText(notice.text),
          notice.detail ? '原始输出:\n' + safeSyncText(notice.detail) : '',
        ].filter(Boolean).join('\n');
        MI.copyText?.(report);
        MI.toast('已复制 Git 诊断信息', 'ok');
      };
      actions.append(copyBtn);
      box.append(actions);
    }
    if(notice.detail){const details=document.createElement('details'),label=document.createElement('summary'),pre=document.createElement('pre');label.textContent='查看详细信息';pre.textContent=safeSyncText(notice.detail);details.append(label,pre);box.append(details);}
    if (notice.kind !== 'busy') {
      const close = document.createElement('button');
      close.type = 'button';
      close.className = 'git-sync-close';
      close.setAttribute('aria-label', '关闭提示');
      close.title = '关闭提示';
      close.innerHTML = IC.close;
      close.onclick = () => showSyncNotice(null);
      box.append(close);
    }
    if (notice.kind === 'ok') {
      syncNoticeTimer = setTimeout(() => { syncNoticeTimer = null; showSyncNotice(null); }, 3200);
    }
  }
  // 拉取策略（M4 收尾）：默认快进保持一键直达；分叉时的两种策略收进下拉，
  // 不给"悄悄合并改历史"的默认行为 —— 用户点了什么就该发生什么。
  const PULL_STRATEGIES = [
    { key: 'ff', label: '拉取（快进，默认）', title: '只在可以快进时更新本地分支；已分叉会提示' },
    { key: 'ff-only', label: '仅快进（分叉时报错）', title: 'git merge --ff-only FETCH_HEAD：任何分叉都拒绝' },
    { key: 'merge', label: '拉取并合并（分叉时建合并提交）', title: 'fetch + merge：保留两条历史，出冲突进解决流程' },
    { key: 'rebase', label: '拉取并变基（把本地提交重放上去）', title: 'fetch + rebase：历史线性，出冲突进解决流程' },
  ];
  async function doPull(strategy, expectedTarget) {
    if (!root || syncing) return;
    if (window.Viewer?.openTabs?.some(t=>t.dirty)) {
      showSyncNotice({kind:'error',text:'有文件尚未保存，请先保存后再拉取，避免远程更新与编辑中的内容冲突。',strategy:strategy||'ff'});return;
    }
    const operationRoot=root,generation=rootGeneration;
    syncing = true;
    showSyncNotice({kind:'busy',text:'正在拉取最新代码…'});
    let r;
    try { r=await window.myIDE.git.pull(operationRoot, { auth: getGitAuthMap(), strategy:strategy||'ff', ...(expectedTarget ? { expectedTarget } : {}) }); }
    catch(e) {r={ok:false,error:'拉取未完成，请重试。',detail:String(e.message||e)};}
    finally {syncing=false;}
    if(root!==operationRoot||rootGeneration!==generation){showSyncNotice(null);return;}
    r=r||{ok:false,error:'Git未返回拉取结果，请重试。'};
    if (!r.ok) { showSyncNotice({kind:'error',code:r.code,text:safeSyncText(r.error),detail:r.detail,target:r.target,remote:r.remote,proxy:r.proxy,strategy:strategy||'ff'}); await refresh(); return; }
    await refresh();
    if(root!==operationRoot||rootGeneration!==generation)return;
    showSyncNotice({kind:r.conflict?'error':'ok',text:r.conflict?'更新遇到冲突，请在下方「解决冲突」中处理。':r.upToDate?'已经是最新代码，无需更新。':'最新代码已拉取。',target:r.target,strategy:strategy||'ff'});
    if (window.GitLog && GitLog.isOpen()) GitLog.refresh();
  }
  function openPullMenu(anchor) {
    openFloatMenu(anchor, PULL_STRATEGIES.map((s) => ({ label: s.label, title: s.title, run: () => doPull(s.key) })));
  }
  async function doPush(silent, opts) {
    if (!root) return false;
    if (syncing) {
      if (opts && opts.afterCommit) MI.toast('已提交，但当前已有同步任务在进行中，请稍后手动推送', 'err');
      return false;
    }
    if (!silent) {
      // Push 预览（PyCharm 式）：推送前列出待推送提交，确认后才真正推送
      return openPushPreview();
    }
    const operationRoot=root,generation=rootGeneration,afterCommit=!!(opts&&opts.afterCommit);
    syncing = true;showSyncNotice({kind:'busy',text:afterCommit?'已提交，正在推送…':'正在推送已提交内容…'});
    let r;
    try {
    if (opts && opts.lease) {
      // M4 收尾：安全强推 —— --force-with-lease 以「本地记录的远程跟踪引用」为租约，
      // 上次 fetch 之后远程又被别人推过 → 推送被拒绝。裸 --force 会悄悄覆盖别人的提交。
      r = await window.myIDE.git.pushForceWithLease(operationRoot, (opts && opts.remote) || 'origin', state?.branch);
      if (r && r.ok) r = { ok: true, remote: (opts && opts.remote) || 'origin', lease: true };
    } else {
      r = await window.myIDE.git.push(operationRoot, {
        auth: getGitAuthMap(),
        remote: opts && opts.remote,
        force: !!(opts && opts.force),
      });
    }
    } catch(e) {r={ok:false,error:String(e.message||e)};}
    finally {syncing=false;}
    if(root!==operationRoot||rootGeneration!==generation){showSyncNotice(null);return false;}
    r=r||{ok:false,error:'Git未返回推送结果'};
    const remote = r.remote || opts?.remote;
    const branch = r.branch || state?.branch;
    const target = remote && branch ? remote + '/' + branch : null;
    const detail = r.detail && r.detail !== r.error ? r.detail : (r.code === 'AUTH' ? r.error : null);
    const error = r.code === 'AUTH'
      ? '远程拒绝推送。请核对认证或分支写入权限。'
      : safeSyncText(r.error);
    showSyncNotice({
      kind: r.ok ? 'ok' : 'push-error',
      code: r.code, remote, target, detail, proxy: r.proxy,
      text: r.ok ? (afterCommit ? '已提交并推送。' : '已推送提交。') : ((afterCommit ? '已提交，但推送失败：' : '推送失败：') + error),
    });
    if (r.ok) {
      refresh().catch(() => {});
      if (window.GitLog && GitLog.isOpen()) GitLog.refresh();
      return true;
    }
    return false;
  }

  // ---------- Push 预览弹窗（待推送提交清单 → 确认推送） ----------
  async function openPushPreview(remote) {
    if (!root) { MI.toast('请先打开一个文件夹', 'err'); return false; }
    if (syncing) return false;
    const operationRoot=root,generation=rootGeneration;
    const p = await gitSafe('listPushCommits',operationRoot,remote);
    if(root!==operationRoot||rootGeneration!==generation)return false;
    if (!p.ok || p.configured === false) {
      const error = safeSyncText(p.configured === false ? '未配置远程仓库地址' : p.error || '当前无可推送的提交');
      if (p.code === 'REMOTE_MISSING' || /未配置远程/.test(error)) showSyncNotice({kind:'push-error',code:'REMOTE_MISSING',text:error});
      else MI.toast(error, 'err');
      return false;
    }
    const box = document.createElement('div');
    box.id = 'pp-box';
    Modal.show(box);
    box.innerHTML = `
      <div class="m-head">推送预览
        ${closeBtn('pp-x')}
      </div>
      <div class="m-body">
        <div style="font-size:12.5px;color:var(--text-dim);margin-bottom:8px">
          将推送 <b style="color:var(--text-bright)">${p.count}</b> 个提交到 <b style="color:var(--text-bright)">${esc(p.remote || 'origin')}/${esc(p.branch)}</b>${p.first ? '（首次推送该分支）' : ''}
        </div>
        <div id="pp-list" style="max-height:320px;overflow:auto;border:1px solid var(--border-mid);border-radius:4px;padding:4px 0"></div>
      </div>
      <div class="m-foot">
        <button class="tb-btn" id="pp-cancel">取消</button>
        <button class="tb-btn primary" id="pp-ok">${IC.up} 推送（${p.count} 个提交）</button>
      </div>`;
    const list = box.querySelector('#pp-list');
    for (const c of p.commits) {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;gap:8px;align-items:center;padding:3px 10px;font-size:12px';
      row.innerHTML = `<span style="color:var(--accent,#61afef);font-family:monospace">${c.short}</span>
        <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(c.message)}</span>
        <span style="color:var(--text-dim);white-space:nowrap">${esc(c.author)} · ${fmtDate(c.timestamp)}</span>`;
      list.appendChild(row);
    }
    box.querySelector('#pp-x').onclick = () => Modal.hide();
    box.querySelector('#pp-cancel').onclick = () => Modal.hide();
    box.querySelector('#pp-ok').onclick = async () => {
      Modal.hide();
      if(root!==operationRoot||rootGeneration!==generation){MI.toast('项目已切换，请重新查看待推送提交。','err');return;}
      const ok = await doPush(true,{remote:p.remote});
      if(ok && window.GitLog && GitLog.isOpen())GitLog.refresh();
    };
    return true;
  }

  // 日常刷新只读本地引用。拉取/推送才联网，避免后台认证超时拖慢日常编辑。
  let aheadJob=null,aheadSeq=0;
  async function updateAheadBehind(forceFetch) {
    if (!root) return;
    const operationRoot=root,generation=rootGeneration,seq=++aheadSeq;
    let job=aheadJob;
    if(!job||job.root!==root||job.generation!==generation||forceFetch===true){
      job={root,generation,promise:window.myIDE.git.aheadBehind(root,forceFetch===true?{fetch:true,auth:getGitAuthMap()}:{localOnly:true}).catch(()=>null)};
      aheadJob=job;job.promise.finally(()=>{if(aheadJob===job)aheadJob=null;});
    }
    const r=await job.promise;
    if(!r||!r.branch||operationRoot!==root||generation!==rootGeneration||seq!==aheadSeq)return;
    const el = document.getElementById('cd-dirty');
    if (!el) return;
    const ab = [];
    if (r.ahead) ab.push('待推送 ' + r.ahead);
    if (r.behind) ab.push('待拉取 ' + r.behind);
    const changedN = state && state.changed ? state.changed.length : 0;
    el.textContent = [ab.join(' '), changedN ? changedN + ' 处' : ''].filter(Boolean).join(' · ');
    el.dataset.ahead = r.ahead == null ? '' : String(r.ahead);
    el.dataset.behind = r.behind == null ? '' : String(r.behind);
    // 远程信息提示（准确显示当前操作的远程仓库与数据来源）
    if (r.remote) {
      const mark = r.fetched ? '已检查远程提交（尚未更新本地文件）' : '基于本地引用；拉取或推送时更新远程信息';
      el.title = (r.remoteUrl || r.remote) + '\n' + mark;
    } else {
      el.title = '未配置远程仓库';
    }
    el.dataset.remote = r.remote || '';
  }

  function openCommit() {
    if (!root) { MI.toast('请先打开一个文件夹', 'err'); return; }
    if (!state || !state.isRepo) {
      Modal.confirm('初始化仓库', '当前目录不是 Git 仓库，要初始化吗？').then(async (yes) => {
        if (!yes) return;
        const r = await window.myIDE.git.init(root);
        if (r.ok) refresh();
        else MI.toast('失败: ' + r.error, 'err');
      });
      return;
    }
    App.showTool('git');
    if (state.error) MI.toast('读取 Git 状态失败：' + state.error, 'err');
    render();
  }

  // 兼容旧调用：收起面板（再点工具条按钮同效）
  function closeDialog() {
    if (App.isSidePanelVisible?.('git') || App.getTool() === 'git') App.switchTool('git');
  }

  // ---------- 渲染（面板内容） ----------
  let renderedSignature=null;
  function isPanelHidden() {
    if (window.App && typeof window.App.isSidePanelVisible === 'function') {
      return !window.App.isSidePanelVisible('git');
    }
    if (window.App && typeof window.App.getTool === 'function') {
      return window.App.getTool() !== 'git';
    }
    const p = document.getElementById('panel-git');
    return !!p && p.classList.contains('hidden');
  }
  function syncVisible(visible) {
    if (visible && panelDirty) {
      panelDirty = false;
      render(true);
    }
  }
  function render(forceVisible = false) {
    if (!filesEl) return;
    const panelEl = document.getElementById('panel-git');
    if (panelEl) panelEl.classList.toggle('git-not-repo', !state || !state.isRepo);
    // ⚡ 面板隐藏时跳过构建数万个文件行 DOM，仅标脏位，切回 Git 面板时再一次性渲染
    if (!forceVisible && isPanelHidden()) {
      panelDirty = true;
      syncCleanClass();
      return;
    }
    panelDirty = false;
    // 快照ID每次扫描都变，但相同列表无需重建；保留行、展开状态、滚动与焦点。
    const signature=JSON.stringify([root,rootGeneration,state?.isRepo,state?.root,state?.branch,state?.completeness,state?.error,state?.changed,op,conflictFiles,cls,groupByDir,showIgnored,secCollapsed,dirCollapsed,dirAllCollapsed]);
    if(signature===renderedSignature&&filesEl.childElementCount){updateCheckUI();return;}
    renderedSignature=signature;
    const toolbarHost=document.getElementById('cd-toolbar-host');
    if(toolbarHost&&!toolbarHost.querySelector('.git-cp-bar'))toolbarHost.replaceChildren(buildToolbar());
    refreshBusy(!!refreshActive);
    const oldList=document.getElementById('commit-list'),scroll=oldList?.scrollTop||0,selected=oldList?.querySelector('.git-file.sel')?.dataset.file;
    const oldBodyScrolls=new Map();
    if(oldList)for(const w of oldList.querySelectorAll('.git-sec-wrap')){const k=w.dataset.secKey,b=w.querySelector('.git-sec-body');if(k&&b&&b.scrollTop)oldBodyScrolls.set(k,b.scrollTop);}
    // 旧目录复选框不能继续留在登记表，否则刷新次数越多，三态计算越慢且保留整棵旧DOM。
    checkNodes=[];
    filesEl.innerHTML = '';
    if (!state || !state.isRepo) {
      const d = document.createElement('div');
      d.className = 'git-empty git-empty-norepo';
      d.innerHTML = '<svg class="ic git-empty-ic" viewBox="0 0 16 16" aria-hidden="true"><circle cx="4.2" cy="12" r="1.7"/><circle cx="4.2" cy="4" r="1.7"/><circle cx="11.8" cy="7" r="1.7"/><path d="M4.2 5.7v4.6M5.9 12h2.5a3.4 3.4 0 0 0 3.4-3.4v-.1"/></svg>'
        + '<div class="git-empty-title">当前目录不是 Git 仓库</div>'
        + '<button class="tb-btn gbtn" id="git-init-btn">初始化仓库</button>';
      filesEl.appendChild(d);
      const b = document.getElementById('git-init-btn');
      if (b) b.onclick = async () => {
        const r = await window.myIDE.git.init(root);
        if (r.ok) refresh();
        else MI.toast('初始化失败: ' + r.error, 'err');
      };
      return;
    }
    // 标题栏分支信息（修改数/ahead-behind 由 updateAheadBehind 统一渲染）
    const br = document.getElementById('cd-branch');
    if (br) {
      // 分支名前缀用 SVG（不再用 '⎇' 字符，见 IC.branch 说明）；名字部分单独一个 span 负责省略号
      br.innerHTML = IC.branch + '<span class="cd-br-nm"></span>';
      const nm = br.querySelector('.cd-br-nm');
      if (nm) nm.textContent = state.branch;
      br.title = '当前分支 ' + state.branch + ' —— 点击切换分支 / 检出标签';
    }

    if(!statusComplete()){const warning=document.createElement('div');warning.className='git-empty git-status-warning';warning.setAttribute('role','status');warning.style.cssText='text-align:left;color:var(--warn,#c98c3f)';warning.textContent='Git状态未完成，请刷新重试。'+(state.tracked?'上次结果已保留。':'');filesEl.appendChild(warning);}

    // M4：「操作进行中」条（有 merge/rebase/cherry-pick/revert 未完成时才出现）——放在最上面，
    // 它是当前最该处理的事，比工具行更优先
    const opBar = buildOpBar();
    if (opBar) filesEl.appendChild(opBar);

    // 工具行（PyCharm 提交窗口 Changes 工具栏）：纯图标按钮 + 文字进 tooltip

    updateAuthorBtn();   // 工具行刚重建 → 作者按钮的"已覆盖"态要重新贴一次

    const list = document.createElement('div');
    list.id = 'commit-list';
    bindFileListEvents(list);
    filesEl.appendChild(list);
    if (!state.changed.length && statusComplete()) {
      const d = document.createElement('div');
      d.className = 'git-empty git-empty-clean';
      const sub = state.branch === '(无提交)'
        ? ''
        : '<div class="git-empty-sub">工作区干净，与当前分支保持同步</div>';
      const title = state.branch === '(无提交)'
        ? '还没有任何提交 —— 勾选文件、写下提交信息，提交第一个吧'
        : '没有未提交的更改';
      d.innerHTML = IC.clean + '<div class="git-empty-title"></div>' + sub;
      d.querySelector('.git-empty-title').textContent = title;
      list.appendChild(d);
    } else {
      for (const sec of fileSections()) list.appendChild(renderSection(sec));
    }
    // 显示选项关掉「忽略的文件」时**不挂这个节点**（真隐藏，不是折叠）——用户 2026-09-27 明确要求
    if (showIgnored) list.appendChild(renderIgnoredSection());
    syncSectionSplitLayout(list);
    updateCheckUI();
    syncCleanClass();
    list.scrollTop=scroll;
    for(const w of list.querySelectorAll('.git-sec-wrap')){const prev=oldBodyScrolls.get(w.dataset.secKey);const b=w.querySelector('.git-sec-body');if(prev&&b)b.scrollTop=prev;}
    if(selected)for(const row of list.querySelectorAll('.git-file'))if(row.dataset.file===selected)row.classList.add('sel');
    gitSelIdx = -1; // 结构改变后重新建立键盘位置
    // ⚠ 必须在**这里**量（列表已挂到 DOM，Range 才量得到文字宽度）：
    //   平铺名字列宽 = 这一列表里最长名字的宽度（不留"一大片空白"）。放在 buildFlatList 里量会拿到 0。
    applyFlatNameCol(filesEl);
  }

  // ---------- 「忽略的文件」节点（PyCharm）：默认收起，展开时才遍历工作区 ----------
  function renderIgnoredSection() {
    const wrap = document.createElement('div');
    const collapsed = secCollapsed.ignored !== false; // 默认收起
    wrap.className = 'git-sec-wrap is-ignored' + (collapsed ? ' is-collapsed' : '');
    wrap.dataset.secKey = 'ignored';
    const head = document.createElement('div');
    head.className = 'git-sec-title';
    const caret = document.createElement('span');
    caret.className = 'caret';
    caret.innerHTML = caretHtml(collapsed);
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    if (collapsed && !ignoredFiles) cb.disabled = true;
    const label = document.createElement('span');
    label.className = 'sec-name';
    label.textContent = '忽略的文件';
    const hint = document.createElement('span');
    hint.className = 'sec-hint';
    head.appendChild(caret);
    head.appendChild(cb);
    head.appendChild(label);
    head.appendChild(hint);
    head.title = '被 .gitignore 忽略、且未跟踪的文件（点击展开并勾选可强制加入提交；右键「不再忽略」）';

    const body = document.createElement('div');
    body.className = 'git-sec-body';
    wrap.appendChild(head);
    wrap.appendChild(body);

    const syncHint = () => {
      if (!ignoredFiles) { hint.textContent = ''; return; }
      const n = ignoredFiles.length;
      hint.textContent = (ignoredTruncated ? n + '+ 个' : n + ' 个文件');
    };
    const draw = () => {
      body.innerHTML = '';
      checkNodes = checkNodes.filter((n) => n.input !== cb);
      syncHint();
      const items = (ignoredFiles || []).map((f) => ({
        file: f.file,
        status: f.dir ? 'ignoredDir' : 'ignored',
        label: f.dir ? '已被 .gitignore 忽略的目录' : '已被 .gitignore 忽略（未跟踪）',
      }));
      if (!items.length) {
        const d = document.createElement('div');
        d.className = 'git-empty';
        d.textContent = ignoredFiles ? '没有被忽略的文件' : '点标题展开即加载';
        body.appendChild(d);
      } else if (groupByDir) {
        body.appendChild(renderDirTree(buildDirTree(items), 1, 'ignored'));
      } else {
        body.appendChild(buildFlatList(items));
      }
      const files = items.map((c) => c.file);
      registerCheckNode(cb, files);
      cb.disabled = !files.length;
      cb.onchange = () => setCheckedFiles(files, cb.checked);
    };
    const fill = async () => {
      // 已加载过 → 重渲染后要把行画回来（早返回会让 body 空着，看起来像「没数据」）
      if (ignoredFiles) { draw(); return; }
      if (ignoredLoading) return;
      ignoredLoading = true;
      hint.textContent = '加载中…';
      const r = await gitSafe('listIgnored', root);
      ignoredLoading = false;
      ignoredFiles = (r && r.files) || [];
      ignoredTruncated = !!(r && r.truncated);
      ignoredAll = new Set(ignoredFiles.map((f) => f.file));
      draw();
      updateCheckUI();
    };
    const toggle = () => {
      const now = body.style.display === 'none';
      body.style.display = now ? '' : 'none';
      wrap.classList.toggle('is-collapsed', !now);
      caret.innerHTML = caretHtml(!now);
      secCollapsed.ignored = !now;
      saveSecCollapse(secCollapsed);
      syncSectionSplitLayout(wrap.parentElement);
      if (now) fill();
    };
    head.onclick = (e) => { if (e.target === cb) return; toggle(); };
    cb.onclick = (e) => e.stopPropagation();
    if (collapsed) body.style.display = 'none';
    else fill();
    syncHint();
    return wrap;
  }

  // 新 API 兜底：旧 preload 没有这些方法时会同步抛 TypeError，不能让它打到事件处理器外面
  async function gitSafe(fn, ...args) {
    try { return await window.myIDE.git[fn](...args); } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
  }

  // .gitignore 改动后让「忽略的文件」失效，下次展开重新遍历
  function invalidateIgnored() {
    ignoredFiles = null;
    ignoredTruncated = false;
    ignoredAll = new Set();
    ignoredLoading = false;
  }

  // ---------- 忽略设置弹窗（.gitignore / info/exclude / 全局忽略 + 动态预设 + 大文件筛查 + 已跟踪处理）----------
  function igCompileRegex(pattern) {
    let p = pattern;
    const dirOnly = p.endsWith('/');
    if (dirOnly) p = p.slice(0, -1);
    const anchored = p.includes('/');
    p = p.replace(/^\/+/, '');
    let re = '';
    for (let i = 0; i < p.length; i++) {
      const c = p[i];
      if (c === '*') {
        if (p[i + 1] === '*') {
          if (p[i + 2] === '/') { re += '(?:.*/)?'; i += 2; }
          else { re += '.*'; i += 1; }
        } else re += '[^/]*';
      } else if (c === '?') re += '[^/]';
      else if ('\\^$.|+()[]{}'.includes(c)) re += '\\' + c;
      else re += c;
    }
    return { regex: new RegExp(anchored ? '^' + re + '$' : '(?:^|/)' + re + '$'), dirOnly };
  }

  function igEvaluate(relPath, fileMap) {
    const clean = String(relPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (!clean) return null;
    const isDirTarget = clean.endsWith('/');
    const segs = clean.replace(/\/+$/, '').split('/').filter(Boolean);
    const sources = [
      ['global', '全局', fileMap.global],
      ['gitignore', '.gitignore', fileMap.gitignore],
      ['exclude', 'info/exclude', fileMap.exclude],
    ];
    const rules = [];
    for (const [scope, label, txt] of sources) {
      const lines = String(txt || '').split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        let line = lines[i].replace(/\s+$/, '');
        if (!line || line.startsWith('#')) continue;
        const raw = line;
        let negate = false;
        if (line.startsWith('!')) { negate = true; line = line.slice(1); }
        if (!line) continue;
        try {
          const { regex, dirOnly } = igCompileRegex(line);
          rules.push({ regex, dirOnly, negate, scope, file: label, line: i + 1, pattern: raw });
        } catch {}
      }
    }
    let hit = null;
    for (let i = 0; i < segs.length; i++) {
      const sub = segs.slice(0, i + 1).join('/');
      const isDir = i < segs.length - 1 || isDirTarget;
      for (const r of rules) {
        if (r.dirOnly && !isDir) continue;
        if (r.regex.test(sub)) hit = { ignored: !r.negate, scope: r.scope, file: r.file, line: r.line, pattern: r.pattern };
      }
      if (i < segs.length - 1 && hit && hit.ignored) return hit;
    }
    return hit;
  }

  async function openIgnoreDialog(initialTab = 'rules') {
    if (!root) { MI.toast('请先打开一个文件夹', 'err'); return; }
    const operationRoot = root, epoch = rootGeneration;
    const valid = () => root === operationRoot && rootGeneration === epoch;
    await loadPreCfg();
    const initialMB = preCfg.largeFileMB || 50;
    let ov;
    try { ov = await gitSafe('ignoreOverview', operationRoot, { largeMB: initialMB }); }
    catch (e) { if (valid()) MI.toast('读取忽略设置失败: ' + String((e && e.message) || e), 'err'); return; }
    if (!valid()) return;
    if (!ov || !ov.ok) { MI.toast((ov && ov.error) || '当前目录不是 Git 仓库', 'err'); return; }

    const box = document.createElement('div');
    box.id = 'ig-box';
    box.className = 'git-ignore-dialog';
    box.innerHTML = `
      <header class="ig-head">
        <div class="ig-head-left">
          <span class="ig-title">忽略设置</span>
          <span class="ig-repo" id="ig-repo"></span>
        </div>
        ${closeBtn('ig-x')}
      </header>
      <div class="ig-shell">
        <nav class="ig-nav" id="ig-nav" aria-label="忽略设置分类">
          <button type="button" class="ig-nav-item active" data-tab="rules">
            <svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4h10M3 8h7M3 12h9"/></svg>
            <span>忽略规则</span><span class="ig-nav-cnt" id="ig-cnt-rules">0</span>
          </button>
          <button type="button" class="ig-nav-item" data-tab="large">
            <svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2.5h5.5L12.5 5.5v8H4z"/><path d="M9.5 2.5v3h3"/></svg>
            <span>大文件筛查</span><span class="ig-nav-cnt warn" id="ig-cnt-large" hidden>0</span>
          </button>
          <button type="button" class="ig-nav-item" data-tab="tracked">
            ${IC.ignore}
            <span>已跟踪文件</span><span class="ig-nav-cnt warn" id="ig-cnt-tracked" hidden>0</span>
          </button>
          <button type="button" class="ig-nav-item" data-tab="preview">
            ${IC.eye}
            <span>已忽略项</span><span class="ig-nav-cnt" id="ig-cnt-preview">0</span>
          </button>
        </nav>

        <div class="ig-pane" data-pane="rules">
          <div class="ig-pane-top">
            <div class="ig-pill-tabs" id="ig-scope-tabs" role="tablist">
              <button type="button" class="active" data-scope="gitignore" title="写入仓库 .gitignore，随提交共享">项目共享</button>
              <button type="button" data-scope="exclude" title="写入 .git/info/exclude，仅本机此仓库生效">仅本机</button>
              <button type="button" data-scope="global" title="写入 core.excludesFile，对本机所有仓库生效">全局忽略</button>
            </div>
            <button type="button" class="ig-btn ghost sm" id="ig-raw-btn" title="在结构化列表与原文编辑之间切换">
              <svg class="ic" viewBox="0 0 16 16" aria-hidden="true" style="width:12px;height:12px"><path d="M5.5 4.5L2 8l3.5 3.5M10.5 4.5L14 8l-3.5 3.5M9 3l-2 10"/></svg>
              <span>原文</span>
            </button>
          </div>
          <div class="ig-toolbar" id="ig-list-toolbar">
            <div class="ig-input-wrap">
              <svg class="ic" viewBox="0 0 16 16" aria-hidden="true" style="width:13px;height:13px;color:var(--text-dim)"><path d="M8 3.5v9M3.5 8h9"/></svg>
              <input id="ig-inp-rule" type="text" placeholder="添加规则（如 dist/、*.log、!build/icon.png），回车确认" spellcheck="false" />
              <button type="button" class="ig-btn ghost sm" id="ig-btn-add" hidden>添加</button>
            </div>
            <button type="button" class="ig-btn" id="ig-btn-tpl" aria-expanded="false" style="height:30px;padding:0 9px">
              <svg class="ic" viewBox="0 0 16 16" aria-hidden="true" style="width:13px;height:13px"><path d="M8 2l1.1 3.1L12.2 6.2 9.1 7.3 8 10.4 6.9 7.3 3.8 6.2l3.1-1.1z"/></svg>
              <span>智能预设</span>
              <span class="ig-dot-count" id="ig-tpl-count" hidden>0</span>
            </button>
            <div class="ig-pop" id="ig-tpl-pop" hidden></div>
          </div>
          <div class="ig-card scroll" id="ig-rule-list"></div>
          <textarea class="ig-raw" id="ig-raw-editor" hidden spellcheck="false"></textarea>
          <div class="ig-probe" id="ig-probe-box" hidden>
            <svg class="ic" viewBox="0 0 16 16" aria-hidden="true" style="width:13px;height:13px;color:var(--text-dim)"><circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5L14 14"/></svg>
            <input id="ig-inp-probe" type="text" placeholder="输入仓库内相对路径检测命中的忽略规则" spellcheck="false" />
            <div class="ig-probe-res" id="ig-probe-res"></div>
          </div>
        </div>

        <div class="ig-pane" data-pane="large" hidden>
          <div class="ig-pane-top">
            <div class="ig-pill-tabs" id="ig-size-tabs">
              <button type="button" data-mb="10">&gt; 10 MB</button>
              <button type="button" data-mb="50">&gt; 50 MB</button>
              <button type="button" data-mb="100">&gt; 100 MB</button>
            </div>
            <div class="ig-size-ctrl">
              <span>自定义</span>
              <input type="number" min="1" max="2048" id="ig-inp-mb" class="ig-size-input" aria-label="自定义阈值（MB）" />
              <span>MB</span>
              <button type="button" class="ig-btn sm" id="ig-btn-ignore-all-large">全部忽略</button>
            </div>
          </div>
          <div class="ig-card scroll" id="ig-large-list"></div>
          <div class="ig-card">
            <div class="ig-switch-row">
              <div class="ig-switch-copy">
                <span class="ig-switch-title">提交前拦截超大文件</span>
                <span class="ig-switch-desc" id="ig-guard-desc"></span>
              </div>
              <label class="ig-switch">
                <input type="checkbox" id="ig-chk-guard" />
                <span class="ig-switch-track"></span>
              </label>
            </div>
          </div>
        </div>

        <div class="ig-pane" data-pane="tracked" hidden>
          <div class="ig-stack">
            <div class="ig-sec-head">
              <span>已命中忽略规则但仍被跟踪</span>
              <button type="button" class="ig-link-btn" id="ig-btn-untrack-all" hidden>全部移出跟踪</button>
            </div>
            <div class="ig-card" id="ig-conflict-list"></div>
            <div class="ig-sec-head" style="margin-top:4px">
              <span>本机暂忽改动（skip-worktree）</span>
              <span>仅本机生效，适合临时改动的共享配置</span>
            </div>
            <div class="ig-toolbar">
              <div class="ig-input-wrap" style="height:28px">
                <input id="ig-inp-skip" type="text" placeholder="输入已跟踪文件路径（如 config/dev.json）" spellcheck="false" />
                <button type="button" class="ig-btn ghost sm" id="ig-btn-add-skip">加入</button>
              </div>
            </div>
            <div class="ig-card" id="ig-skip-list"></div>
          </div>
        </div>

        <div class="ig-pane" data-pane="preview" hidden>
          <div class="ig-toolbar">
            <div class="ig-input-wrap">
              <svg class="ic" viewBox="0 0 16 16" aria-hidden="true" style="width:13px;height:13px;color:var(--text-dim)"><circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5L14 14"/></svg>
              <input id="ig-inp-filter" type="text" placeholder="筛选当前被忽略的文件或目录" spellcheck="false" />
            </div>
          </div>
          <div class="ig-card scroll" id="ig-preview-list"></div>
        </div>
      </div>
      <footer class="ig-foot">
        <div class="ig-foot-left">
          <span id="ig-stat"></span>
          <span class="ig-foot-sep" aria-hidden="true"></span>
          <button type="button" class="ig-btn ghost sm" id="ig-btn-probe">检测路径</button>
          <button type="button" class="ig-btn ghost sm" id="ig-btn-open">打开文件</button>
        </div>
        <div class="ig-foot-right">
          <button type="button" class="ig-btn ghost" id="ig-btn-revert" disabled>还原</button>
          <button type="button" class="ig-btn primary" id="ig-btn-save" disabled>保存</button>
        </div>
      </footer>`;
    Modal.show(box);

    const q = (s) => box.querySelector(s);
    const SCOPE_LABEL = { gitignore: '.gitignore', exclude: 'info/exclude', global: '全局忽略' };
    let data = ov;
    let tab = initialTab || 'rules';
    let scope = 'gitignore';
    let rawMode = false;
    let sizeMB = initialMB;
    let busy = false;
    const files = {
      gitignore: (ov.files && ov.files.gitignore && ov.files.gitignore.content) || '',
      exclude: (ov.files && ov.files.exclude && ov.files.exclude.content) || '',
      global: (ov.files && ov.files.global && ov.files.global.content) || '',
    };
    const saved = { ...files };

    const isDirty = () => files.gitignore !== saved.gitignore || files.exclude !== saved.exclude || files.global !== saved.global;
    const closePop = () => { q('#ig-tpl-pop').hidden = true; q('#ig-btn-tpl').setAttribute('aria-expanded', 'false'); };
    const closeDialog = () => {
      document.removeEventListener('click', onDocClick);
      document.removeEventListener('keydown', onKey);
      Modal.hide();
    };
    const onDocClick = (e) => {
      const pop = q('#ig-tpl-pop'), btn = q('#ig-btn-tpl');
      if (pop && !pop.hidden && !pop.contains(e.target) && !btn.contains(e.target)) closePop();
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        if (!q('#ig-tpl-pop').hidden) { closePop(); return; }
        closeDialog();
      }
    };
    document.addEventListener('click', onDocClick);
    document.addEventListener('keydown', onKey);
    q('#ig-x').onclick = closeDialog;

    function parseLines(text) {
      return String(text || '').replace(/\r\n/g, '\n').split('\n').map((raw, idx) => {
        const t = raw.trim();
        if (!t) return { idx, kind: 'blank', raw };
        if (t.startsWith('#')) {
          const bodyTxt = t.slice(1).trim();
          const looksRule = bodyTxt && !/\s/.test(bodyTxt) && /[./*!]/.test(bodyTxt);
          return { idx, kind: looksRule ? 'off' : 'group', raw, text: bodyTxt };
        }
        return { idx, kind: 'rule', raw, text: t };
      });
    }

    function existingRuleSet() {
      return new Set((files.gitignore + '\n' + files.exclude + '\n' + files.global).split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#')));
    }

    function appendRules(targetScope, groupTitle, items) {
      const lines = files[targetScope].replace(/\r\n/g, '\n').split('\n');
      const exist = new Set(lines.map((l) => l.trim()));
      const toAdd = items.filter((x) => x && !exist.has(x));
      if (!toAdd.length) return;
      while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
      if (groupTitle) {
        if (lines.length) lines.push('');
        lines.push('# ' + groupTitle);
      }
      lines.push(...toAdd);
      files[targetScope] = lines.join('\n') + '\n';
      draw();
    }

    async function reloadOverview(nextMB) {
      if (!valid()) return;
      const keepDraft = isDirty() ? { ...files } : null;
      const res = await gitSafe('ignoreOverview', operationRoot, { largeMB: nextMB || sizeMB });
      if (!valid() || !box.isConnected || !res || !res.ok) return;
      data = res;
      for (const k of ['gitignore', 'exclude', 'global']) {
        saved[k] = (res.files && res.files[k] && res.files[k].content) || '';
        if (!keepDraft) files[k] = saved[k];
      }
      draw();
    }

    function drawProbe() {
      const val = (q('#ig-inp-probe').value || '').trim();
      const out = q('#ig-probe-res');
      if (!val) { out.textContent = ''; out.className = 'ig-probe-res'; return; }
      const hit = igEvaluate(val, files);
      if (hit && hit.ignored) {
        out.className = 'ig-probe-res hit';
        out.textContent = '命中 ' + hit.file + ' · ' + hit.pattern;
      } else if (hit && !hit.ignored) {
        out.className = 'ig-probe-res miss';
        out.textContent = '已放行 ' + hit.pattern;
      } else {
        out.className = 'ig-probe-res miss';
        out.replaceChildren(document.createTextNode('未忽略 '));
        const addBtn = document.createElement('button');
        addBtn.type = 'button'; addBtn.className = 'ig-link-btn'; addBtn.textContent = '加入';
        addBtn.onclick = () => appendRules(scope, null, [val]);
        out.appendChild(addBtn);
      }
    }

    function draw() {
      q('#ig-repo').textContent = data.repoName || '';
      const parsed = parseLines(files[scope]);
      const activeCount = parsed.filter((x) => x.kind === 'rule').length;
      const offCount = parsed.filter((x) => x.kind === 'off').length;

      // 实时过滤已被草稿规则覆盖的大文件
      const largeList = (data.largeFiles || []).filter((f) => !(igEvaluate(f.path, files)?.ignored));
      const trackedList = data.trackedIgnored || [];
      const skipList = data.skipWorktree || [];
      const filterQ = (q('#ig-inp-filter').value || '').trim().toLowerCase();
      const previewList = (data.ignoredItems || []).filter((x) => !filterQ || x.path.toLowerCase().includes(filterQ));

      q('#ig-cnt-rules').textContent = String(activeCount);
      const cntL = q('#ig-cnt-large'); cntL.hidden = largeList.length === 0; cntL.textContent = String(largeList.length);
      const cntT = q('#ig-cnt-tracked'); cntT.hidden = trackedList.length === 0; cntT.textContent = String(trackedList.length);
      q('#ig-cnt-preview').textContent = String(previewList.length);

      box.querySelectorAll('.ig-pane').forEach((p) => { p.hidden = p.dataset.pane !== tab; });
      box.querySelectorAll('#ig-nav .ig-nav-item').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
      box.querySelectorAll('#ig-scope-tabs button').forEach((b) => b.classList.toggle('active', b.dataset.scope === scope));

      const dirty = isDirty();
      q('#ig-btn-save').disabled = !dirty || busy;
      q('#ig-btn-revert').disabled = !dirty || busy;
      q('#ig-stat').textContent = SCOPE_LABEL[scope] + ' · ' + activeCount + ' 条生效' + (offCount ? ' · ' + offCount + ' 条停用' : '');

      // Tab 1: 列表 / 原文
      q('#ig-list-toolbar').hidden = rawMode;
      q('#ig-rule-list').hidden = rawMode;
      const rawEl = q('#ig-raw-editor');
      rawEl.hidden = !rawMode;
      if (rawMode && rawEl.value !== files[scope]) rawEl.value = files[scope];
      q('#ig-raw-btn').classList.toggle('active', rawMode);
      q('#ig-raw-btn span').textContent = rawMode ? '列表' : '原文';

      // 动态智能预设浮层
      const exist = existingRuleSet();
      const enrich = (list) => (list || []).map((t) => ({ ...t, missing: (t.items || []).filter((x) => !exist.has(x)) }));
      const detected = enrich(data.presets && data.presets.detected);
      const categories = enrich(data.presets && data.presets.categories);
      const others = enrich(data.presets && data.presets.others);
      const allRecMissing = [...new Set([...detected, ...categories].flatMap((d) => d.missing))];
      const tplCnt = q('#ig-tpl-count');
      tplCnt.hidden = allRecMissing.length === 0;
      tplCnt.textContent = String(allRecMissing.length);

      const pop = q('#ig-tpl-pop');
      pop.replaceChildren();
      const renderPopSec = (title, list, allowAll) => {
        if (!list.length) return;
        const head = document.createElement('div'); head.className = 'ig-pop-head';
        const span = document.createElement('span'); span.textContent = title; head.appendChild(span);
        if (allowAll && allRecMissing.length) {
          const allB = document.createElement('button');
          allB.type = 'button'; allB.className = 'ig-link-btn';
          allB.textContent = '全部补齐 (' + allRecMissing.length + ')';
          allB.onclick = () => { appendRules(scope, '项目推荐忽略项', allRecMissing); closePop(); };
          head.appendChild(allB);
        }
        pop.appendChild(head);
        for (const tpl of list) {
          const b = document.createElement('button');
          b.type = 'button'; b.className = 'ig-pop-item';
          b.disabled = tpl.missing.length === 0;
          const top = document.createElement('div'); top.className = 'ig-pop-row';
          const nm = document.createElement('span'); nm.textContent = tpl.title;
          const mt = document.createElement('span');
          mt.className = 'ig-pop-meta ' + (tpl.missing.length === 0 ? 'done' : (tpl.kind === 'warn' ? 'warn' : 'accent'));
          mt.textContent = tpl.missing.length === 0 ? '已覆盖' : '+' + tpl.missing.length;
          top.append(nm, mt);
          const pat = document.createElement('div'); pat.className = 'ig-pop-pat';
          pat.textContent = (tpl.missing.length ? tpl.missing : tpl.items).join('  ');
          b.append(top, pat);
          b.onclick = () => { appendRules(scope, tpl.title, tpl.missing); closePop(); };
          pop.appendChild(b);
        }
      };
      renderPopSec('按当前项目动态推荐', detected, true);
      if (categories.length) {
        if (detected.length) { const s = document.createElement('div'); s.className = 'ig-pop-sep'; pop.appendChild(s); }
        renderPopSec('仓库现存文件类型', categories, false);
      }
      if (others.length) {
        if (detected.length || categories.length) { const s = document.createElement('div'); s.className = 'ig-pop-sep'; pop.appendChild(s); }
        renderPopSec('其它通用预设', others, false);
      }

      // 规则卡片
      const listEl = q('#ig-rule-list');
      listEl.replaceChildren();
      const visible = parsed.filter((x) => x.kind !== 'blank');
      if (!visible.length) {
        const em = document.createElement('div'); em.className = 'ig-empty'; em.textContent = '暂无忽略规则';
        listEl.appendChild(em);
      } else {
        for (const item of visible) {
          if (item.kind === 'group') {
            const g = document.createElement('div'); g.className = 'ig-group-label'; g.textContent = item.text;
            listEl.appendChild(g); continue;
          }
          const row = document.createElement('div');
          row.className = 'ig-row' + (item.kind === 'off' ? ' is-off' : '');
          const pat = document.createElement('span');
          pat.className = 'ig-pat' + (item.text.startsWith('!') ? ' is-neg' : '');
          pat.textContent = item.text; pat.title = item.text;
          const ops = document.createElement('div'); ops.className = 'ig-ops';
          const tog = document.createElement('button');
          tog.type = 'button'; tog.className = 'ig-ic-btn'; tog.title = item.kind === 'off' ? '启用' : '停用';
          tog.innerHTML = item.kind === 'off'
            ? '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true" style="width:12px;height:12px"><path d="M3 8.5l3 3 7-7"/></svg>'
            : '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true" style="width:12px;height:12px"><path d="M5.5 4v8M10.5 4v8"/></svg>';
          tog.onclick = () => {
            const lines = files[scope].replace(/\r\n/g, '\n').split('\n');
            lines[item.idx] = item.kind === 'off' ? item.text : '# ' + item.text;
            files[scope] = lines.join('\n');
            draw();
          };
          const del = document.createElement('button');
          del.type = 'button'; del.className = 'ig-ic-btn del'; del.title = '删除';
          del.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true" style="width:12px;height:12px"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
          del.onclick = () => {
            const lines = files[scope].replace(/\r\n/g, '\n').split('\n');
            lines.splice(item.idx, 1);
            files[scope] = lines.join('\n');
            draw();
          };
          ops.append(tog, del);
          row.append(pat, ops);
          listEl.appendChild(row);
        }
      }

      // Tab 2: 大文件筛查
      q('#ig-inp-mb').value = String(sizeMB);
      box.querySelectorAll('#ig-size-tabs button').forEach((b) => b.classList.toggle('active', Number(b.dataset.mb) === sizeMB));
      q('#ig-chk-guard').checked = !!preCfg.largeFileGuard;
      q('#ig-guard-desc').textContent = '提交时若暂存区含大于 ' + sizeMB + ' MB 的文件，触发提交前检查提醒（写入 .myide/precommit.json）';
      q('#ig-btn-ignore-all-large').disabled = largeList.length === 0;
      const largeEl = q('#ig-large-list');
      largeEl.replaceChildren();
      if (!largeList.length) {
        const em = document.createElement('div'); em.className = 'ig-empty';
        em.textContent = '未发现大于 ' + sizeMB + ' MB 且未被忽略的文件';
        largeEl.appendChild(em);
      } else {
        for (const f of largeList) {
          const row = document.createElement('div'); row.className = 'ig-row';
          const pat = document.createElement('span'); pat.className = 'ig-pat'; pat.textContent = f.path; pat.title = f.path;
          const sz = document.createElement('span'); sz.className = 'ig-sub warn'; sz.textContent = f.sizeMB + ' MB';
          const ops = document.createElement('div'); ops.className = 'ig-ops always';
          const b1 = document.createElement('button'); b1.type = 'button'; b1.className = 'ig-btn sm'; b1.textContent = '忽略此文件';
          b1.onclick = () => appendRules('gitignore', null, [f.path]);
          ops.appendChild(b1);
          const dotIdx = f.path.lastIndexOf('.');
          if (dotIdx > f.path.lastIndexOf('/')) {
            const extPat = '*' + f.path.slice(dotIdx).toLowerCase();
            const b2 = document.createElement('button'); b2.type = 'button'; b2.className = 'ig-btn ghost sm'; b2.textContent = '忽略 ' + extPat;
            b2.onclick = () => appendRules('gitignore', null, [extPat]);
            ops.appendChild(b2);
          }
          row.append(pat, sz, ops);
          largeEl.appendChild(row);
        }
      }

      // Tab 3: 已跟踪文件
      q('#ig-btn-untrack-all').hidden = trackedList.length === 0;
      const cfEl = q('#ig-conflict-list'); cfEl.replaceChildren();
      if (!trackedList.length) {
        const em = document.createElement('div'); em.className = 'ig-empty compact';
        em.textContent = '没有「已命中忽略规则但仍被跟踪」的文件';
        cfEl.appendChild(em);
      } else {
        for (const f of trackedList) {
          const row = document.createElement('div'); row.className = 'ig-row';
          const pat = document.createElement('span'); pat.className = 'ig-pat'; pat.textContent = f.path; pat.title = f.path;
          const sub = document.createElement('span'); sub.className = 'ig-sub'; sub.textContent = '命中 ' + f.pattern;
          const ops = document.createElement('div'); ops.className = 'ig-ops always';
          const b = document.createElement('button'); b.type = 'button'; b.className = 'ig-btn sm';
          b.textContent = '移出跟踪'; b.title = '执行 git rm --cached，移出 Git 跟踪并保留本地文件';
          b.onclick = async () => {
            if (busy) return; busy = true; draw();
            const r = await gitSafe('ignoreUntrack', operationRoot, [f.path]);
            busy = false;
            if (!r || !r.ok) { MI.toast((r && r.error) || '移出跟踪失败', 'err'); draw(); return; }
            invalidateIgnored(); refresh({ force: true });
            await reloadOverview(sizeMB);
          };
          ops.appendChild(b);
          row.append(pat, sub, ops);
          cfEl.appendChild(row);
        }
      }

      const skEl = q('#ig-skip-list'); skEl.replaceChildren();
      if (!data.skipSupported && !skipList.length) {
        const em = document.createElement('div'); em.className = 'ig-empty compact';
        em.textContent = '需要本机 Git 才能使用 skip-worktree';
        skEl.appendChild(em);
      } else if (!skipList.length) {
        const em = document.createElement('div'); em.className = 'ig-empty compact';
        em.textContent = '暂无本机暂忽改动的文件';
        skEl.appendChild(em);
      } else {
        for (const p of skipList) {
          const row = document.createElement('div'); row.className = 'ig-row';
          const pat = document.createElement('span'); pat.className = 'ig-pat'; pat.textContent = p; pat.title = p;
          const ops = document.createElement('div'); ops.className = 'ig-ops always';
          const b = document.createElement('button'); b.type = 'button'; b.className = 'ig-btn ghost sm';
          b.textContent = '恢复跟踪';
          b.onclick = async () => {
            if (busy) return; busy = true; draw();
            const r = await gitSafe('ignoreSkipWorktree', operationRoot, p, false);
            busy = false;
            if (!r || !r.ok) { MI.toast((r && r.error) || '恢复跟踪失败', 'err'); draw(); return; }
            refresh({ force: true });
            await reloadOverview(sizeMB);
          };
          ops.appendChild(b);
          row.append(pat, ops);
          skEl.appendChild(row);
        }
      }

      // Tab 4: 已忽略项预览
      const pvEl = q('#ig-preview-list'); pvEl.replaceChildren();
      if (!previewList.length) {
        const em = document.createElement('div'); em.className = 'ig-empty'; em.textContent = '当前没有匹配的被忽略项';
        pvEl.appendChild(em);
      } else {
        for (const x of previewList) {
          const row = document.createElement('div'); row.className = 'ig-row';
          const pat = document.createElement('span'); pat.className = 'ig-pat'; pat.textContent = x.path; pat.title = x.path;
          const sub = document.createElement('span'); sub.className = 'ig-sub';
          sub.textContent = x.file + ' · ' + x.pattern;
          sub.title = x.file + ' 第 ' + x.line + ' 行';
          const ops = document.createElement('div'); ops.className = 'ig-ops';
          const loc = document.createElement('button'); loc.type = 'button'; loc.className = 'ig-btn ghost sm'; loc.textContent = '定位规则';
          loc.onclick = () => { tab = 'rules'; scope = x.scope || 'gitignore'; draw(); };
          ops.appendChild(loc);
          row.append(pat, sub, ops);
          pvEl.appendChild(row);
        }
      }

      drawProbe();
    }

    // 交互绑定
    q('#ig-nav').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-tab]');
      if (!b) return;
      tab = b.dataset.tab;
      draw();
    });
    q('#ig-scope-tabs').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-scope]');
      if (!b) return;
      scope = b.dataset.scope;
      draw();
    });
    q('#ig-raw-btn').onclick = () => { rawMode = !rawMode; draw(); };
    q('#ig-raw-editor').addEventListener('input', (e) => { files[scope] = e.target.value; draw(); });

    const inpRule = q('#ig-inp-rule');
    const addRule = () => {
      const v = inpRule.value.trim();
      if (!v) return;
      appendRules(scope, null, [v]);
      inpRule.value = '';
      q('#ig-btn-add').hidden = true;
    };
    inpRule.addEventListener('input', () => { q('#ig-btn-add').hidden = !inpRule.value.trim(); });
    inpRule.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addRule(); } });
    q('#ig-btn-add').onclick = addRule;

    q('#ig-btn-tpl').onclick = (e) => {
      e.stopPropagation();
      const pop = q('#ig-tpl-pop');
      const open = pop.hidden;
      pop.hidden = !open;
      q('#ig-btn-tpl').setAttribute('aria-expanded', String(open));
    };

    q('#ig-size-tabs').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-mb]');
      if (!b) return;
      sizeMB = Number(b.dataset.mb) || 50;
      if (preCfg.largeFileGuard) { preCfg = pcNormalize({ ...preCfg, largeFileMB: sizeMB }); savePreCfg(); }
      draw();
      reloadOverview(sizeMB);
    });
    let mbTimer = null;
    q('#ig-inp-mb').addEventListener('input', (e) => {
      const v = Math.max(1, Math.min(2048, Number(e.target.value) || 50));
      sizeMB = v;
      if (preCfg.largeFileGuard) { preCfg = pcNormalize({ ...preCfg, largeFileMB: sizeMB }); savePreCfg(); }
      draw();
      clearTimeout(mbTimer);
      mbTimer = setTimeout(() => reloadOverview(sizeMB), 260);
    });
    q('#ig-chk-guard').addEventListener('change', (e) => {
      preCfg = pcNormalize({ ...preCfg, largeFileGuard: e.target.checked, largeFileMB: sizeMB });
      savePreCfg();
      draw();
    });
    q('#ig-btn-ignore-all-large').onclick = () => {
      const paths = (data.largeFiles || []).filter((f) => !(igEvaluate(f.path, files)?.ignored)).map((f) => f.path);
      if (paths.length) appendRules('gitignore', '大文件忽略', paths);
    };

    q('#ig-btn-untrack-all').onclick = async () => {
      if (busy) return;
      const paths = (data.trackedIgnored || []).map((f) => f.path);
      if (!paths.length) return;
      busy = true; draw();
      const r = await gitSafe('ignoreUntrack', operationRoot, paths);
      busy = false;
      if (!r || !r.ok) { MI.toast((r && r.error) || '批量移出跟踪失败', 'err'); draw(); return; }
      invalidateIgnored(); refresh({ force: true });
      await reloadOverview(sizeMB);
    };
    const addSkip = async () => {
      if (busy) return;
      const inp = q('#ig-inp-skip');
      const v = inp.value.trim();
      if (!v) return;
      busy = true; draw();
      const r = await gitSafe('ignoreSkipWorktree', operationRoot, v, true);
      busy = false;
      if (!r || !r.ok) { MI.toast((r && r.error) || '设置 skip-worktree 失败', 'err'); draw(); return; }
      inp.value = '';
      refresh({ force: true });
      await reloadOverview(sizeMB);
    };
    q('#ig-btn-add-skip').onclick = addSkip;
    q('#ig-inp-skip').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addSkip(); } });

    q('#ig-inp-filter').addEventListener('input', draw);
    q('#ig-btn-probe').onclick = () => {
      tab = 'rules';
      const pb = q('#ig-probe-box');
      pb.hidden = !pb.hidden;
      q('#ig-btn-probe').classList.toggle('active', !pb.hidden);
      draw();
      if (!pb.hidden) q('#ig-inp-probe').focus();
    };
    q('#ig-inp-probe').addEventListener('input', drawProbe);

    q('#ig-btn-open').onclick = () => {
      const fp = data.files && data.files[scope] && data.files[scope].path;
      if (!fp) return;
      if (window.Viewer && Viewer.openFile) { closeDialog(); Viewer.openFile(fp); }
    };

    q('#ig-btn-revert').onclick = () => {
      files.gitignore = saved.gitignore;
      files.exclude = saved.exclude;
      files.global = saved.global;
      draw();
    };
    q('#ig-btn-save').onclick = async () => {
      if (busy || !isDirty()) return;
      const diff = {};
      for (const k of ['gitignore', 'exclude', 'global']) if (files[k] !== saved[k]) diff[k] = files[k];
      busy = true; draw();
      const r = await gitSafe('ignoreSave', operationRoot, { files: diff });
      busy = false;
      if (!r || !r.ok) { MI.toast((r && r.error) || '保存忽略规则失败', 'err'); draw(); return; }
      for (const k of Object.keys(diff)) saved[k] = files[k];
      invalidateIgnored();
      refresh({ force: true });
      await reloadOverview(sizeMB);
    };

    draw();
  }

  // 显示选项：「忽略的文件」节点显示 / 隐藏（**真开关**——关掉即从列表里移除，不是折叠）。
  //   关掉时把已缓存的忽略清单一起作废：否则隐藏期间 `ignoredAll` 还挂着，
  //   计数会算进看不见的文件、勾过的忽略文件也会被悄悄带进提交。
  //   打开时自动滚到节点并展开（懒加载），保住原来「跳到并展开」的用途。
  function setShowIgnored(on) {
    showIgnored = !!on;
    if (!showIgnored) {
      for (const f of ignoredAll) checked.delete(f);
      invalidateIgnored();
    }
    saveUiPrefs();
    render();
    if (!showIgnored) return;
    const head = filesEl && [...filesEl.querySelectorAll('.git-sec-title')]
      .find((h) => /忽略的文件/.test(h.textContent));
    if (!head) return;
    try { head.scrollIntoView({ block: 'nearest' }); } catch {} // jsdom 无此实现
    const body = head.nextElementSibling;
    if (body && body.style.display === 'none') head.click(); // 展开 + 懒加载
  }

  // ---------- M4：进行中的 Git 操作（merge / rebase / cherry-pick / revert）----------
  // 状态机：NORMAL → MERGING / REBASING / CHERRY_PICKING / REVERTING → 解决完继续 → NORMAL
  const OP_TEXT = {
    MERGING: (o) => '正在合并 ' + (o.target || '选定分支'),
    REBASING: (o) => '正在变基：把 ' + (o.target || '当前分支') + ' 重放到 ' + (o.onto || '目标')
      + (o.step && o.total ? '（第 ' + o.step + '/' + o.total + ' 步）' : ''),
    CHERRY_PICKING: (o) => '正在摘取 ' + (o.target || '某个提交'),
    REVERTING: (o) => '正在还原 ' + (o.target || '某个提交'),
  };
  const curOp = () => (op && op.state && op.state !== 'NORMAL' ? op : null);
  const unresolved = () => conflictFiles.filter((f) => !f.resolved);

  // 面板顶部的「操作进行中」条：说清在做什么、还剩几个冲突、下一步能按什么
  function buildOpBar() {
    const o = curOp();
    if (!o) return null;
    const bar = document.createElement('div');
    bar.className = 'git-op-bar';
    const head = document.createElement('div');
    head.className = 'git-op-head';
    head.innerHTML = '<span class="op-warn">' + IC.warn + '</span><span class="op-text"></span>';
    head.querySelector('.op-text').textContent = (OP_TEXT[o.state] || (() => 'Git 操作进行中'))(o);
    bar.appendChild(head);

    const todo = unresolved();
    const meta = document.createElement('div');
    meta.className = 'git-op-meta';
    meta.textContent = todo.length
      ? todo.length + ' 个冲突待解决' + (conflictFiles.length > todo.length ? '（已解决 ' + (conflictFiles.length - todo.length) + '）' : '')
      : '冲突已全部解决，可以继续';
    bar.appendChild(meta);

    const acts = document.createElement('div');
    acts.className = 'git-op-acts';
    const mk = (label, title, fn, cls) => {
      const b = document.createElement('button');
      b.className = 'vt-btn git-op-btn' + (cls ? ' ' + cls : '');
      b.textContent = label;
      b.title = title;
      b.onclick = (e) => { e.stopPropagation(); fn(); };
      acts.appendChild(b);
      return b;
    };
    if (todo.length) mk('解决冲突', '打开冲突解决窗口（三方对比 + 选一侧）', openConflictDialog, 'primary');
    const cont = mk('继续', '完成这一步（merge --continue / rebase --continue …）', doContinue, 'primary');
    if (todo.length) { cont.disabled = true; cont.title = '还有未解决的冲突'; }
    // 跳过只有 rebase / cherry-pick 有意义（merge、revert 无处可跳）→ 不显示比点了报"不支持"好
    if (o.state === 'REBASING' || o.state === 'CHERRY_PICKING') {
      mk('跳过', '放弃这一步的改动，继续下一步（rebase --skip / cherry-pick --skip）', doSkip);
    }
    mk('终止', '放弃整个操作，回到开始之前（--abort）', doAbort, 'danger');
    bar.appendChild(acts);
    return bar;
  }

  async function doContinue() {
    const r = await gitSafe('continueOp', root);
    if (!r || !r.ok) { MI.toast((r && r.error) || '继续失败', 'err'); return; }
    await refresh();
  }
  async function doSkip() {
    const r = await gitSafe('skipOp', root);
    if (!r || !r.ok) { MI.toast((r && r.error) || '跳过失败', 'err'); return; }
    await refresh();
  }
  async function doAbort() {
    const yes = await Modal.confirm('终止该操作', '会放弃这次操作的所有改动，回到开始之前的状态。确定吗？');
    if (!yes) return;
    const r = await gitSafe('abortOp', root);
    if (!r || !r.ok) { MI.toast((r && r.error) || '终止失败', 'err'); return; }
    await refresh();
  }

  async function reloadConflicts() {
    const r = await gitSafe('conflicts', root);
    conflictFiles = (r && Array.isArray(r.files)) ? r.files : [];
  }

  // ---------- 冲突解决窗口：左文件列表 + 右三方对比（base / ours / theirs）----------
  async function openConflictDialog(preselect) {
    const list = conflictFiles.slice();
    if (!list.length) { MI.toast('当前没有冲突文件', 'ok'); return; }
    let cur = preselect && list.some((f) => f.file === preselect) ? preselect : list[0].file;

    const box = document.createElement('div');
    box.id = 'cf-box';
    box.innerHTML = `
      <div class="m-head">解决冲突${closeBtn('cfl-x')}</div>
      <div class="m-body cf-body">
        <div class="cf-left">
          <div class="cf-sec-title">冲突文件</div>
          <div id="cf-files"></div>
        </div>
        <div class="cf-right">
          <div class="cf-file-head" id="cf-file-head"></div>
          <div id="cf-sides"><div class="cf-loading">加载中…</div></div>
          <div id="cf-result-wrap"></div>
        </div>
      </div>
      <div class="m-foot">
        <span id="cf-hint" class="dim"></span>
        <span class="grow"></span>
        <button class="tb-btn" id="cf-refresh">重新加载</button>
        <button class="tb-btn m-ok" id="cf-continue">继续</button>
      </div>`;
    Modal.show(box);
    box.querySelector('#cfl-x').onclick = () => Modal.hide();
    box.querySelector('#cf-refresh').onclick = () => load();
    box.querySelector('#cf-continue').onclick = async () => { Modal.hide(); await doContinue(); };

    const drawList = () => {
      const el = box.querySelector('#cf-files');
      el.innerHTML = '';
      for (const f of list) {
        const row = document.createElement('div');
        row.className = 'cf-file' + (f.file === cur ? ' sel' : '') + (f.resolved ? ' done' : '');
        row.innerHTML = `<span class="cf-mark">${f.resolved ? IC.checkSm : IC.warnSm}</span><span class="cf-nm"></span>`;
        row.querySelector('.cf-nm').textContent = f.file;
        row.title = f.file;
        row.onclick = () => { cur = f.file; drawList(); load(); };
        el.appendChild(row);
      }
      box.querySelector('#cf-hint').textContent =
        list.filter((f) => !f.resolved).length + ' 个待解决 / 共 ' + list.length;
    };

    const load = async () => {
      box.querySelector('#cf-file-head').textContent = cur;
      const sides = await gitSafe('conflictSides', root, cur);
      const el = box.querySelector('#cf-sides');
      if (!sides || !sides.ok) { el.replaceChildren(); MI.toast(sides?.error || '读取三方内容失败', 'err'); return; }
      // ⚠ rebase 时 git 的 ours/theirs 含义是**反的**（ours = 新基底，theirs = 正在重放的提交）。
      //   文案必须跟着状态变，一律写"你的修改"会把用户坑掉。
      const o = curOp() || { state: 'MERGING' };
      const isRb = o.state === 'REBASING';
      const oursLabel = isRb ? '新基底（' + (o.target || '目标') + ' 侧）' : '当前分支（HEAD）';
      const theirsLabel = isRb ? '正在重放的提交（你的改动）' : '传入的改动（被合并进来）';
      el.innerHTML = `
        <div class="cf-side">
          <div class="cf-side-head">共同祖先（base）</div>
          <pre class="cf-pre"></pre>
        </div>
        <div class="cf-side">
          <div class="cf-side-head">${esc(oursLabel)}<button class="cf-pick" data-side="ours">用这一份</button></div>
          <pre class="cf-pre"></pre>
        </div>
        <div class="cf-side">
          <div class="cf-side-head">${esc(theirsLabel)}<button class="cf-pick" data-side="theirs">用这一份</button></div>
          <pre class="cf-pre"></pre>
        </div>`;
      const pres = el.querySelectorAll('.cf-pre');
      pres[0].textContent = sides.base == null ? '（无共同祖先）' : sides.base;
      pres[1].textContent = sides.ours == null ? '（无此版本）' : sides.ours;
      pres[2].textContent = sides.theirs == null ? '（无此版本）' : sides.theirs;
      el.querySelectorAll('.cf-pick').forEach((b) => {
        b.onclick = async () => {
          const r = await gitSafe('resolveFile', root, cur, b.dataset.side);
          if (!r || !r.ok) { MI.toast((r && r.error) || '应用失败', 'err'); return; }
          await afterResolve();
        };
      });

      // ---- 可编辑的合并结果（M4 收尾）：起始 = 工作区里带冲突标记的版本，手工拼完写回 ----
      const rp = await gitSafe('readWorktreeText', root, cur);
      const el2 = box.querySelector('#cf-result-wrap');
      el2.innerHTML = `
        <div class="cf-side-head">
          <span>合并结果（可编辑）</span>
          <button class="cf-fill" data-side="base">填入共同祖先</button>
          <button class="cf-fill" data-side="ours">填入${esc(oursLabel)}</button>
          <button class="cf-fill" data-side="theirs">填入${esc(theirsLabel)}</button>
          <button class="cf-save" id="cf-save" title="把这份内容写进文件并标记为已解决">${IC.save} 保存并标记为已解决</button>
        </div>
        <textarea class="cf-textarea" id="cf-result" spellcheck="false"></textarea>`;
      const ta = el2.querySelector('#cf-result');
      // 工作区版本（带 <<<<<<< ======= >>>>>>> 标记）是手工合并最自然的起点 —— 用户在原地改标记就行
      ta.value = rp && rp.ok && rp.text != null ? rp.text
        : sides.ours == null ? '' : '<<<<<<< ' + oursLabel + '\n' + sides.ours + '=======\n' + sides.theirs + '>>>>>>> ' + theirsLabel;
      if (rp && !rp.ok) ta.value = '（读取工作区版本失败：' + (rp.error || '') + '，可从右侧填入某一侧后手工编辑）\n' + ta.value;
      el2.querySelectorAll('.cf-fill').forEach((b) => {
        b.onclick = () => {
          const v = b.dataset.side === 'base' ? sides.base : b.dataset.side === 'ours' ? sides.ours : sides.theirs;
          if (v == null) { MI.toast('这一侧没有内容', 'err'); return; }
          ta.value = v;
        };
      });
      el2.querySelector('#cf-save').onclick = async () => {
        const r = await gitSafe('resolveCustom', root, cur, ta.value);
        if (!r || !r.ok) { MI.toast((r && r.error) || '保存失败', 'err'); return; }
        await afterResolve();
      };
    };

    // 解决完一个文件后：重拉清单 → 关窗 → 刷新面板 → 重开窗口（展示新状态）
    const afterResolve = async () => {
      await reloadConflicts();
      Modal.hide();
      await refresh();
      openConflictDialog(cur);
      // ⚠ 再补一次"落定刷新"：`git add` 刚写完的那一瞬，紧接着的 `git diff --diff-filter=U`
      //   偶发仍看到未合并条目（本机 index 落盘有延迟）→ 操作条会停在"还有冲突、继续禁用"，
      //   而后面没有任何东西再刷它，用户就卡在那儿了。延迟再刷一次让状态自愈。
      const settleRoot = root;
      setTimeout(() => { if (root === settleRoot) refresh(); }, 1500);
    };

    drawList();
    load();
  }

  // ---------- M5：提交前检查（Before Commit）+ Sign-off / 作者覆盖 ----------
  // 配置按项目存 <项目根>/.myide/precommit.json（与变更列表同思路：随项目走；写失败降级 localStorage）。
  // **不做 Reformat / Optimize imports / Analyze** —— 那需要把四个语言的 lint/format 工具链全接进来，
  // 是另一个量级的工程；这里只做真实有效的三项 + 与 Git 钩子共用同一套执行器。
  const PC_LSKEY = (p) => 'myide-precommit:' + p;
  const PC_FILE = (p) => (p ? String(p).replace(/[\\/]+$/, '') + '/.myide/precommit.json' : null);
  const PC_DEFAULT = {
    enabled: true, runHooks: true, checkTodo: true,
    todoKinds: ['TODO', 'FIXME', 'XXX', 'HACK'],
    messageRegex: '', maxSubject: 72, commands: [],
    largeFileGuard: false, largeFileMB: 50,
  };
  function pcNormalize(raw) {
    const o = raw && typeof raw === 'object' ? raw : {};
    return {
      enabled: o.enabled !== false,
      runHooks: o.runHooks !== false,
      checkTodo: o.checkTodo !== false,
      todoKinds: (Array.isArray(o.todoKinds) && o.todoKinds.length ? o.todoKinds : PC_DEFAULT.todoKinds).map(String),
      messageRegex: typeof o.messageRegex === 'string' ? o.messageRegex : '',
      maxSubject: Number(o.maxSubject) > 0 ? Number(o.maxSubject) : 0,   // 0 = 不限制
      commands: (Array.isArray(o.commands) ? o.commands : [])
        .filter((c) => c && String(c.cmd || '').trim())
        .map((c) => ({ name: String(c.name || '').trim() || String(c.cmd).trim(), cmd: String(c.cmd).trim() })),
      largeFileGuard: !!o.largeFileGuard,
      largeFileMB: Number(o.largeFileMB) >= 1 ? Math.round(Number(o.largeFileMB)) : 50,
    };
  }
  let preCfg = pcNormalize(null);
  async function loadPreCfg() {
    const f = PC_FILE(root);
    if (!f) { preCfg = pcNormalize(null); return; }
    let raw = null;
    try { raw = await readConfig(f); } catch {}
    if (!raw) { try { raw = JSON.parse(localStorage.getItem(PC_LSKEY(root)) || 'null'); } catch {} }
    preCfg = pcNormalize(raw);
  }
  function savePreCfg() {
    const snapRoot = root, f = PC_FILE(root), data = JSON.stringify(preCfg, null, 2);
    try { localStorage.setItem(PC_LSKEY(snapRoot), data); } catch {}
    if (!f) return;
    writeConfig(f, data);
  }

  // 作者覆盖：只对「这一次提交」生效，**不写回 git config**（PyCharm 的 Author 下拉同语义）
  let authorOverride = null;   // { name, email }
  async function openAuthorDialog() {
    const cur = await gitSafe('getUserConfig', root);
    const u = (cur && cur.config) || (cur && cur.user) || cur || {};
    const name0 = (authorOverride && authorOverride.name) || u.name || '';
    const mail0 = (authorOverride && authorOverride.email) || u.email || '';
    const box = document.createElement('div');
    box.id = 'au-box';
    box.innerHTML = `
      <div class="m-head">本次提交的作者${closeBtn('au-x')}</div>
      <div class="m-body">
        <div class="pc-hint">只影响这一次提交，<b>不会改写</b>仓库的 git config。</div>
        <label class="m-label">姓名<input id="au-name" type="text" value=""></label>
        <label class="m-label">邮箱<input id="au-email" type="text" value=""></label>
        <div id="au-cur" class="pc-hint"></div>
      </div>
      <div class="m-foot">
        <button class="tb-btn" id="au-reset">恢复默认</button>
        <span class="grow"></span>
        <button class="tb-btn m-cancel" id="au-no">取消</button>
        <button class="tb-btn m-ok" id="au-yes">确定</button>
      </div>`;
    Modal.show(box);
    box.querySelector('#au-name').value = name0;
    box.querySelector('#au-email').value = mail0;
    box.querySelector('#au-cur').textContent = '仓库默认：' + (u.name || '(未配置)') + ' <' + (u.email || '') + '>';
    box.querySelector('#au-x').onclick = () => Modal.hide();
    box.querySelector('#au-no').onclick = () => Modal.hide();
    box.querySelector('#au-reset').onclick = () => {
      authorOverride = null;
      Modal.hide();
      updateAuthorBtn();
    };
    box.querySelector('#au-yes').onclick = () => {
      const n = box.querySelector('#au-name').value.trim();
      const e2 = box.querySelector('#au-email').value.trim();
      if (!n || !e2) { MI.toast('姓名与邮箱都要填', 'err'); return; }
      if (n === u.name && e2 === u.email) authorOverride = null;   // 与默认一致就不必覆盖
      else authorOverride = { name: n, email: e2 };
      Modal.hide();
      updateAuthorBtn();
    };
  }
  function updateAuthorBtn() {
    // 「本次作者」不再有独立图标（收进 ⋯ 菜单）—— 覆盖生效时让 ⋯ 亮起来 + 在 tooltip 里写明，
    // 否则用户会忘记自己还挂着一个临时作者。
    const b = document.getElementById('commit-more');
    if (!b) return;
    b.classList.toggle('active', !!authorOverride);
    b.title = authorOverride
      ? '更多提交选项 —— 本次提交作者：' + authorOverride.name + ' <' + authorOverride.email + '>（点开可改 / 恢复默认）'
      : '更多提交选项：本次提交的作者 / 提交前检查';
  }

  // 显示选项菜单（PyCharm「Show Options Menu」）：分组方式 + 显示（忽略的文件）。
  // 用户是拿 PyCharm 的截图点名的这两项（Group By / Show）。
  // ⚠ 每一项都是**有勾选态的状态项**（checked），当前值一眼可见；「忽略的文件」是真开关
  //   （取消勾选 = 从列表里移除该节点），不是"跳过去折叠一下"（用户 2026-09-27 两条反馈）。
  function openViewOptionsMenu(anchorEl) {
    openFloatMenu(anchorEl, [
      { header: true, label: '分组方式' },
      { label: '按目录（Directory）', checked: groupByDir,
        title: 'Ctrl+Alt+P —— 目录行 + 缩进的文件行',
        run: () => { if (!groupByDir) GitPanel.toggleGroupByDir(); } },
      { label: '平铺（Flat）', checked: !groupByDir,
        title: '所有文件同一层，用路径列表示位置',
        run: () => { if (groupByDir) GitPanel.toggleGroupByDir(); } },
      { header: true, label: '显示' },
      { label: '忽略的文件', checked: showIgnored,
        title: showIgnored
          ? '当前显示「忽略的文件」节点（取消勾选 = 从列表里真正隐藏）'
          : '当前隐藏「忽略的文件」节点（勾选 = 显示并展开）',
        run: () => setShowIgnored(!showIgnored) },
      { sep: true },
      { label: '忽略设置…', title: '管理 .gitignore / 仅本机 / 全局忽略、大文件筛查与已跟踪文件',
        run: () => openIgnoreDialog() },
    ]);
  }

  // 提交相关的一次性设置（原来在工具行占两个图标位 —— 一次性的东西不该抢高频按钮的位置）
  function openCommitMoreMenu(anchorEl) {
    openFloatMenu(anchorEl, [
      { header: true, label: '提交选项' },
      {
        label: '本次提交的作者…',
        title: authorOverride
          ? '当前：' + authorOverride.name + ' <' + authorOverride.email + '>（只影响这一次）'
          : '只影响这一次提交，不写回仓库的 git config',
        run: () => openAuthorDialog(),
      },
      {
        label: '提交前检查…',
        title: '自定义命令 / Git 钩子 / TODO 扫描 / 提交消息校验 —— 点「提交」时才跑',
        run: () => openPrecheckDialog(),
      },
    ]);
  }

  // 提交前配置弹窗（勾选项 + 命令列表）
  async function openPrecheckDialog() {
    await loadPreCfg();
    const box = document.createElement('div');
    box.id = 'pc-box';
    const row = (id, label, title) => '<label class="m-check pc-row" title="' + esc(title) + '"><input type="checkbox" id="' + id + '"><span>' + esc(label) + '</span></label>';
    box.innerHTML = `
      <div class="m-head">提交前检查${closeBtn('pc-x')}</div>
      <div class="m-body">
        <div class="pc-cap">点「<b>提交</b>」时自动按下面的顺序跑一遍。
          只有<b>不通过</b>的项会拦一下（弹结果面板，还能选「仍然提交」）；TODO 这类只是提示，不会打断。
          配置跟着项目走，存在 <code>.myide/precommit.json</code>。</div>
        ${row('pc-enabled', '提交前执行检查', '总开关：关掉后点提交什么都不跑（适合临时绕过）')}
        ${row('pc-hooks', '运行 Git 钩子 pre-commit', '交给 git 自己跑（git hook run pre-commit）。仓库里没有这个钩子时记为「跳过」，不算失败')}
        ${row('pc-todo', '扫描 TODO / FIXME（只提示，不阻断）', '只扫这次要提交的文件，列出「文件:行号」；跳过二进制与超大文件')}
        <label class="m-label">标记关键字（逗号分隔）<input id="pc-kinds" type="text" spellcheck="false"></label>
        <div class="pc-two">
          <label class="m-label">提交消息必须匹配（正则，可空）<input id="pc-regex" type="text" spellcheck="false" placeholder="如 ^(feat|fix|docs)(\\(.+\\))?: "></label>
          <label class="m-label">主题长度上限<input id="pc-max" type="number" min="0" max="200" step="1" style="width:90px"></label>
        </div>
        <div class="pc-cmds-head">自定义命令（在项目根目录执行，按顺序跑，前一条失败就停）
          <span class="grow"></span>
          <button class="tb-btn" id="pc-demo">插入示例</button>
          <button class="tb-btn" id="pc-add">${IC.plus} 添加</button>
        </div>
        <div id="pc-cmds" class="pc-cmds"></div>
        <div class="pc-hint">只做「命令 + 钩子 + TODO + 消息校验」；Reformat / 优化 import / 静态分析<b>不做</b>（需要接入完整工具链）。</div>
      </div>
      <div class="m-foot">
        <span class="grow"></span>
        <button class="tb-btn m-cancel" id="pc-no">取消</button>
        <button class="tb-btn m-ok" id="pc-yes">保存</button>
      </div>`;
    Modal.show(box);
    const q = (x) => box.querySelector(x);
    q('#pc-enabled').checked = preCfg.enabled;
    q('#pc-hooks').checked = preCfg.runHooks;
    q('#pc-todo').checked = preCfg.checkTodo;
    q('#pc-kinds').value = preCfg.todoKinds.join(', ');
    q('#pc-regex').value = preCfg.messageRegex;
    q('#pc-max').value = String(preCfg.maxSubject);
    const cmdsEl = q('#pc-cmds');
    const drawCmds = (list) => {
      cmdsEl.innerHTML = '';
      if (!list.length) {
        const d = document.createElement('div');
        d.className = 'pc-empty';
        d.textContent = '还没有命令 —— 点击右上「添加」写一条（例如 npm run lint），或者点击「插入示例」';
        cmdsEl.appendChild(d);
        return;
      }
      list.forEach((c, i) => {
        const rowEl = document.createElement('div');
        rowEl.className = 'pc-cmd';
        rowEl.innerHTML = '<input class="pc-nm" placeholder="名称" spellcheck="false">'
          + '<input class="pc-sh" placeholder="命令（在项目根目录执行）" spellcheck="false">'
          + '<button type="button" class="vt-btn pc-del" title="删除这条" aria-label="删除">' + IC.close + '</button>';
        rowEl.querySelector('.pc-nm').value = c.name || '';
        rowEl.querySelector('.pc-sh').value = c.cmd || '';
        rowEl.querySelector('.pc-del').onclick = () => {
          const cur = readCmds();
          cur.splice(i, 1);
          drawCmds(cur);
        };
        cmdsEl.appendChild(rowEl);
      });
    };
    const readCmds = () => [...cmdsEl.querySelectorAll('.pc-cmd')].map((r) => ({
      name: r.querySelector('.pc-nm').value.trim(),
      cmd: r.querySelector('.pc-sh').value.trim(),
    })).filter((c) => c.cmd);
    drawCmds(preCfg.commands);
    q('#pc-demo').onclick = () => {
      // 「插入示例」：填两条最常见的（前端 / Python），用户改成自己的即可 —— 空列表配一句"例如 npm run lint"
      // 对不熟的人等于没说（用户反馈："这个又是怎么用的"）
      const cur = readCmds();
      if (!cur.some((c) => c.cmd === 'npm run lint')) cur.push({ name: 'lint', cmd: 'npm run lint' });
      if (!cur.some((c) => c.cmd === 'npm test --silent')) cur.push({ name: 'test', cmd: 'npm test --silent' });
      drawCmds(cur);
    };
    q('#pc-add').onclick = () => {
      const cur = readCmds();
      cur.push({ name: '', cmd: '' });
      drawCmds(cur);
      const rows = cmdsEl.querySelectorAll('.pc-cmd');
      const last = rows[rows.length - 1];
      if (last) last.querySelector('.pc-sh').focus();
    };
    q('#pc-x').onclick = () => Modal.hide();
    q('#pc-no').onclick = () => Modal.hide();
    q('#pc-yes').onclick = () => {
      preCfg = pcNormalize({
        enabled: q('#pc-enabled').checked,
        runHooks: q('#pc-hooks').checked,
        checkTodo: q('#pc-todo').checked,
        todoKinds: q('#pc-kinds').value.split(',').map((x) => x.trim()).filter(Boolean),
        messageRegex: q('#pc-regex').value,   // ⚠ 不 trim：正则里的尾空格可能是规则的一部分
        maxSubject: Number(q('#pc-max').value) || 0,
        commands: readCmds(),
        largeFileGuard: preCfg.largeFileGuard,
        largeFileMB: preCfg.largeFileMB,
      });
      savePreCfg();
      Modal.hide();
    };
  }

  // 跑检查：返回 { problems（阻断，需"仍然提交"才过）, warnings（只提示） }
  async function runPreChecks(files, message) {
    const cfg = preCfg;
    const problems = [], warnings = [];
    const subject = String(message).split('\n')[0];
    if (cfg.maxSubject > 0 && subject.length > cfg.maxSubject) {
      problems.push({ name: '提交消息长度', ok: false, out: '主题 ' + subject.length + ' 字，超过上限 ' + cfg.maxSubject });
    }
    if (cfg.messageRegex) {
      let re = null;
      try { re = new RegExp(cfg.messageRegex); } catch (e) {
        warnings.push({ name: '消息正则无效', ok: false, out: String((e && e.message) || e) + '\n（这条规则被跳过，改好再存一次）' });
      }
      if (re && !re.test(subject)) {
        problems.push({ name: '提交消息格式', ok: false, out: '主题不匹配 /' + cfg.messageRegex + '/\n主题：' + subject });
      }
    }
    if (cfg.checkTodo) {
      const r = await gitSafe('scanTodo', root, files, cfg.todoKinds);
      if (r && r.ok) {
        const hits = r.hits || [];
        warnings.push({
          name: 'TODO 扫描', ok: true,
          out: hits.length
            ? hits.length + ' 处命中（只提示，不阻断）：\n' + hits.slice(0, 40).map((h) => h.file + ':' + h.line + '  ' + h.text).join('\n') + (hits.length > 40 ? '\n…' : '')
            : '没有 ' + cfg.todoKinds.join(' / ') + ' 命中',
        });
      } else if (r && r.error) warnings.push({ name: 'TODO 扫描', ok: false, out: r.error });
    }
    if (cfg.runHooks || cfg.commands.length || (cfg.largeFileGuard && cfg.largeFileMB > 0)) {
      const r = await gitSafe('precommitRun', root, {
        runHooks: cfg.runHooks,
        commands: cfg.commands,
        largeFileMB: cfg.largeFileGuard ? cfg.largeFileMB : 0,
        files,
      });
      if (r && Array.isArray(r.results)) {
        for (const s of r.results) {
          const item = { name: s.name, ok: !!s.ok, skipped: !!s.skipped, out: s.out || '' };
          if (s.ok) warnings.push(item); else problems.push(item);
        }
      } else if (r && r.error) {
        problems.push({ name: '提交前命令', ok: false, out: r.error });
      }
    }
    return { problems, warnings };
  }

  // 结果面板：有阻断项时给「仍然提交」（PyCharm 也允许带警告提交）
  function showPreCheckResult(r) {
    return new Promise((resolve) => {
      const box = document.createElement('div');
      box.id = 'pcr-box';
      const item = (s) => '<div class="pcr-item ' + (s.ok ? 'ok' : 'bad') + '">'
        + '<div class="pcr-head"><span class="pcr-mark">' + (s.skipped ? IC.skip : s.ok ? IC.checkSm : IC.xSm) + '</span>'
        + '<span class="pcr-nm"></span></div>'
        + '<pre class="pcr-out"></pre></div>';
      box.innerHTML = `
        <div class="m-head">提交前检查${closeBtn('pcr-x')}</div>
        <div class="m-body">
          <div id="pcr-sum" class="pcr-sum"></div>
          <div id="pcr-list"></div>
        </div>
        <div class="m-foot">
          <span class="grow"></span>
          <button class="tb-btn m-cancel" id="pcr-no">取消提交</button>
          <button class="tb-btn m-ok" id="pcr-yes">仍然提交</button>
        </div>`;
      Modal.show(box);
      const list = box.querySelector('#pcr-list');
      const all = [...(r.problems || []), ...(r.warnings || [])];
      for (const s of all) {
        const d = document.createElement('div');
        d.innerHTML = item(s);
        d.querySelector('.pcr-nm').textContent = s.name;
        d.querySelector('.pcr-out').textContent = s.out || '';
        list.appendChild(d);
      }
      const bad = (r.problems || []).length;
      box.querySelector('#pcr-sum').textContent = bad
        ? bad + ' 项没通过 —— 可以修完再来，也可以「仍然提交」'
        : '全部通过' + ((r.warnings || []).length ? '（' + r.warnings.length + ' 条提示）' : '');
      const done = (v) => {
        Modal.hide();
        document.removeEventListener('keydown', onKey);
        resolve(v);
      };
      const onKey = (e) => { if (e.key === 'Escape') done(false); };
      document.addEventListener('keydown', onKey);
      box.querySelector('#pcr-x').onclick = () => done(false);
      box.querySelector('#pcr-no').onclick = () => done(false);
      box.querySelector('#pcr-yes').onclick = () => done(true);
    });
  }

  // Sign-off：追加到消息末尾（已有就不重复），用 getGitAuthMap 之外的 git config（与作者覆盖一致）
  async function appendSignoff(text) {
    // 用与本次提交相同的作者信息（PyCharm 的签名跟作者走）
    let name = '', email = '';
    if (authorOverride) { name = authorOverride.name; email = authorOverride.email; }
    else {
      const u = await gitSafe('getUserConfig', root);
      const cfg = (u && (u.config || u.user)) || u || {};
      name = cfg.name || ''; email = cfg.email || '';
    }
    if (!name || !email) return text;
    const line = 'Signed-off-by: ' + name + ' <' + email + '>';
    if (text.split('\n').some((l) => l.trim() === line)) return text;   // 重复勾选不加第二遍
    return text.replace(/\s+$/, '') + '\n\n' + line;
  }

  // ---------- 工具行（图标按钮：刷新 / 回滚 / 差异 / 提交 / 预览 ｜ 展开全部 / 收起全部 / 分组方式）----------
  function buildToolbar() {
    const bar = document.createElement('div');
    bar.className = 'git-cp-bar';
    const primary=document.querySelector('#panel-git .git-sync-primary');
    if(primary)bar.append(primary);
    const mk = (svg, title, fn, id, label) => {
      const b = document.createElement('button');
      b.className = 'vt-btn';
      b.innerHTML = svg;
      const text=document.createElement('span');text.textContent=label || title.split(/[（(：]/)[0].trim();b.append(text);
      b.setAttribute('aria-label',text.textContent);
      b.title = title;
      if (id) b.id = id;   // 从标题行挪过来的按钮保留原 id（dom 测试 / 快捷键按 id 找）
      b.onclick = fn;
      bar.appendChild(b);
      return b;
    };
    // ⚠ 这里**故意没有「提交」**：底部 footer 就是「提交 (I) / 提交并推送 (P)」，
    //   两个入口做同一件事只会让人犹豫按哪个（用户指出过"这个提交按钮多余了 下面就有"）。
    // ⚠ 也**没有「内嵌预览」**：340px 侧栏里 unified diff 每行都要折行、读不出结构，
    //   用户判定"一点用没有"；差异统一在编辑区看（点文件行 / 「差异」按钮）。
    mk(IC.refresh, '刷新 Git 状态 (Ctrl+R)', () => refresh({force:true}),null,'刷新状态');
    const roll = mk(IC.rollback, '回滚勾选的文件（放弃全部修改；未版本控制的文件会被删除）', () => rollbackChecked(),null,'放弃改动');
    const dif = mk(IC.diff, '显示勾选文件的差异（在编辑区打开）', () => diffChecked(),null,'查看差异');
    const sep = document.createElement('span');
    sep.className = 'tb-sep';
    sep.setAttribute('aria-hidden', 'true');
    bar.appendChild(sep);
    mk(IC.expandAll, '展开全部（目录与分节）', () => setAllCollapsed(false));
    mk(IC.collapseAll, '收起全部（目录与分节）', () => setAllCollapsed(true));
    // ⚠ 这里**故意没有独立的「分组方式」按钮**：它和下面 ⋯ 显示选项菜单里的「分组方式」是同一个功能
    //   （PyCharm 的工具栏也没有这个按钮 —— 分组方式在 Show Options Menu 里，外加 Ctrl+Alt+P）。
    //   用户原话："按钮外观乱搞 重复功能未删除"。
    // 仓库级操作（搁置 / 远程 / 日志）—— 原在标题行右侧挤着，见 IC 里那段说明。
    // ⚠ 追加在**最后**：dom 测试与自检步骤按索引取工具行按钮（[4]=预览 [6][7]=展开/分组），
    //   插在中间会把这些索引全打乱。
    const sep2 = document.createElement('span');
    sep2.className = 'tb-sep';
    sep2.setAttribute('aria-hidden', 'true');
    bar.appendChild(sep2);
    mk(IC.shelve, '搁置更改（Shelve）：暂存未提交改动并可恢复', () => openShelveDialog(), 'cd-shelve','搁置改动');
    mk(IC.remote, '远程仓库管理（remote / 认证）', () => openRemoteDialog(), 'cd-remote','远程设置');
    mk(IC.log, '提交历史（Alt+9 / Ctrl+5）', () => App.showTool('log'), 'cd-log');
    // M5 的「提交前检查 / 本次作者」都搬进了提交消息框那行的「⋯ 更多」菜单（见 openCommitMoreMenu）：
    // 一次性的设置不该和刷新/回滚这些高频操作抢位置。
    // 显示选项（PyCharm 提交窗口工具栏的 ⋯ Show Options Menu）：分组方式 / 忽略的文件。
    // ⚠ 追加在**最后**：自检按索引取前面的按钮（展开 [3] / 收起 [4] / 分组 [5]）。
    mk(IC.viewOpts, '显示选项：分组方式 / 忽略的文件', (e) => openViewOptionsMenu(e.currentTarget), 'cd-view-opts');
    // 方案 B1：高频 5 项（刷新 / 放弃 / 差异 / 历史 / 显示选项）直接放出，低频（展开/收起/搁置/远程）收进 ⋯。
    const tools = [...bar.querySelectorAll(':scope > .vt-btn')];
    tools.forEach((button, index) => { if (![0, 1, 2, 7, 8].includes(index)) button.hidden = true; });
    roll.classList.add('git-btn-danger');
    const more = document.createElement('button'); more.className = 'git-tools-more'; more.id = 'cd-tools-more';
    more.innerHTML = '<svg class="ic" viewBox="0 0 16 16"><circle class="fill" cx="3.5" cy="8" r=".95"/><circle class="fill" cx="8" cy="8" r=".95"/><circle class="fill" cx="12.5" cy="8" r=".95"/></svg>';
    more.title = '更多 Git 操作：展开 / 收起全部 · 搁置 · 远程设置'; more.setAttribute('aria-label', more.title); more.setAttribute('aria-haspopup', 'menu');
    more.onclick = () => {
      const operationRoot = root, epoch = rootGeneration;
      const toItem = (button) => ({
        label: button.textContent.trim(),
        title: button.title,
        icon: button.querySelector('svg.ic')?.outerHTML || '',
        disabled: button.disabled,
        danger: button === roll,
        run: () => { if (root === operationRoot && rootGeneration === epoch && bar.isConnected) button.click(); }
      });
      const groups = [
        [tools[3], tools[4]],
        [tools[5], tools[6]],
      ].map((g) => g.filter((b) => b && b.hidden)).filter((g) => g.length);
      const menuItems = [];
      groups.forEach((g, idx) => {
        if (idx > 0) menuItems.push({ sep: true });
        for (const button of g) menuItems.push(toItem(button));
      });
      menuItems.push({
        label: '忽略设置',
        title: '管理 .gitignore / 仅本机 / 全局忽略规则、大文件筛查与已跟踪文件',
        icon: IC.ignore,
        run: () => { if (root === operationRoot && rootGeneration === epoch && bar.isConnected) openIgnoreDialog(); },
      });
      openFloatMenu(more, menuItems);
    };
    bar.append(more);
    dif.id = 'cd-diff'; roll.id = 'cd-discard'; tools[0].id = 'cd-refresh';
    barBtns = { roll, dif };
    return bar;
  }

  // ---------- 分节（更改 / 未进行版本管理的文件）：标题行三态复选框 + 展开收起 ----------
  function renderSection(sec) {
    const wrap = document.createElement('div');
    const isCollapsed = !!secCollapsed[sec.key];
    wrap.className = 'git-sec-wrap' + (sec.readonly ? ' is-ro' : '') + (isCollapsed ? ' is-collapsed' : '');
    wrap.dataset.secKey = sec.key;
    const head = document.createElement('div');
    head.className = 'git-sec-title' + (sec.readonly ? ' ro' : '');
    const caret = document.createElement('span');
    caret.className = 'caret';
    caret.innerHTML = caretHtml(secCollapsed[sec.key]);
    const label = document.createElement('span');
    label.className = 'sec-name';
    label.textContent = sec.title;
    const countEl = document.createElement('span');
    countEl.className = 'sec-count';
    countEl.textContent = ' ' + sec.items.length + ' 个文件';
    head.appendChild(caret);
    // 只读分节（「已暂存」）：没有复选框 —— 里面的内容是 index 里已有的，M1 不替用户增删
    let ro = null;
    if (sec.readonly) {
      ro = document.createElement('span');
      ro.className = 'sec-ro';
      ro.textContent = '只读';
      ro.title = sec.roTip || '这些内容已经在 Git 暂存区（index）里，本次提交原样保留。';
    } else {
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.title = '勾选 / 取消「' + sec.title + '」下的全部文件';
      head.appendChild(cb);
      const files = sec.items.map((c) => c.file);
      registerCheckNode(cb, files);
      cb.onclick = (e) => e.stopPropagation();
      cb.onchange = () => setCheckedFiles(files, cb.checked);
      head.dataset.cb = '1';
    }
    head.appendChild(label);
    head.appendChild(countEl);
    if (ro) head.appendChild(ro);
    if (sec.note) {
      const nt = document.createElement('span');
      nt.className = 'sec-note';
      nt.textContent = sec.note;
      head.appendChild(nt);
    }
    head.title = sec.readonly ? (ro ? ro.title : sec.title) : '点击标题收起 / 展开此节';
    // 非活动变更列表的分节头：右键 = 设为活动列表 / 整节移回 Default
    if (sec.cl) {
      head.oncontextmenu = (e) => {
        e.preventDefault();
        e.stopPropagation();
        const menu = document.getElementById('ctx-menu');
        menu.innerHTML = '';
        const mk = (label, fn, danger) => {
          const d = document.createElement('div');
          d.className = 'ctx-item' + (danger ? ' danger' : '');
          d.textContent = label;
          d.onclick = () => { menu.classList.add('hidden'); fn(); };
          menu.appendChild(d);
        };
        mk('✓ 设为活动列表', () => clSetActive(sec.cl));
        mk('↩ 全部移回 Default', () => {
          const t = cls.lists.find((l) => l.id === sec.cl);
          if (t) { const ps = sec.items.map((c) => clPath(c.file)); t.files = t.files.filter((x) => ps.indexOf(x) < 0); }
          saveCls();
          render();
        });
        menu.classList.remove('hidden');
        const mw = menu.offsetWidth, mh = menu.offsetHeight;
        menu.style.left = Math.min(e.clientX, window.innerWidth - mw - 8) + 'px';
        menu.style.top = Math.min(e.clientY, window.innerHeight - mh - 8) + 'px';
      };
    }

    const body = document.createElement('div');
    body.className = 'git-sec-body';
    let populated = false;
    const populate = () => {
      if (populated) return;
      populated = true;
      body.appendChild(groupByDir
        ? renderDirTree(buildDirTree(sec.items), 1, sec.key, !!sec.readonly)
        : buildFlatList(sec.items, !!sec.readonly));
    };

    const toggle = () => {
      const now = body.style.display === 'none';
      if (now && !populated) {
        populate();
        updateCheckUI();
      }
      body.style.display = now ? '' : 'none';
      wrap.classList.toggle('is-collapsed', !now);
      caret.innerHTML = caretHtml(!now);
      secCollapsed[sec.key] = !now;
      saveSecCollapse(secCollapsed);
      syncSectionSplitLayout(wrap.parentElement);
      if (now && !groupByDir) applyFlatNameCol(body);
    };
    head.onclick = (e) => { if (e.target.type === 'checkbox') return; toggle(); };
    if (secCollapsed[sec.key]) {
      body.style.display = 'none';
    } else {
      populate();
    }
    wrap.appendChild(head);
    wrap.appendChild(body);
    return wrap;
  }

  function buildFlatList(items, ro = false) {
    const box = document.createElement('div');
    box.className = 'git-group-body';
    const frag = document.createDocumentFragment();
    for (const c of items.slice().sort((a, b) => a.file.localeCompare(b.file))) frag.appendChild(fileRow(c, 1, true, ro));
    box.appendChild(frag);
    return box;
  }

  // 三态节点：把节点与其下全部文件关联（文件勾选变化时反向刷新节点状态）
  function registerCheckNode(input, files) { checkNodes.push({ input, files }); }

  // 勾选一组文件（节点复选框用）：同步文件行复选框 + 全部节点三态
  function setCheckedFiles(files, on) {
    const set = new Set(files);
    for (const f of files) { if (on) checked.add(f); else checked.delete(f); }
    if (filesEl) {
      for (const el of filesEl.querySelectorAll('.cf-check')) {
        if (set.has(el.dataset.file)) el.checked = on;
      }
    }
    updateCheckUI();
  }

  // 展开 / 收起全部（目录行、分节、忽略节点一起，PyCharm「Expand / Collapse All」）
  // 走状态 + 重渲染而不是直接改 DOM：忽略节点展开时还要触发懒加载
  function setAllCollapsed(collapsed) {
    if (!filesEl) return;
    for (const k of ['changes', 'untracked', 'ignored']) secCollapsed[k] = collapsed;
    saveSecCollapse(secCollapsed);
    dirAllCollapsed = collapsed;
    for (const k of Object.keys(dirCollapsed)) delete dirCollapsed[k]; // 清掉逐个覆盖，统一跟随全局
    saveUiPrefs();
    render();
  }

  // 变更文件分节：更改（= 活动变更列表）/ 其它变更列表（只读）/ 未跟踪 / 已暂存（只读）
  // M1 的语义：*可勾选的只有「活动列表里的文件」*；「已暂存」与「其它列表」都只展示。
  function fileSections() {
    const changes = [], untracked = [], staged = [], other = new Map();
    for (const c of state.changed) {
      if (c.inIndexOnly) { staged.push(c); continue; }   // 整份已在 index → 只读展示，本次提交不带它
      const lid = clListOf(c.file);
      if (lid !== cls.active) {
        if (!other.has(lid)) other.set(lid, []);
        other.get(lid).push(c);
        continue;
      }
      if (c.status === 'added') untracked.push(c);
      else changes.push(c);
    }
    const out = [];
    out.push({ key: 'changes', title: '更改', items: changes,
      note: cls.active !== 'default' ? '列表：' + clNameOf(cls.active) : '' });
    for (const [lid, items] of other) {
      out.push({ key: 'cl:' + lid, title: clNameOf(lid), items, readonly: true, cl: lid, note: '非活动列表',
        roTip: '这个变更列表不是活动列表，本次提交不包含它 —— 右键本节可「设为活动列表」' });
    }
    out.push({ key: 'untracked', title: '未进行版本管理的文件', items: untracked });
    out.push({ key: 'staged', title: '已暂存（外部）', items: staged, readonly: true });
    return out.filter((s) => s.items.length);
  }

  // 大节（变更 / 未版本控制的文件）收起状态：用户偏好，全局持久化
  const GIT_SEC_KEY = 'myide-git-sec-collapse';
  function loadSecCollapse() {
    try { return JSON.parse(localStorage.getItem(GIT_SEC_KEY) || '{}'); } catch { return {}; }
  }
  function saveSecCollapse(map) {
    try { localStorage.setItem(GIT_SEC_KEY, JSON.stringify(map)); } catch {}
  }
  const secCollapsed = loadSecCollapse();

  // 分节高度权重（VS Code 式可拖拽手风琴分栏）：收起节贴底占 1 行，展开节按权重分摊剩余高度并各自独立滚动
  const GIT_SEC_WEIGHTS_KEY = 'myide-git-sec-weights';
  const DEFAULT_SEC_WEIGHTS = { changes: 1.2, untracked: 1, staged: 0.8, ignored: 0.7 };
  function loadSecWeights() {
    try {
      const parsed = JSON.parse(localStorage.getItem(GIT_SEC_WEIGHTS_KEY) || '{}');
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch { return {}; }
  }
  function saveSecWeights(map) {
    try { localStorage.setItem(GIT_SEC_WEIGHTS_KEY, JSON.stringify(map)); } catch {}
  }
  const secWeights = loadSecWeights();
  function secWeightOf(key) {
    const v = Number(secWeights[key]);
    if (Number.isFinite(v) && v >= 0.15 && v <= 20) return v;
    return DEFAULT_SEC_WEIGHTS[key] || 1;
  }

  // 同步 #commit-list 的手风琴分栏布局与可拖拽分割线
  function syncSectionSplitLayout(list) {
    if (!list) return;
    for (const old of [...list.querySelectorAll(':scope > .git-sec-sash')]) old.remove();
    const wraps = [...list.querySelectorAll(':scope > .git-sec-wrap')];
    if (!wraps.length) {
      list.classList.remove('has-split-secs');
      return;
    }
    list.classList.add('has-split-secs');
    const isOpen = (w) => !w.classList.contains('is-collapsed');
    wraps.forEach((w) => {
      const key = w.dataset.secKey || '';
      w.style.flex = isOpen(w) ? `${secWeightOf(key)} 1 0px` : '0 0 auto';
    });
    for (let idx = 1; idx < wraps.length; idx++) {
      const hasAboveOpen = wraps.slice(0, idx).some(isOpen);
      const hasBelowOpen = wraps.slice(idx).some(isOpen);
      const canResize = hasAboveOpen && hasBelowOpen;
      const sash = document.createElement('div');
      sash.className = 'git-sec-sash' + (canResize ? ' resizable' : '');
      sash.dataset.sashIndex = String(idx);
      if (canResize) {
        sash.setAttribute('role', 'separator');
        sash.setAttribute('aria-orientation', 'horizontal');
        sash.title = '上下拖动调整分节高度，双击恢复均分';
        sash.ondblclick = () => {
          wraps.forEach((w) => {
            if (isOpen(w) && w.dataset.secKey) secWeights[w.dataset.secKey] = 1;
          });
          saveSecWeights(secWeights);
          syncSectionSplitLayout(list);
        };
        sash.onmousedown = (e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          const above = [...wraps.slice(0, idx)].reverse().find(isOpen);
          const below = wraps.slice(idx).find(isOpen);
          if (!above || !below) return;
          const keyA = above.dataset.secKey || ('sec-' + idx + 'a');
          const keyB = below.dataset.secKey || ('sec-' + idx + 'b');
          const startY = e.clientY;
          const rectA = above.getBoundingClientRect().height;
          const rectB = below.getBoundingClientRect().height;
          const total = rectA + rectB;
          if (total <= 0) return;
          const sumWeight = secWeightOf(keyA) + secWeightOf(keyB);
          const minH = Math.min(72, Math.floor(total / 2));
          sash.classList.add('dragging');
          document.body.style.cursor = 'row-resize';
          const onMove = (ev) => {
            const dy = ev.clientY - startY;
            const nextA = Math.max(minH, Math.min(total - minH, rectA + dy));
            const nextB = total - nextA;
            secWeights[keyA] = Math.max(0.15, sumWeight * (nextA / total));
            secWeights[keyB] = Math.max(0.15, sumWeight * (nextB / total));
            above.style.flex = `${secWeights[keyA]} 1 0px`;
            below.style.flex = `${secWeights[keyB]} 1 0px`;
          };
          const onUp = () => {
            sash.classList.remove('dragging');
            document.body.style.cursor = '';
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
            saveSecWeights(secWeights);
          };
          window.addEventListener('mousemove', onMove);
          window.addEventListener('mouseup', onUp);
        };
      }
      list.insertBefore(sash, wraps[idx]);
    }
  }

  // ---------- 视图偏好：分组方式（按目录 / 平铺）· 内嵌预览开关 · 目录展开状态 ----------
  const GIT_UI_KEY = 'myide-git-ui';
  function loadUiPrefs() {
    try { return JSON.parse(localStorage.getItem(GIT_UI_KEY) || '{}') || {}; } catch { return {}; }
  }
  const uiPrefs = loadUiPrefs();
  let groupByDir = uiPrefs.groupByDir !== false;  // 默认按目录（PyCharm 默认视图）
  // 「忽略的文件」节点是否**显示**（默认显示）。⚠ 它必须是**真开关**：关掉 = 从列表里彻底移除，
  //   不是把节点折叠起来（用户 2026-09-27："这里的隐藏只是折叠 并不是真正的隐藏"）。
  let showIgnored = uiPrefs.showIgnored !== false;
  const dirCollapsed = uiPrefs.dirCollapsed || {}; // '节key/depth/name' → 用户显式覆盖
  let dirAllCollapsed = !!uiPrefs.dirAllCollapsed;  // 「收起全部」的兜底（未被单独点过的目录跟随它）
  function saveUiPrefs() {
    try {
      localStorage.setItem(GIT_UI_KEY, JSON.stringify({ groupByDir, showIgnored, dirCollapsed, dirAllCollapsed, signoff }));
    } catch {}
  }
  // M5：Sign-off（DCO）—— 与视图偏好同一个键，但它影响提交内容，所以单独取名
  let signoff = !!uiPrefs.signoff;

  // ---------- 提交消息历史（全局，PyCharm「Recent Messages」语义）+ 草稿（按项目）----------
  const MSG_HIST_KEY = 'myide-commit-msgs';
  function loadMsgHistory() {
    try {
      const a = JSON.parse(localStorage.getItem(MSG_HIST_KEY) || '[]');
      return Array.isArray(a) ? a : [];
    } catch { return []; }
  }
  function pushMsgHistory(text) {
    const list = [text, ...loadMsgHistory().filter((m) => m !== text)].slice(0, 20);
    try { localStorage.setItem(MSG_HIST_KEY, JSON.stringify(list)); } catch {}
  }
  const draftKeyOf = (dir) => 'myide-commit-draft:' + (dir || '');
  function loadDraftFor(dir) { try { return localStorage.getItem(draftKeyOf(dir)) || ''; } catch { return ''; } }
  function saveDraftFor(dir, v) {
    try { if (v) localStorage.setItem(draftKeyOf(dir), v); else localStorage.removeItem(draftKeyOf(dir)); } catch {}
  }
  function loadDraft() { return loadDraftFor(root); }
  function saveDraft(v) { saveDraftFor(root, v); }
  let draftTimer = null; // 输入防抖，避免每敲一个字写一次 localStorage
  function scheduleDraftSave(v) {
    if (draftTimer) clearTimeout(draftTimer);
    draftTimer = setTimeout(() => { draftTimer = null; saveDraft(v); }, 500);
  }
  let amendBackup = null;  // 勾 amend 之前的草稿（取消勾选要还回去）
  let lastDraft = '';      // 当前草稿镜像（切项目时判断能否安全覆盖输入框）

  // 节点三态复选框注册表：[{input, files[]}]（分节标题行 / 目录行）
  let checkNodes = [];
  let barBtns = null;      // 工具行按钮引用（勾选变化时联动禁用态）
  let ignoredFiles = null; // 「忽略的文件」节点数据（null = 还没加载过）
  let ignoredTruncated = false; // 遍历是否被上限截断
  let ignoredAll = new Set(); // 忽略文件路径集合（勾选集合的成员判定要用）
  let ignoredLoading = false;

  // 工具行图标（统一 16px 内联 SVG，与工具条/标题栏同一套观感）
  const IC = {
    refresh: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M13 8a5 5 0 1 1-1.6-3.7M13 3.2v3.2H9.8"/></svg>',
    // 回滚（放弃修改）：**箭头折回一条竖线**。原来和"刷新"是两个镜像的圆弧箭头，
    //   在一行里根本分不清谁是谁（截图里那两个圈就是这个毛病）。
    rollback: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.6 3.4v9.2"/><path d="M12.6 8H6.4M9.4 4.8 6.2 8l3.2 3.2"/></svg>',
    diff: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.6 8h10.8M9.6 5l3 3-3 3M6.4 5l-3 3 3 3"/></svg>',
    commit: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.6v6.4M5.2 6.2 8 9l2.8-2.8M3 12.4h10"/></svg>',
    eye: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.4 8s2.2-3.4 5.6-3.4S13.6 8 13.6 8s-2.2 3.4-5.6 3.4S2.4 8 2.4 8Z"/><circle cx="8" cy="8" r="1.5"/></svg>',
    // 展开 / 收起：**双箭头**朝外 / 朝内（VS Code、IntelliJ 的通用写法）。
    // ⚠ 原来用 + / − —— 那个形状在工具行里读起来是"新建 / 删除"或"放大 / 缩小"，
    //   完全不像"缩进层级展开"（用户直接问"+ - 怎么能代表缩进展开"）。
    // 现在统一取 icons.js 里那一份：项目树 / 大纲 / 搜索面板 / 这里共用同一条路径，
    // 避免再出现「四个面板四个画法」。改形状只改 icons.js。
    expandAll: (window.Icons || {}).expandAll || '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M5 8h6" opacity=".55"/><path d="M5.6 6.1 8 3.7l2.4 2.4"/><path d="M5.6 9.9 8 12.3l2.4-2.4"/></svg>',
    collapseAll: (window.Icons || {}).collapseAll || '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M5 8h6" opacity=".55"/><path d="M5.6 3.7 8 6.1l2.4-2.4"/><path d="M5.6 12.3 8 9.9l2.4 2.4"/></svg>',
    // 这三个原来在标题行右侧。标题行 340px 放不下（标题 + 分支 + ahead/behind + 修改数 + 拉取/推送
    // 已经 310px 左右），多一个就整行换行 → 标题行比标签栏高一截、底线对不齐。
    // 移到工具行：它们本来就是"仓库级操作"，和刷新/回滚/差异同层。
    shelve: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="2.6" y="3.4" width="10.8" height="3" rx="1"/><path d="M3.6 6.4v5.6a1 1 0 0 0 1 1h6.8a1 1 0 0 0 1-1V6.4M6.6 9h2.8"/></svg>',
    remote: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M6.4 9.6a2.6 2.6 0 0 0 3.9.3l1.9-1.9a2.6 2.6 0 0 0-3.7-3.7l-1.1 1.1"/><path d="M9.6 6.4a2.6 2.6 0 0 0-3.9-.3L3.8 8a2.6 2.6 0 0 0 3.7 3.7l1.1-1.1"/></svg>',
    ignore: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.5"/><path d="M4.2 4.2l7.6 7.6"/></svg>',
    log: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.6"/><path d="M8 4.8V8l2.2 1.4"/></svg>',
    // 分支图标：与状态栏 (#sb-branch) 用同一枚 SVG。⚠ 别用字符 '⎇' ——
    // Windows 默认字体没有这个字形，会 fallback 成 '⌥' 之类完全不相干的符号（状态栏踩过）。
    branch: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><circle cx="4.6" cy="4" r="1.6"/><circle cx="4.6" cy="12" r="1.6"/><circle cx="11.4" cy="7.4" r="1.6"/><path d="M4.6 5.6v4.8M6.2 5.2h3.4a1.8 1.8 0 0 1 1.8 1.8v.4"/></svg>',
    // 显示选项（工具行末尾的 Show Options Menu）：**眼睛 + 右下角小箭头**。
    //   ⚠ 原来是三个点 —— 三点在工具栏里的通用含义是"更多操作"，而 PyCharm 这里根本不是三点，
    //     是"眼睛 + 下拉箭头"（眼睛 = 显示什么，小箭头 = 这是个菜单）。
    //     用户拿 PyCharm 截图问"咱们还是三个点？"，就是这一处。
    //   ⚠ 眼睛要整体偏左上，把右下角让给箭头；两者不能重叠（16px 下会糊成一团）。
    viewOpts: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M1.4 6.6s2.2-3.3 5.5-3.3S12.4 6.6 12.4 6.6s-2.2 3.3-5.5 3.3S1.4 6.6 1.4 6.6Z"/><circle cx="6.9" cy="6.6" r="1.5"/><path d="M11.5 11.3l1.6 1.8 1.6-1.8"/></svg>',
    // M5：提交前检查 = 对勾（用在「⋯ 更多」菜单里的图标位）
    check: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.6 8.6l3.4 3.4 7.4-8"/></svg>',
    checkSm: '<svg class="ic" style="width:12px;height:12px;display:inline-block;vertical-align:-2px" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.6 8.6l3.4 3.4 7.4-8"/></svg>',
    user: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="5.6" r="2.6"/><path d="M3.2 13.4c0-2.6 2.1-4.2 4.8-4.2s4.8 1.6 4.8 4.2"/></svg>',
    close: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>',
    xSm: '<svg class="ic" style="width:12px;height:12px;display:inline-block;vertical-align:-2px" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>',
    skip: '<svg class="ic" style="width:12px;height:12px;display:inline-block;vertical-align:-2px" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 8h8"/></svg>',
    plus: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.5v9M3.5 8h9"/></svg>',
    minus: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8h9"/></svg>',
    up: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 12.5V3.5M4.5 7L8 3.5 11.5 7"/></svg>',
    down: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.5v9M4.5 9L8 12.5 11.5 9"/></svg>',
    warn: '<svg class="ic" style="width:13px;height:13px;display:inline-block;vertical-align:-2px" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.4L14 13.2H2L8 2.4z"/><path d="M8 6.5v3"/><circle cx="8" cy="11.2" r=".6" class="fill"/></svg>',
    warnSm: '<svg class="ic" style="width:12px;height:12px;display:inline-block;vertical-align:-2px" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.4L14 13.2H2L8 2.4z"/><path d="M8 6.5v3"/><circle cx="8" cy="11.2" r=".6" class="fill"/></svg>',
    save: '<svg class="ic" style="width:13px;height:13px;display:inline-block;vertical-align:-2px" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 2.8h8.2L13.2 4.8v8.4H3z"/><path d="M5.2 2.8v3.4h5V2.8M5.2 13.2V9.4h5.6v3.8"/></svg>',
    trash: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4.5h10M6 4.5V3h4v1.5M5 4.5l.6 8.5h4.8l.6-8.5"/></svg>',
    tag: '<svg class="ic" style="width:13px;height:13px;display:inline-block;vertical-align:-2px" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 8.5V3.5a1 1 0 0 1 1-1h5l5 5-5 5-5-5z"/><circle cx="5.8" cy="5.8" r=".8" class="fill"/></svg>',
    remoteBr: '<svg class="ic" style="width:12px;height:12px;display:inline-block;vertical-align:-2px" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 11.5h7.2a2.5 2.5 0 0 0 .4-4.9A3.5 3.5 0 0 0 5.3 6a2.7 2.7 0 0 0-.8 5.5z"/></svg>',
    more: '<svg class="ic" style="width:13px;height:13px;display:inline-block;vertical-align:-2px" viewBox="0 0 16 16" aria-hidden="true"><circle cx="3.5" cy="8" r=".8" class="fill"/><circle cx="8" cy="8" r=".8" class="fill"/><circle cx="12.5" cy="8" r=".8" class="fill"/></svg>',
    chevDown: '<svg class="ic" style="width:11px;height:11px;display:inline-block;vertical-align:-1px" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.4 6.2 8 9.8l3.6-3.6"/></svg>',
    chevRight: '<svg class="ic" style="width:11px;height:11px;display:inline-block;vertical-align:-1px" viewBox="0 0 16 16" aria-hidden="true"><path d="M6.2 4.4 9.8 8l-3.6 3.6"/></svg>',
    revertSm: '<svg class="ic" style="width:12px;height:12px;display:inline-block;vertical-align:-2px" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.6 3.4v9.2"/><path d="M12.6 8H6.4M9.4 4.8 6.2 8l3.2 3.2"/></svg>',
    clean: '<svg class="ic git-empty-ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8.5 12.3l2.3 2.3 4.8-5"/></svg>',
  };
  const closeBtn = (id) => `<button type="button" class="x" id="${id}" aria-label="关闭">${IC.close}</button>`;
  const caretHtml = (collapsed) => (collapsed ? IC.chevRight : IC.chevDown) + '<span class="sr-only">' + (collapsed ? '▸' : '▾') + '</span>';

  // 文件路径 → 目录树（PyCharm 提交窗口式嵌套）
  function buildDirTree(items) {
    const root = { dirs: new Map(), files: [] };
    for (const c of items) {
      const segs = c.file.split(/[\\/]/);
      let node = root;
      for (let i = 0; i < segs.length - 1; i++) {
        if (!node.dirs.has(segs[i])) node.dirs.set(segs[i], { dirs: new Map(), files: [] });
        node = node.dirs.get(segs[i]);
      }
      node.files.push(c);
    }
    return root;
  }

  // 递归渲染目录树：目录行（三态复选框 + 名称 + 计数）+ 文件行，按深度缩进
  // ⚡ 收起状态的目录不预建子节点 DOM，首次展开时再懒构建
  function renderDirTree(node, depth, secKey, ro = false) {
    const box = document.createElement('div');
    box.className = 'git-group-body';
    const frag = document.createDocumentFragment();
    const names = [...node.dirs.keys()].sort((a, b) => a.localeCompare(b));
    for (const name of names) {
      const child = node.dirs.get(name);
      const files = collectFiles(child);
      const count = files.length;
      const pathKey = secKey + '/' + depth + '/' + name;
      const gTitle = document.createElement('div');
      gTitle.className = 'git-group';
      gTitle.style.paddingLeft = (10 + depth * TREE_INDENT) + 'px';
      const caret = document.createElement('span');
      caret.className = 'caret';
      const nm = document.createElement('span');
      nm.className = 'g-name';
      nm.textContent = name;
      const ct = document.createElement('span');
      ct.className = 'g-count';
      ct.textContent = count + ' 个文件';
      gTitle.appendChild(caret);
      // 只读分节的目录行同样不给复选框
      let cb = null;
      if (ro) {
        const lk = document.createElement('span');
        lk.className = 'cf-lock';
        lk.setAttribute('aria-hidden', 'true');
        gTitle.appendChild(lk);
      } else {
        cb = document.createElement('input');
        cb.type = 'checkbox';
        gTitle.appendChild(cb);
      }
      gTitle.appendChild(nm);
      gTitle.appendChild(ct);
      gTitle.title = '点击收起 / 展开 ' + name;

      const collapsed = dirCollapsed[pathKey] !== undefined ? !!dirCollapsed[pathKey] : dirAllCollapsed;
      let gBody = null;
      let bodyBuilt = false;
      if (collapsed) {
        gBody = document.createElement('div');
        gBody.className = 'git-group-body';
        gBody.style.display = 'none';
      } else {
        gBody = renderDirTree(child, depth + 1, secKey, ro);
        bodyBuilt = true;
      }
      if (cb) {
        registerCheckNode(cb, files);
        cb.title = '勾选 / 取消 ' + name + ' 下的全部文件（' + files.length + '）';
        cb.onclick = (e) => e.stopPropagation();
        cb.onchange = () => setCheckedFiles(files, cb.checked);
      }

      caret.innerHTML = caretHtml(collapsed);
      gTitle.onclick = (e) => {
        if (cb && e.target === cb) return;
        const col = gBody.style.display === 'none';
        if (col && !bodyBuilt) {
          bodyBuilt = true;
          const built = renderDirTree(child, depth + 1, secKey, ro);
          while (built.firstChild) gBody.appendChild(built.firstChild);
          updateCheckUI();
        }
        gBody.style.display = col ? '' : 'none';
        caret.innerHTML = caretHtml(!col);
        dirCollapsed[pathKey] = !col;
        saveUiPrefs();
      };
      frag.appendChild(gTitle);
      frag.appendChild(gBody);
    }
    for (const c of node.files.sort((a, b) => a.file.localeCompare(b.file))) {
      frag.appendChild(fileRow(c, depth, false, ro));
    }
    box.appendChild(frag);
    return box;
  }

  // 目录子树里的全部文件（节点复选框作用范围）
  function collectFiles(node) {
    const out = node.files.map((c) => c.file);
    for (const d of node.dirs.values()) out.push(...collectFiles(d));
    return out;
  }

  function treeCount(node) {
    let n = node.files.length;
    for (const d of node.dirs.values()) n += treeCount(d);
    return n;
  }

  // 单个变更文件行：勾选框 + 状态徽章 + （平铺视图下）父目录 + 文件名 + 悬停回滚
  // ro=true（只读分节，如「已暂存」）：不给勾选框、不给回滚按钮 —— 只展示、不动作
  // 平铺视图里的路径前缀：首段 + … + 末段（`项目/…/数字人/`）。
  // 完整路径在 340px 面板里会把文件名挤到屏幕外，而中间那几层对"这是哪个文件"没帮助
  //（IDEA 的 breadcrumb、VS Code 的路径显示都是这么压的）。
  function shortDir(parent) {
    if (!parent) return '';
    const segs = String(parent).split(/[\\/]+/).filter(Boolean);
    if (!segs.length) return '';
    if (segs.length === 1) return segs[0] + '/';
    return segs[0] + '/…/' + segs[segs.length - 1] + '/';
  }

  // 树形每级缩进步长。⚠ 原来是 14px，用户 2026-09-24 说"层级一直看不出来" → 定为 20px。
  //   行的基准 10 与分节标题的左内边距（10px）一致 —— 这样「分节标题 → 它下一级」
  //   正好是 20px（实测 16 会多出 6px，整条阶梯就不齐了）。平铺的文件行同样是这一级（10+20）。
  const TREE_INDENT = 20;

  // 平铺视图的名字列宽 = **这一列表里最长名字的自然宽度**（封顶行宽的 46%）。
  // ⚡ 先用纯字符估算挑出最宽的前 8 个候选，再仅对这 8 个做 Range 实测，避免 3500+ 次强制重排。
  function applyFlatNameCol(scopeEl) {
    const nms = [...(scopeEl || document).querySelectorAll('.git-file.flat .nm')];
    if (!nms.length) return;
    const host = nms[0].closest('.git-group-body') || scopeEl;
    const avail = ((host && host.getBoundingClientRect().width) || 320) * 0.46;
    const cap = Math.max(80, avail);
    const estWidth = (str) => {
      let tw = 0;
      for (const ch of String(str)) tw += /[\u3000-\u9fff\uff00-\uffef]/.test(ch) ? 12 : 6.6;
      return tw;
    };
    const candidates = [];
    for (const el of nms) {
      const tn = [...el.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim());
      if (!tn) { el.style.flexBasis = ''; continue; }
      const est = estWidth(tn.textContent);
      candidates.push({ el, tn, est });
    }
    if (!candidates.length) return;
    candidates.sort((a, b) => b.est - a.est);
    let w = 0;
    const sample = candidates.slice(0, 8);
    for (const item of sample) {
      let tw = 0;
      try {
        const r = document.createRange();
        r.setStart(item.tn, 0);
        r.setEnd(item.tn, item.tn.textContent.length);
        if (typeof r.getBoundingClientRect === 'function') {
          const rect = r.getBoundingClientRect();
          tw = (rect && rect.width) || 0;
        }
      } catch { tw = 0; }
      if (!tw) tw = item.est;
      w = Math.max(w, tw);
    }
    const px = Math.min(Math.ceil(w) + 2, cap);
    const basis = px + 'px';
    for (const item of candidates) item.el.style.flexBasis = basis;
  }

  // 平铺视图是否保留「父目录列」：只看**整份变更列表**里有没有带目录的文件
  //（顶层文件也要留这一列，否则它的名字会比别人靠左一整列）
  function flatNeedsDirCol() {
    const all = (state && state.changed) || [];
    return all.some((x) => /[\\/]/.test(x.file));
  }

  // ⚠ 缩进的铁律：**只有 depth 决定左边距**（目录行与文件行用同一个公式），
  //   列结构靠固定宽度的占位元素对齐：
  //     目录行 = [缩进][caret 10][gap][复选框 13][gap][空占位 22][gap][名字]…
  //     文件行 = [缩进][空占位 10][gap][复选框 13][gap][徽章 22][gap][名字]
  //   这样"同层的目录名与文件名对齐、子级正好比父级多一级"。
  //   以前文件行少一个 caret 占位、又没有徽章占位，结果**子文件的复选框和父目录的复选框在同一列**，
  //   层级完全看不出来（用户截图："文件和文件夹缩进一样"）。
  // ⚡ 文件列表统一事件委托：3500+ 变更文件不再每行分配 5 个事件闭包
  function showFileCtxMenu(e, f, meta) {
    const { c, ro, isIgnoredRow, isUntracked, operationRoot, epoch } = meta;
    const valid = () => root === operationRoot && rootGeneration === epoch && f.isConnected && allowMutation();
    e.preventDefault();
    e.stopPropagation();
    const menu = document.getElementById('ctx-menu');
    menu.innerHTML = '';
    const mk = (label, fn, danger) => {
      const d = document.createElement('div');
      d.className = 'ctx-item' + (danger ? ' danger' : '');
      d.textContent = label;
      d.onclick = () => { menu.classList.add('hidden'); fn(); };
      menu.appendChild(d);
    };
    mk('🔍 查看差异', () => {
      if (filesEl) filesEl.querySelectorAll('.git-file.sel').forEach((x) => x.classList.remove('sel'));
      f.classList.add('sel');
      showFileDiff(c);
    });
    if (c.status !== 'deleted' && c.status !== '*deleted') mk('📂 打开文件', () => {
      cancelDiff();
      if (root) Viewer.openFile(root + (root.includes('\\') ? '\\' : '/') + c.file);
    });
    mk('📋 复制完整路径', () => {
      if (root) MI.copyText(root + (root.includes('\\') ? '\\' : '/') + c.file);
    });
    mk('🕘 显示历史', () => { if (window.GitLog && GitLog.showFileHistory) GitLog.showFileHistory(root + (root.includes('\\') ? '\\' : '/') + c.file); });
    if (!isIgnoredRow && !ro) mk('📁 移入变更列表…（当前：' + clNameOf(clListOf(c.file)) + '）', () => openChangelistDialog(c.file));
    if (isIgnoredRow) {
      mk('✅ 不再忽略（从 .gitignore 移除）', async () => {
        const r = await gitSafe('removeFromGitignore', root, c.file);
        if (r.ok) { invalidateIgnored(); refresh(); }
        else MI.toast('移除失败: ' + r.error, 'err');
      });
    } else if (!ro) {
      mk('🚫 添加到 .gitignore', async () => {
        const r = await gitSafe('addToGitignore', root, c.file);
        if (r.ok) { invalidateIgnored(); refresh(); }
        else MI.toast('添加失败: ' + r.error, 'err');
      });
    }
    if (!isIgnoredRow && !ro) mk('🗄 搁置此更改（Shelve）', () => openShelveDialog(c.file));
    if (!isIgnoredRow && !ro) mk(isUntracked ? '🗑 删除文件' : '↺ 回滚（放弃修改）', async () => {
      const tip = isUntracked ? `确定删除未版本控制文件「${c.file}」吗？` : `确定放弃「${c.file}」的所有修改吗？此操作不可恢复。`;
      const yes = await Modal.confirm(isUntracked ? '删除文件' : '放弃修改', tip);
      if (!yes || !valid()) return;
      const r = await window.myIDE.git.discard(operationRoot, c.file);
      if (r.ok) refresh();
      else MI.toast('操作失败: ' + r.error, 'err');
    }, true);
    menu.classList.remove('hidden');
    const mw = menu.offsetWidth, mh = menu.offsetHeight;
    menu.style.left = Math.min(e.clientX, window.innerWidth - mw - 8) + 'px';
    menu.style.top = Math.min(e.clientY, window.innerHeight - mh - 8) + 'px';
  }

  function bindFileListEvents(list) {
    list.addEventListener('contextmenu', (e) => {
      const f = e.target.closest?.('.git-file');
      if (f && f._gitMeta) showFileCtxMenu(e, f, f._gitMeta);
    });
    list.addEventListener('click', async (e) => {
      const f = e.target.closest?.('.git-file');
      if (!f || !f._gitMeta) return;
      const meta = f._gitMeta;
      const revBtn = e.target.closest?.('.git-revert');
      if (revBtn) {
        e.stopPropagation();
        const { c, isUntracked, operationRoot, epoch } = meta;
        const valid = () => root === operationRoot && rootGeneration === epoch && f.isConnected && allowMutation();
        const tip = isUntracked ? `确定删除未版本控制文件「${c.file}」吗？` : `确定放弃「${c.file}」的所有修改吗？此操作不可恢复。`;
        const yes = await Modal.confirm(isUntracked ? '删除文件' : '放弃修改', tip);
        if (!yes || !valid()) return;
        const r = await window.myIDE.git.discard(operationRoot, c.file);
        if (r.ok) refresh();
        else MI.toast('操作失败: ' + r.error, 'err');
        return;
      }
      if (e.target.type === 'checkbox') return;
      if (filesEl) filesEl.querySelectorAll('.git-file.sel').forEach((x) => x.classList.remove('sel'));
      f.classList.add('sel');
      showFileDiff(meta.c);
    });
    list.addEventListener('dblclick', (e) => {
      const f = e.target.closest?.('.git-file');
      if (!f || !f._gitMeta) return;
      if (e.target.type === 'checkbox' || e.target.closest?.('.git-revert')) return;
      const { c } = f._gitMeta;
      if (c.status === 'deleted' || c.status === '*deleted') {
        showFileDiff(c);
        return;
      }
      cancelDiff();
      if (root) Viewer.openFile(root + (root.includes('\\') ? '\\' : '/') + c.file);
    });
    list.addEventListener('change', (e) => {
      if (!e.target?.classList?.contains('cf-check')) return;
      const f = e.target.closest?.('.git-file');
      const file = f?._gitMeta?.c?.file || e.target.dataset.file;
      if (!file) return;
      if (e.target.checked) checked.add(file);
      else checked.delete(file);
      updateCheckUI(true);
    });
  }

  function fileRow(c, depth = 0, flat = false, ro = false) {
    ro=ro||!statusComplete();
    const operationRoot=root,epoch=rootGeneration;
    const f = document.createElement('div');
    f.className = 'git-file' + (ro ? ' ro' : '');
    f.dataset.file = c.file;
    f.style.paddingLeft = (10 + depth * TREE_INDENT) + 'px';
    const parts = c.file.split(/[\\/]/);
    const base = parts.pop();
    const parent = parts.join('/');
    const isUntracked = c.status === 'added';
    const isIgnoredRow = c.status === 'ignored' || c.status === 'ignoredDir';
    // 徽章只显示单字母（PyCharm 式）：完整状态文案进 tooltip —— 每行重复「已删除（已暂存）」会把列表刷成一片文字
    const LETTER = { added: 'A', '*added': 'A', modified: 'M', '*modified': 'M', deleted: 'D', '*deleted': 'D', absent: '?' };
    const letter = isIgnoredRow ? '?' : (isUntracked ? '?' : (LETTER[c.status] || 'M'));
    const isStaged = !isIgnoredRow && c.status.charAt(0) === '*';
    const shown = isIgnoredRow && c.status === 'ignoredDir' ? base + '/' : base;
    const showDir = flat && flatNeedsDirCol();
    if (flat) f.classList.add('flat');
    f.innerHTML = '<span class="caret-spacer" aria-hidden="true"></span>' +
      (ro ? '<span class="cf-lock" aria-hidden="true" title="已在 Git 暂存区：只展示，不做增删"></span>'
                      : `<input type="checkbox" class="cf-check" data-file="${esc(c.file)}"${checked.has(c.file) ? ' checked' : ''}>`) +
      `<span class="badge ${c.status}${isStaged ? ' staged' : ''}" title="${esc(c.label)}">${letter}</span>` +
      `<span class="nm" title="${esc(c.file)}">${esc(shown)}</span>` +
      (showDir ? `<span class="dir" title="${esc(parent)}">${parent ? esc(shortDir(parent)) : ''}</span>` : '') +
      (isIgnoredRow || ro ? '' : `<span class="git-revert" title="${isUntracked ? '删除该文件' : '放弃该文件的修改'}">${IC.revertSm}</span>`);
    f.title = ro
      ? c.label + ' · 已在 Git 暂存区（index）：本次提交不会带走它，也不会把它 unstage'
      : c.label + ' · 点击在编辑区查看差异' +
        ' · 双击' + (c.status === 'deleted' || c.status === '*deleted' ? '查看被删内容' : '打开文件') + ' · 右键更多操作';
    f._gitMeta = { c, ro, isIgnoredRow, isUntracked, operationRoot, epoch };
    return f;
  }

  // ---------- 提交 ----------
  let committing = false;
  async function doCommit(pushAfter, pushOpts, opts) {
    if (!root || committing || !allowMutation()) return;
    const operationRoot=root,epoch=rootGeneration;
    const files = [...checked];
    if (!files.length) { MI.toast('请至少勾选一个文件', 'err'); return; }
    const msgEl = document.getElementById('commit-msg');
    const text = (msgEl ? msgEl.value : '').trim();
    if (!text) { MI.toast('请填写提交消息', 'err'); focusMessage(); return; }
    const amendEl = document.getElementById('commit-amend');
    const amend = !!(amendEl && amendEl.checked);
    // M5：提交前检查。**有阻断项才打断**（弹结果面板）；只有提示时不拦，避免每次提交都点一次弹窗
    if (!(opts && opts.skipChecks) && preCfg.enabled) {
      const pre = await runPreChecks(files, text);
      if (pre.problems.length) {
        const go = await showPreCheckResult(pre);
        if (!go) { MI.toast('已取消提交（提交前检查没过）', 'err'); return; }
      }
    }
    // Sign-off 在这里追加、**不写进输入框**（PyCharm 同语义：避免重复追加、也不污染草稿/历史）
    const finalMsg = signoff ? await appendSignoff(text) : text;
    if(root!==operationRoot||rootGeneration!==epoch||!allowMutation())return;
    const btn = document.getElementById('cm-ok');
    const btnp = document.getElementById('cm-ok-push');
    const btnm = document.getElementById('cm-ok-push-menu');
    committing = true;
    if (btn) { btn.disabled = true; if (!pushAfter) btn.textContent = '提交中…'; }
    if (btnp) { btnp.disabled = true; if (pushAfter) btnp.textContent = '提交中…'; }
    if (btnm) btnm.disabled = true;
    try {
      let r;
      try {
        r = await window.myIDE.git.commit(operationRoot, {
          message: finalMsg, files, amend, author: authorOverride || undefined,
        });
      } catch (e) {
        r = { ok: false, error: String(e && e.message || e) };
      }
      if(root!==operationRoot||rootGeneration!==epoch)return;
      if (r && r.ok) {
        try { window.Pet?.onGitCommit?.({ pushAfter: !!pushAfter, amend: !!amend, count: files.length }); } catch {}
        pushMsgHistory(text);            // 提交消息进历史（🕘 下拉）
        commitMsg = '';
        lastDraft = '';
        amendBackup = null;
        saveDraft('');                   // 草稿随提交一起清掉
        checked.clear();
        if (msgEl) msgEl.value = '';
        if (amendEl) amendEl.checked = false;
        if (pushAfter) {
          // ⚠ 绝不在推送前 await refresh()：大仓提交后文件监听会触发尾随全仓扫描，
          //   先等 refresh 既会卡住推送数秒甚至被异常中断，还会抢占单 Git worker 导致「只提交不推送」。
          if (btnp) btnp.textContent = '推送中…';
          const pushed = await doPush(true, { ...(pushOpts || {}), afterCommit: true });
          if (!pushed && root === operationRoot && rootGeneration === epoch) {
            refresh().catch(() => {});
            if (window.GitLog && GitLog.isOpen()) GitLog.refresh();
          }
        } else {
          await refresh().catch(() => {});
          if (window.GitLog && GitLog.isOpen()) GitLog.refresh();
        }
      } else {
        const err = safeSyncText(r?.error || '未知错误');
        MI.toast('提交失败: ' + err, 'err');
        const code = /index\.lock|Another git process/i.test(err) ? 'INDEX_LOCK'
          : /Author identity unknown|Please tell me who you are|user\.name|user\.email/i.test(err) ? 'MISSING_USER'
          : /MERGE_HEAD|unmerged|冲突/i.test(err) ? 'UNFINISHED' : undefined;
        showSyncNotice({ kind: 'error', code, text: '提交失败：' + err, detail: r?.detail || err });
      }
    } finally {
      committing = false;
      if (btn) btn.textContent = '提交';
      if (btnp) btnp.textContent = '提交并推送';
      updateCheckUI(true);
    }
  }

  // Ctrl+K 打开提交窗口后聚焦提交消息框
  function focusMessage() {
    const el = document.getElementById('commit-msg');
    if (!el) return;
    el.focus();
    try { el.selectionStart = el.selectionEnd = el.value.length; } catch {}
  }

  function syncCleanClass() {
    const panelEl = document.getElementById('panel-git');
    if (!panelEl) return;
    const amend = !!document.getElementById('commit-amend')?.checked;
    const hasMsg = !!(document.getElementById('commit-msg')?.value || '').trim();
    const isClean = !!(state && state.isRepo && statusComplete() && !state.changed.length && !amend && !hasMsg);
    panelEl.classList.toggle('git-clean', isClean);
  }

  // 节点三态 / 提交按钮 / 计数联动（旧的「全选」单选框已被节点三态复选框取代）
  function updateCheckUI(skipInputs = false) {
    if (!skipInputs && filesEl) {
      for (const input of filesEl.querySelectorAll('.cf-check')) input.checked = checked.has(input.dataset.file);
    }
    // 总数含「忽略的文件」（它们也能勾选 → 强制加入提交）
    const total = (state && state.changed ? state.changed.length : 0) + ignoredAll.size;
    for (const n of checkNodes) {
      const on = n.files.reduce((k, f) => k + (checked.has(f) ? 1 : 0), 0);
      n.input.checked = on > 0 && on === n.files.length;
      n.input.indeterminate = on > 0 && on < n.files.length;
    }
    const has = checked.size > 0;
    const btn = document.getElementById('cm-ok');
    if (btn) btn.disabled = committing||!has||!statusComplete();
    const btnp = document.getElementById('cm-ok-push');
    if (btnp) btnp.disabled = committing||!has||!statusComplete();
    const btnm = document.getElementById('cm-ok-push-menu');
    if (btnm) btnm.disabled = committing||!has||!statusComplete();
    if (barBtns) {
      // ⚠ 工具行里已经没有「提交」了（与底部 footer 重复，已删）——别再引用 barBtns.com
      barBtns.roll.disabled = !has||!statusComplete();
      barBtns.dif.disabled = !has;
    }
    const count = document.getElementById('commit-count');
    if (count) {
      const staged = state && state.changed
        ? state.changed.filter((c) => c.status.charAt(0) === '*' && checked.has(c.file)).length : 0;
      count.textContent = has ? `${checked.size}/${total} 个文件` + (staged ? ` · ${staged} 个已暂存` : '') : '';
      count.title = '勾选的文件数 / 全部变更文件数' + (staged ? '（其中已在暂存区的数量）' : '');
    }
    syncCleanClass();
  }

  // ---------- 回滚选中 ----------
  async function rollbackChecked() {
    if(!allowMutation())return;
    const operationRoot=root,epoch=rootGeneration;
    if (!checked.size) { MI.toast('没有勾选的文件', 'err'); return; }
    const files = [...checked].filter((f) => !ignoredAll.has(f)); // 忽略的文件不参与回滚（回滚=删除）
    if (!files.length) { MI.toast('勾选的只有被忽略的文件，它们不参与回滚', 'err'); return; }
    const untracked = files.filter((f) => {
      const c = state.changed.find((x) => x.file === f);
      return c && c.status === 'added';
    });
    const shown = files.slice(0, 10).join('\n') + (files.length > 10 ? `\n… 共 ${files.length} 个` : '');
    const tip = untracked.length ? `\n（其中 ${untracked.length} 个未版本控制文件将被删除）` : '';
    const yes = await Modal.confirm('回滚选中', `确定放弃以下 ${files.length} 个文件的修改吗？此操作不可恢复。\n\n${shown}${tip}`);
    if (!yes) return;
    if(root!==operationRoot||rootGeneration!==epoch||!allowMutation())return;
    const r = await window.myIDE.git.discardFiles(operationRoot, files);
    if (r.failed.length) MI.toast(`${r.ok} 个已回滚，${r.failed.length} 个失败：${r.failed[0].error}`, 'err');
    refresh();
  }

  // ---------- 显示选中差异（编辑区堆叠多文件） ----------
  async function diffChecked(selectedFiles) {
    const operationRoot = root, seq = ++diffSeq;
    if (!(selectedFiles || checked).size) { MI.toast('没有勾选的文件', 'err'); return; }
    const files = [...(selectedFiles || checked)].filter(f => !ignoredAll.has(f));
    if (!files.length) { MI.toast('勾选的只有被忽略的文件', 'err'); return; }
    const button = document.getElementById('cd-diff');
    if (button) { button.disabled = true; button.setAttribute('aria-busy', 'true'); button.querySelector('span').textContent = '读取差异…'; }
    const results = [], errors = [];
    const byFile = new Map(((state && state.changed) || []).map(x => [x.file, x]));
    try {
      const slots = new Array(files.length);
      let cursor = 0;
      const worker = async () => {
        while (cursor < files.length) {
          const idx = cursor++;
          const f = files[idx];
          const c = byFile.get(f) || null;
          try {
            const r = c && c.inIndexOnly
              ? await window.myIDE.git.diffStaged(operationRoot, f)
              : await window.myIDE.git.diffUnstaged(operationRoot, f);
            if (root !== operationRoot || seq !== diffSeq) return;
            slots[idx] = { r };
          } catch (error) {
            slots[idx] = { error };
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(4, files.length) }, worker));
      if (root !== operationRoot || seq !== diffSeq) return;
      for (let i = 0; i < files.length; i++) {
        const f = files[i], slot = slots[i];
        if (!slot) continue;
        if (slot.error) errors.push(f + '：' + safeSyncText(slot.error.message));
        else if (slot.r && slot.r.error) errors.push(f + '：' + safeSyncText(slot.r.error));
        else if (slot.r && !slot.r.unchanged) results.push(slot.r);
      }
      if (errors.length) MI.toast('差异读取失败（' + errors.length + ' 个）：' + errors[0], 'err');
      if (!results.length) { if (!errors.length) MI.toast('勾选的文件没有可显示的差异', 'err'); return; }
      renderDiffView(results, '选中 ' + results.length + ' 个文件 · 未暂存 / 已暂存',
        { sideOf: f => diffSideOf(byFile.get(f) || null), onHunk: hunkAction });
    } finally {
      if (button && button.isConnected && root === operationRoot && seq === diffSeq) {
        button.removeAttribute('aria-busy'); button.querySelector('span').textContent = '查看差异'; button.disabled = !checked.size;
      }
    }
  }

  // ---------- 搁置（Shelve）弹窗：上=搁置当前更改（名称+文件勾选），下=已搁置列表（恢复/删除） ----------
  async function openShelveDialog(preselect) {
    if (!root) { MI.toast('请先打开一个文件夹', 'err'); return; }
    if(!allowMutation())return;
    const operationRoot=root,epoch=rootGeneration;
    const valid=()=>root===operationRoot&&rootGeneration===epoch&&allowMutation();
    // 需要当前改动列表（搁置区）
    const st = await window.myIDE.git.status(operationRoot);
    if(!valid())return;
    if(!st||st.error||st.completeness&&st.completeness!=='complete'){MI.toast('Git状态未完成，请刷新后再搁置','err');return;}
    const changed = (st && st.changed) || [];
    const listR = await window.myIDE.git.shelveList(operationRoot);
    if(!valid())return;
    const shelves = (listR && listR.shelves) || [];

    const box = document.createElement('div');
    box.id = 'sv-box';
    Modal.show(box);
    box.innerHTML = `
      <div class="m-head">搁置更改（Shelve）${closeBtn('sv-x')}</div>
      <div class="m-body">
        ${changed.length ? `
        <div style="font-size:12.5px;color:var(--text-dim);margin-bottom:6px">搁置当前更改（保存工作区改动并回滚文件，之后可恢复）</div>
        <div class="br-new" style="margin-bottom:6px">
          <input id="sv-name" type="text" placeholder="搁置名称（可选）" spellcheck="false" style="flex:1">
          <button class="tb-btn primary" id="sv-create">${IC.shelve} 搁置所选</button>
        </div>
        <div id="sv-files" style="max-height:160px;overflow:auto;border:1px solid var(--border-mid);border-radius:4px;padding:4px 0;margin-bottom:12px"></div>` : `
        <div style="font-size:12.5px;color:var(--text-dim);margin-bottom:12px">当前没有未提交的更改可搁置</div>`}
        <div style="font-size:12.5px;color:var(--text-dim);margin-bottom:6px">已搁置的更改（${shelves.length}）</div>
        <div id="sv-list" style="max-height:220px;overflow:auto">${shelves.length ? '' : '<div style="font-size:12px;color:var(--text-dim);padding:8px 2px">暂无搁置记录</div>'}</div>
      </div>`;
    box.querySelector('#sv-x').onclick = () => Modal.hide();

    // 搁置区：文件复选框（默认全选；preselect 则只选该文件）
    if (changed.length) {
      const filesEl = box.querySelector('#sv-files');
      for (const c of changed) {
        const row = document.createElement('label');
        row.style.cssText = 'display:flex;gap:8px;align-items:center;padding:3px 10px;font-size:12px;cursor:pointer';
        const checked = preselect ? c.file === preselect : true;
        row.innerHTML = `<input type="checkbox" data-file="${esc(c.file)}" ${checked ? 'checked' : ''}>
          <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(c.file)}</span>
          <span style="color:var(--text-dim)">${esc(c.label || c.status)}</span>`;
        filesEl.appendChild(row);
      }
      box.querySelector('#sv-create').onclick = async () => {
        if(!valid())return;
        const files = [...filesEl.querySelectorAll('input:checked')].map((x) => x.dataset.file);
        if (!files.length) { MI.toast('请至少勾选一个文件', 'err'); return; }
        const name = box.querySelector('#sv-name').value.trim();
        const r = await window.myIDE.git.shelveCreate(operationRoot, { name, files });
        if(!valid())return;
        if (r.ok) {
          Modal.hide();
          refresh();
        } else MI.toast('搁置失败: ' + r.error, 'err');
      };
    }

    // 已搁置列表：恢复 / 删除 / 展开文件
    const listEl = box.querySelector('#sv-list');
    for (const s of shelves) {
      const row = document.createElement('div');
      row.style.cssText = 'border:1px solid var(--border-mid);border-radius:4px;padding:6px 10px;margin-bottom:6px';
      row.innerHTML = `
        <div style="display:flex;gap:8px;align-items:center">
          <span class="sv-toggle" style="cursor:pointer;color:var(--text-dim)">${IC.chevRight}</span>
          <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(s.name)}"><b>${esc(s.name)}</b></span>
          <span style="color:var(--text-dim);font-size:11px;white-space:nowrap">${s.branch ? esc(s.branch) + ' · ' : ''}${fmtDate(s.createdAt)} · ${s.files.length} 个文件</span>
          <button type="button" class="tb-btn" title="恢复到工作区">${IC.down} 恢复</button>
          <button type="button" class="tb-btn" title="删除该搁置" aria-label="删除该搁置" style="color:var(--danger,#e06c75)">${IC.trash}</button>
        </div>
        <div class="sv-files" style="display:none;padding:4px 10px 2px 22px"></div>`;
      const filesEl2 = row.querySelector('.sv-files');
      for (const f of s.files) {
        const d = document.createElement('div');
        d.style.cssText = 'font-size:11.5px;color:var(--text-dim);padding:1px 0';
        d.textContent = f.path + '（' + (f.status === 'deleted' ? '已删除' : f.status === 'added' ? '新增' : '修改') + '）';
        filesEl2.appendChild(d);
      }
      const toggleEl = row.querySelector('.sv-toggle');
      toggleEl.onclick = () => {
        const open = filesEl2.style.display !== 'none';
        filesEl2.style.display = open ? 'none' : 'block';
        toggleEl.innerHTML = open ? IC.chevRight : IC.chevDown;
      };
      const [applyBtn, delBtn] = row.querySelectorAll('button');
      applyBtn.onclick = async () => {
        if(!valid())return;
        let r = await window.myIDE.git.shelveApply(operationRoot, s.id);
        if(!valid())return;
        if (r.conflict) {
          // 目标文件有未提交改动 → 询问强制覆盖
          const yes = await Modal.confirm('恢复搁置', r.error + '\n\n强制覆盖这些文件并继续恢复吗？');
          if (!yes||!valid()) return;
          r = await window.myIDE.git.shelveApply(operationRoot, s.id, { force: true });
          if(!valid())return;
        }
        if (r.ok) { Modal.hide(); refresh(); }
        else MI.toast('恢复失败: ' + r.error, 'err');
      };
      delBtn.onclick = async () => {
        const yes = await Modal.confirm('删除搁置', `确定删除搁置「${s.name}」吗？其中的改动将无法恢复。`);
        if (!yes||!valid()) return;
        const r = await window.myIDE.git.shelveDelete(operationRoot, s.id);
        if(!valid())return;
        if (r.ok) row.remove();
        else MI.toast('删除失败: ' + r.error, 'err');
      };
      listEl.appendChild(row);
    }
  }

  // ---------- 「移入变更列表」弹窗（M1：命名分组 + 活动列表）----------
  function openChangelistDialog(file) {
    if (!root) return;
    const cur = clListOf(file);
    const box = document.createElement('div');
    box.id = 'cl-box';
    Modal.show(box);
    const all = [{ id: 'default', name: 'Default' }].concat(cls.lists.map((l) => ({ id: l.id, name: l.name })));
    box.innerHTML = `
      <div class="m-head">移入变更列表 ${closeBtn('cl-x')}</div>
      <div class="m-body">
        <div class="cl-file" title="${esc(file)}">${esc(file)}</div>
        <div class="cl-cur">当前：<b>${esc(clNameOf(cur))}</b> · 活动列表：<b>${esc(clNameOf(cls.active))}</b></div>
        <div id="cl-list"></div>
        <div class="br-new" style="margin-top:10px">
          <input id="cl-new-input" type="text" placeholder="新建变更列表名…" spellcheck="false">
          <button class="tb-btn" id="cl-new-btn">${IC.plus} 新建并移入</button>
        </div>
        <div class="cl-tip">活动列表里的文件才会出现在「更改」里、可勾选提交；其它列表只展示、不参与本次提交。<br>
          列表归属存在项目里的 <code>.myide/changelists.json</code>（不进 Git 历史）。</div>
      </div>`;
    box.querySelector('#cl-x').onclick = () => Modal.hide();
    const listBox = box.querySelector('#cl-list');
    for (const l of all) {
      const row = document.createElement('div');
      row.className = 'cl-item' + (l.id === cur ? ' cur' : '') + (l.id === cls.active ? ' active' : '');
      row.innerHTML = `<span class="cl-nm">${esc(l.name)}</span>` +
        (l.id === cls.active ? '<span class="cl-badge">活动</span>' : '') +
        (l.id === cur ? '<span class="cl-badge cur-badge">当前</span>' : '') +
        `<button class="tb-btn cl-set" title="把「${esc(l.name)}」设为活动列表">设为活动</button>` +
        `<button class="tb-btn cl-move" title="把此文件移入「${esc(l.name)}」">移入</button>`;
      row.querySelector('.cl-move').onclick = () => { Modal.hide(); clMoveTo(file, l.id); };
      row.querySelector('.cl-set').onclick = () => { clSetActive(l.id); Modal.hide(); };
      listBox.appendChild(row);
    }
    const ni = box.querySelector('#cl-new-input');
    box.querySelector('#cl-new-btn').onclick = () => {
      const name = ni.value.trim();
      if (!name) { MI.toast('请输入列表名', 'err'); return; }
      const id = clNew(name);
      Modal.hide();
      clMoveTo(file, id);
    };
    ni.addEventListener('keydown', (e) => { if (e.key === 'Enter') box.querySelector('#cl-new-btn').click(); });
    setTimeout(() => { try { ni.focus(); } catch {} }, 0);
  }

  // ---------- 分支切换弹窗 ----------
  async function openBranchDialog() {
    if (!root) return;
    const r = await window.myIDE.git.branches(root);
    if (r.error) { MI.toast(r.error, 'err'); return; }
    // merge / rebase / 删除 / 改名 都要本机 git（isomorphic 没有）→ 没有就少给几项，而不是点了报错
    const bi = await gitSafe('backendInfo', false);
    const canOps = !!(bi && bi.caps && bi.caps.merge && bi.caps.rebase);
    const afterSwitch = () => { if (window.GitLog && GitLog.isOpen()) GitLog.refresh(); };
    const box = document.createElement('div');
    box.id = 'br-box';
    box.className = 'git-branch-dialog';
    Modal.show(box);
    box.innerHTML = `
      <div class="m-head"><span class="br-head-title"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><circle cx="4.2" cy="12" r="1.7"/><circle cx="4.2" cy="4" r="1.7"/><circle cx="11.8" cy="7" r="1.7"/><path d="M4.2 5.7v4.6M5.9 12h2.5a3.4 3.4 0 0 0 3.4-3.4v-.1"/></svg>分支与标签</span> ${closeBtn('br-x')}</div>
      <div class="br-new">
        <input id="br-new-input" type="text" placeholder="输入新分支名…" spellcheck="false" autocomplete="off">
        <button class="tb-btn br-new-btn" id="br-new-btn" type="button">${IC.plus}<span>新建</span></button>
      </div>
      <div class="m-body br-body">
        <div class="br-sec">
          <div class="br-sec-head"><span>本地分支</span><span class="br-sec-count">${r.branches.length}</span></div>
          <div id="br-list" class="br-sec-list"></div>
        </div>
        <div id="br-remotes" class="br-sec"></div>
        <div id="br-tags" class="br-sec"></div>
      </div>`;
    document.getElementById('br-x').onclick = () => Modal.hide();
    const newInput = document.getElementById('br-new-input');
    const newBtn = document.getElementById('br-new-btn');
    newBtn.onclick = async () => {
      const name = newInput.value.trim();
      if (!name) { MI.toast('请输入分支名', 'err'); return; }
      const cr = await window.myIDE.git.createBranch(root, name);
      if (cr.ok) {
        Modal.hide();
        refresh();
        afterSwitch();
      } else {
        MI.toast('创建失败: ' + cr.error, 'err');
      }
    };
    newInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') newBtn.click(); });
    const list = document.getElementById('br-list');
    // 标签区（点击 checkout 到该标签，detached HEAD）
    const tagsBox = document.getElementById('br-tags');
    const tr = await window.myIDE.git.listTags(root);
    if (tagsBox) {
      tagsBox.innerHTML = '';
      const tagCount = tr.tags ? tr.tags.length : 0;
      const tHead = document.createElement('div');
      tHead.className = 'br-sec-head';
      tHead.innerHTML = '<span>标签</span>' + (tagCount ? '<span class="br-sec-count">' + tagCount + '</span>' : '');
      tagsBox.appendChild(tHead);
      if (!tagCount) {
        const d = document.createElement('div');
        d.className = 'git-empty br-empty';
        d.textContent = '暂无标签';
        tagsBox.appendChild(d);
      } else {
        const tList = document.createElement('div');
        tList.className = 'br-sec-list';
        for (const t of tr.tags.slice(0, 50)) {
          const row = document.createElement('div');
          row.className = 'br-item';
          row.innerHTML = `<span class="br-cur br-ic-tag">${IC.tag}</span><span class="rm-name">${esc(t.name)}</span>` +
            `<span class="rm-url" title="${esc(t.message || '')}">${esc(t.message || '')}</span><span class="gl-date br-date">${fmtDate(t.timestamp)}</span>`;
          row.title = '点击检出（detached）：' + t.name;
          row.onclick = async () => {
            const cr = await window.myIDE.git.checkout(root, t.name);
            if (cr.ok) {
              Modal.hide();
              refresh();
              afterSwitch();
            } else {
              MI.toast('检出失败: ' + cr.error, 'err');
            }
          };
          tList.appendChild(row);
        }
        tagsBox.appendChild(tList);
      }
    }
    // 远程分支（M4 收尾）：本地分支列表下面单独一节 —— PyCharm Branches 的 Remote 分区。
    // 没接本机 git（caps）时这些操作做不了 → 整节不给，而不是给了点不动。
    const remoteBox = document.getElementById('br-remotes');
    if (remoteBox) {
      remoteBox.innerHTML = '';
      const remCount = r.remotes ? r.remotes.length : 0;
      const rHead = document.createElement('div');
      rHead.className = 'br-sec-head';
      rHead.innerHTML = '<span>远程分支</span>' + (remCount ? '<span class="br-sec-count">' + remCount + '</span>' : '');
      remoteBox.appendChild(rHead);
      if (r.upstream) {
        const up = document.createElement('div');
        up.className = 'br-item br-up';
        up.innerHTML = '<span class="br-cur br-ic-up"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M6.5 9.5a3.2 3.2 0 0 0 4.5 0l1.8-1.8a3.2 3.2 0 0 0-4.5-4.5L7.2 4.3"/><path d="M9.5 6.5a3.2 3.2 0 0 0-4.5 0L3.2 8.3a3.2 3.2 0 0 0 4.5 4.5l1.1-1.1"/></svg></span>'
          + '<span class="rm-name br-up-text"><span>当前分支跟踪</span><code class="br-up-pill"></code></span>';
        up.querySelector('.br-up-pill').textContent = r.upstream;
        up.title = 'pull / push 的默认去向';
        const un = document.createElement('button');
        un.type = 'button';
        un.className = 'br-more br-untrack';
        un.textContent = '解除跟踪';
        un.title = '解除当前分支的 upstream 跟踪';
        un.onclick = async (e) => {
          e.stopPropagation();
          const cr = await gitSafe('unsetUpstream', root);
          if (!cr || !cr.ok) { MI.toast((cr && cr.error) || '解除失败', 'err'); return; }
          Modal.hide(); refresh();
        };
        up.appendChild(un);
        remoteBox.appendChild(up);
      }
      if (!canOps) {
        const d = document.createElement('div');
        d.className = 'git-empty br-empty';
        d.textContent = remCount ? '远程分支操作需要本机 git（设置 → Git → 原生 Git 后端）' : '暂无远程分支';
        remoteBox.appendChild(d);
      } else if (!remCount) {
        const d = document.createElement('div');
        d.className = 'git-empty br-empty';
        d.textContent = '暂无远程分支';
        remoteBox.appendChild(d);
      } else {
        const rList = document.createElement('div');
        rList.className = 'br-sec-list';
        for (const rb of (r.remotes || []).slice(0, 30)) {
          const row = document.createElement('div');
          row.className = 'br-item';
          row.innerHTML = '<span class="br-cur br-ic-remote">' + IC.remoteBr + '</span><span class="rm-name"></span><button type="button" class="br-more" title="更多操作" aria-label="更多操作">' + IC.more + '</button>';
          row.querySelector('.rm-name').textContent = rb;
          row.title = rb + '（点击 ⋯ 看操作；检出会新建同名本地分支）';
          row.querySelector('.br-more').onclick = (e) => {
            e.stopPropagation();
            const short = rb.includes('/') ? rb.slice(rb.indexOf('/') + 1) : rb;
            openFloatMenu(e.currentTarget, [
              { label: '检出为本地分支…', title: '以 ' + rb + ' 为起点新建并切换到 ' + short, run: async () => {
                  const name = await Modal.prompt('检出远程分支', '本地分支名', short);
                  if (!name) return;
                  const cr = await gitSafe('branchCreate', root, name, rb, true);
                  if (!cr || !cr.ok) { MI.toast((cr && cr.error) || '检出失败', 'err'); return; }
                  Modal.hide(); refresh(); afterSwitch();
                } },
              { label: '合并「' + rb + '」到当前分支', title: 'git merge ' + rb + '（出冲突进解决流程）', run: async () => {
                  Modal.hide();
                  const mr = await gitSafe('merge', root, rb);
                  if (!mr || !mr.ok) { MI.toast((mr && mr.error) || '合并失败', 'err'); await refresh(); return; }
                  await refresh();
                  if (mr.conflict) MI.toast('合并出现冲突，请在上方「解决冲突」里处理', 'err');
                } },
              { label: '把当前分支变基到「' + rb + '」', title: 'git rebase ' + rb + '（出冲突进解决流程）', run: async () => {
                  Modal.hide();
                  const rr = await gitSafe('rebase', root, rb);
                  if (!rr || !rr.ok) { MI.toast((rr && rr.error) || '变基失败', 'err'); await refresh(); return; }
                  await refresh();
                  if (rr.conflict) MI.toast('变基出现冲突，请在上方「解决冲突」里处理', 'err');
                } },
              { label: '设为当前分支的 upstream', title: 'pull / push 的默认去向改为 ' + rb, run: async () => {
                  const cr = await gitSafe('setUpstream', root, rb);
                  if (!cr || !cr.ok) { MI.toast((cr && cr.error) || '设置失败', 'err'); return; }
                  Modal.hide(); refresh();
                } },
            ]);
          };
          rList.appendChild(row);
        }
        remoteBox.appendChild(rList);
      }
    }
    if (!r.branches.length) {
      list.innerHTML = '<div class="git-empty br-empty">暂无分支</div>';
      return;
    }
    for (const b of r.branches) {
      const isCur = b === r.current;
      const row = document.createElement('div');
      row.className = 'br-item' + (isCur ? ' current' : '');
      row.innerHTML = `<span class="br-cur">${isCur ? IC.checkSm : '<svg class="ic br-ic-local" viewBox="0 0 16 16" aria-hidden="true"><circle cx="4.5" cy="11.5" r="1.4"/><circle cx="4.5" cy="4.5" r="1.4"/><path d="M4.5 5.9v4.2"/></svg>'}</span><span class="rm-name">${esc(b)}</span>${isCur ? '<span class="br-badge">当前</span>' : ''}<button type="button" class="br-more" title="更多分支操作" aria-label="更多分支操作">${IC.more}</button>`;
      row.title = isCur ? '当前分支' : '点击切换到 ' + b;
      row.onclick = async (e) => {
        if (e.target.closest('.br-more')) return;  // ⋯ 自己有菜单
        if (isCur) return;
        const cr = await window.myIDE.git.checkout(root, b);
        if (cr.ok) {
          Modal.hide();
          refresh();
          afterSwitch();
        } else {
          MI.toast('切换失败: ' + cr.error, 'err');
        }
      };
      // M4-C：分支操作菜单（PyCharm Branches 的那套：从它新建 / 合并进来 / 变基上去 / 改名 / 删除）
      row.querySelector('.br-more').onclick = (e) => {
        e.stopPropagation();
        const items = [];
        if (!isCur) items.push({ label: '检出 ' + b, run: () => row.click() });
        items.push({ label: '从「' + b + '」新建分支…', title: '以 ' + b + ' 为起点建新分支（不必先切过去）', run: async () => {
          const name = await Modal.prompt('从「' + b + '」新建分支', '新分支名', '');
          if (!name) return;
          const cr = await gitSafe('branchCreate', root, name, b, true);
          if (!cr || !cr.ok) { MI.toast((cr && cr.error) || '创建失败', 'err'); return; }
          Modal.hide(); refresh(); afterSwitch();
        } });
        if (!isCur && canOps) {
          items.push({ label: '合并「' + b + '」到当前分支', title: 'git merge ' + b + '（产生冲突会进入解决流程）', run: async () => {
            Modal.hide();
            const mr = await gitSafe('merge', root, b);
            if (!mr || !mr.ok) { MI.toast((mr && mr.error) || '合并失败', 'err'); await refresh(); return; }
            await refresh();
            if (mr.conflict) MI.toast('合并出现冲突，请在上方「解决冲突」里处理', 'err');
          } });
          items.push({ label: '把当前分支变基到「' + b + '」', title: 'git rebase ' + b + '（产生冲突会进入解决流程）', run: async () => {
            Modal.hide();
            const rr = await gitSafe('rebase', root, b);
            if (!rr || !rr.ok) { MI.toast((rr && rr.error) || '变基失败', 'err'); await refresh(); return; }
            await refresh();
            if (rr.conflict) MI.toast('变基出现冲突，请在上方「解决冲突」里处理', 'err');
          } });
        }
        if (canOps) items.push({ label: '重命名为…', run: async () => {
          const nn = await Modal.prompt('重命名分支', '新分支名', b);
          if (!nn || nn === b) return;
          const cr = await gitSafe('branchRename', root, b, nn);
          if (!cr || !cr.ok) { MI.toast((cr && cr.error) || '重命名失败', 'err'); return; }
          Modal.hide(); refresh(); afterSwitch();
        } });
        if (!isCur) items.push({ label: '删除「' + b + '」', danger: true, run: async () => {
          const yes = await Modal.confirm('删除分支', '确定删除分支「' + b + '」吗？\n未合并的提交会被 git 拒绝（更安全）；确认强删会丢弃它们。');
          if (!yes) return;
          let cr = await gitSafe('branchDelete', root, b, false);
          if (!cr || !cr.ok) {
            // -d 被拒（有未合并提交）→ 问一次是否强删，不悄悄替用户做决定
            const force = await Modal.confirm('分支有未合并的提交', (cr && cr.error || '删除被拒绝') + '\n\n强删（-D）会永久丢弃这些提交。确定吗？');
            if (!force) return;
            cr = await gitSafe('branchDelete', root, b, true);
          }
          if (!cr || !cr.ok) { MI.toast((cr && cr.error) || '删除失败', 'err'); return; }
          Modal.hide(); refresh();
        } });
        openFloatMenu(e.currentTarget, items);
      };
      list.appendChild(row);
    }
  }

  // ---------- Diff：主编辑区渲染（PyCharm 式，不挤侧栏） ----------
  // 令牌法：双击打开文件 / 新 diff 请求使在途请求失效（晚到的渲染不再覆盖新视图）
  let diffSeq = 0;
  function cancelDiff() { diffSeq++; }
  // ---------- M3：双区差异 ----------
  // 「更改」里的文件看 **index → 工作区**（还没进暂存区的那部分）；「已暂存」里的看 **HEAD → index**
  // （已经进暂存区、下次提交会带走的那部分）。文件同时有暂存与未暂存改动时两边各自成立。
  // 双区差异才有意义的东西：hunk 级暂存按钮（`act`）。
  const diffSideOf = (c) => (c && c.inIndexOnly ? 'staged' : 'unstaged');
  const SIDE_LABEL = { unstaged: '未暂存（工作区 vs 暂存区）', staged: '已暂存（暂存区 vs HEAD）' };

  async function hunkAction(file, kind, selection,scope) {
    const valid=()=>statusComplete()&&root===scope.projectRoot&&rootGeneration===scope.generation&&diffSeq===scope.seq&&scope.table.isConnected;
    if (!valid()) {MI.toast('差异视图已切换，请刷新后选择','err');return;}
    const operationRoot=scope.projectRoot;
    if (kind === 'revert') {
      const yes = await Modal.confirm('回退这一块', '会把磁盘上的这一处改回暂存区版本，其它块不受影响。原字节会保留，可从「恢复文件操作」恢复；未保存输入仍留编辑器。确定吗？');
      if (!yes) return;
    }
    if(!valid()){MI.toast('项目或差异视图已切换，未执行旧块操作','err');return;}
    const api = window.myIDE.git;
    const perform=()=>valid()?(kind==='stage'?api.stageHunk(operationRoot,file,selection):kind==='unstage'?api.unstageHunk(operationRoot,file,selection):api.revertHunk(operationRoot,file,selection)):{ok:false,error:'旧差异操作已失效',errorCode:'STALE_DIFF'};
    const target=(scope.repoRoot+'/' +file).replace(/\\/g,'/');
    const r=kind==='revert'&&window.Viewer?.withCopyChange?await Viewer.withCopyChange([],[target],perform,'回退'):await perform();
    if (!r || !r.ok) { MI.toast((r && r.error) || '操作失败', 'err'); return; }
    if(!valid())return;
    await refresh();                                   // 列表状态变了（可能进出「已暂存」）
    if(!valid())return;
    const c = state && state.changed ? state.changed.find((x) => x.file === file) : null;
    if (c) await showFileDiff(c);                      // 重新打开：那块已从当前视图消失
  }

  async function showFileDiff(c) {
    if (!root) return;
    const seq = ++diffSeq,operationRoot=root;
    const both = !c.inIndexOnly && String(c.status || '').charAt(0) === '*';  // 同一个文件既有暂存又有未暂存
    let r;
    if (c.inIndexOnly) r = await window.myIDE.git.diffStaged(operationRoot, c.file);
    else if (both) {
      // 双区并排：先「已暂存（HEAD→index）」再「未暂存（index→工作区）」，
      // 两块各挂各的按钮（暂存 / 取消暂存 / 回退），这就是 PyCharm 那套「一个文件里挑着提交」的入口
      const a = await window.myIDE.git.diffStaged(operationRoot, c.file);
      if(root!==operationRoot||seq!==diffSeq)return;
      const b = await window.myIDE.git.diffUnstaged(operationRoot, c.file);
      r = [a, b].filter((x) => x && !x.error && !x.unchanged && x.hunks && x.hunks.length);
      if (!r.length) r = b;
    } else r = await window.myIDE.git.diffUnstaged(operationRoot, c.file);
    if (seq !== diffSeq||root!==operationRoot) return;
    if (Array.isArray(r)) {
      renderDiffView(r, '已暂存 + 未暂存（同一个文件挑着提交）', { sideOf: () => 'both', onHunk: hunkAction });
      return;
    }
    if (r.error) { MI.toast(r.error, 'err'); return; }
    if (r.unchanged) { MI.toast('文件无差异', 'ok'); return; }
    const side = r.side || diffSideOf(c);
    renderDiffView(r, SIDE_LABEL[side], { side, sideOf: () => side, onHunk: hunkAction });
  }

  // diff hunk 导航：滚动到相邻 @@ 分隔行（循环）
  let hunkNavIdx = 0;
  function makeHunkNav() {
    const wrap = document.createElement('span');
    wrap.className = 'df-nav';
    const prev = document.createElement('button');
    prev.type = 'button';
    prev.className = 'vt-btn';
    prev.innerHTML = IC.up + '<span class="sr-only">⤒</span>';
    prev.title = '上一个 hunk';
    prev.setAttribute('aria-label', '上一个 hunk');
    const next = document.createElement('button');
    next.type = 'button';
    next.className = 'vt-btn';
    next.innerHTML = IC.down + '<span class="sr-only">⤓</span>';
    next.title = '下一个 hunk';
    next.setAttribute('aria-label', '下一个 hunk');
    const label = document.createElement('span');
    label.className = 'df-nav-label';
    const refresh = () => {
      const gaps = [...document.querySelectorAll('.diff-hunk-gap')];
      if (!gaps.length) { label.textContent = ''; return; }
      label.textContent = (hunkNavIdx % gaps.length + gaps.length) % gaps.length + 1 + '/' + gaps.length;
    };
    const go = (dir) => {
      const gaps = [...document.querySelectorAll('.diff-hunk-gap')];
      if (!gaps.length) return;
      hunkNavIdx += dir;
      const i = ((hunkNavIdx % gaps.length) + gaps.length) % gaps.length;
      try { gaps[i].scrollIntoView({ block: 'center' }); } catch {}
      gaps.forEach((x, j) => x.classList.toggle('nav-target', j === i));
      refresh();
    };
    prev.onclick = () => go(-1);
    next.onclick = () => go(1);
    wrap.appendChild(prev);
    wrap.appendChild(next);
    wrap.appendChild(label);
    setTimeout(refresh, 0); // 等 diff 表格渲染完成后再统计 hunk
    return wrap;
  }

  const DIFF_PROSE_RE = /\.(md|markdown|mdx|txt)$/i;
  const isDiffProseFile = (file) => DIFF_PROSE_RE.test(String(file || ''));
  function splitDiffPath(file) {
    const raw = String(file || '');
    const idx = Math.max(raw.lastIndexOf('/'), raw.lastIndexOf('\\'));
    if (idx < 0) return { dir: '', name: raw };
    return { dir: raw.slice(0, idx + 1), name: raw.slice(idx + 1) };
  }
  // Markdown 符号降噪着色：只弱化 | ** ` ## 等标记、不增删任何原文字符，复制与 textContent 完全无损
  function styleDiffMdSegment(raw, enabled, inFence) {
    const s = raw == null ? '' : String(raw);
    if (!enabled || inFence || !s) return esc(s);
    if (/^#{1,6}\s/.test(s)) {
      const m = s.match(/^(#{1,6}\s)(.*)$/);
      return `<span class="diff-md-mark">${esc(m[1])}</span><span class="diff-md-h">${esc(m[2])}</span>`;
    }
    let out = esc(s);
    out = out.replace(/`([^`]+)`/g, (_, inner) => `<span class="diff-md-mark">\`</span><span class="diff-md-code">${inner}</span><span class="diff-md-mark">\`</span>`);
    out = out.replace(/\*\*([^*]+)\*\*/g, (_, inner) => `<span class="diff-md-mark">**</span><span class="diff-md-bold">${inner}</span><span class="diff-md-mark">**</span>`);
    out = out.replace(/\|/g, '<span class="diff-md-pipe">|</span>');
    out = out.replace(/(^|\s)(https?:\/\/[^\s|<]+)/g, '$1<span class="diff-md-url">$2</span>');
    return out;
  }
  function diffTokens(s) {
    // 末尾兜底匹配任意单字符，确保 diffTokens(s).join('') === s 绝不丢任何标点/符号
    return String(s ?? '').match(/[A-Za-z0-9_.:\/-]+|[\u4e00-\u9fff]|\s+|[\s\S]/g) || [];
  }
  // 智能行内高亮（公共前后缀整段标注 + 整句重写超过 75% 自动退化，避免碎斑“花脸”）
  function buildInlineDiffHtml(aStr, bStr, mdSoft, inFence) {
    const aRaw = aStr == null ? '' : String(aStr);
    const bRaw = bStr == null ? '' : String(bStr);
    if (aRaw === bRaw) return [styleDiffMdSegment(aRaw, mdSoft, inFence), styleDiffMdSegment(bRaw, mdSoft, inFence)];
    const a = diffTokens(aRaw), b = diffTokens(bRaw);
    let pref = 0;
    while (pref < a.length && pref < b.length && a[pref] === b[pref]) pref++;
    let suf = 0;
    while (suf < a.length - pref && suf < b.length - pref && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
    const pStr = a.slice(0, pref).join('');
    const sStr = suf ? a.slice(a.length - suf).join('') : '';
    const aMid = a.slice(pref, a.length - suf).join('');
    const bMid = b.slice(pref, b.length - suf).join('');
    const maxLen = Math.max(aRaw.length, bRaw.length) || 1;
    if ((pStr.length + sStr.length) / maxLen < 0.25) {
      return [styleDiffMdSegment(aRaw, mdSoft, inFence), styleDiffMdSegment(bRaw, mdSoft, inFence)];
    }
    return [
      styleDiffMdSegment(pStr, mdSoft, inFence) + (aMid ? `<span class="diff-w-del">${styleDiffMdSegment(aMid, mdSoft, inFence)}</span>` : '') + styleDiffMdSegment(sStr, mdSoft, inFence),
      styleDiffMdSegment(pStr, mdSoft, inFence) + (bMid ? `<span class="diff-w-add">${styleDiffMdSegment(bMid, mdSoft, inFence)}</span>` : '') + styleDiffMdSegment(sStr, mdSoft, inFence)
    ];
  }
  // 把相邻 del + add 块逐行配对，消除修改行的上下错位阶梯；同时追踪 Markdown 代码围栏
  function prepareDiffRows(rawRows, viewMode) {
    const out = [];
    let inFence = false;
    const isFenceLine = (txt) => /^\s*(?:```|~~~)/.test(String(txt || ''));
    const nextFenceState = (txt) => {
      const hit = isFenceLine(txt);
      const cur = inFence || hit;
      if (hit) inFence = !inFence;
      return cur;
    };
    for (let i = 0; i < rawRows.length; ) {
      const r = rawRows[i];
      if (r.type !== 'del') {
        const fence = nextFenceState(r.type === 'add' ? r.bText : r.aText);
        out.push({ ...r, fence });
        i++;
        continue;
      }
      const dels = [], adds = [];
      while (i < rawRows.length && rawRows[i].type === 'del') dels.push(rawRows[i++]);
      while (i < rawRows.length && rawRows[i].type === 'add') adds.push(rawRows[i++]);
      const max = Math.max(dels.length, adds.length);
      if (viewMode === 'unified') {
        for (let k = 0; k < dels.length; k++) {
          const d = dels[k], pair = adds[k];
          const fence = inFence || isFenceLine(d.aText);
          out.push({ ...d, pairText: pair ? pair.bText : null, fence });
        }
        for (let k = 0; k < adds.length; k++) {
          const a = adds[k], pair = dels[k];
          const fence = nextFenceState(a.bText);
          out.push({ ...a, pairText: pair ? pair.aText : null, fence });
        }
      } else {
        for (let k = 0; k < max; k++) {
          const d = dels[k], a = adds[k];
          if (d && a) {
            const fence = nextFenceState(a.bText);
            out.push({
              type: 'mod',
              aNum: d.aNum, bNum: a.bNum,
              aText: d.aText, bText: a.bText,
              aNoNewline: d.aNoNewline, bNoNewline: a.bNoNewline,
              fence,
            });
          } else if (d) {
            const fence = inFence || isFenceLine(d.aText);
            out.push({ ...d, fence });
          } else {
            const fence = nextFenceState(a.bText);
            out.push({ ...a, fence });
          }
        }
      }
    }
    return out;
  }

  // 构建 diff 表格（hunk 折叠逻辑），供提交窗口 / 日志窗口共用
  // act（M3）：可选。给了就在每个 hunk 头挂上该模式下允许的操作按钮。
  //   side='unstaged'（index→工作区）→「暂存此块」「回退此块」
  //   side='staged'  （HEAD→index）  →「取消暂存此块」
  //   其他来源（提交详情 / 分支对比）不传 act → 纯只读。
  // opts.hideTitle：调用方（renderDiffView）**只有一个文件**时已经在顶部显示过路径 + 侧别，
  //   表格再画一次就是同一行文字出现两遍（用户截图指出过）。多文件堆叠时每块仍然需要自己的标题。
  function buildDiffTable(r, act, opts) {
    const viewMode = opts && opts.viewMode === 'unified' ? 'unified' : 'split';
    const isProse = opts && opts.fontMode ? opts.fontMode === 'prose' : isDiffProseFile(r.file);
    const mdSoft = isDiffProseFile(r.file);
    const fileBox = document.createElement('div');
    fileBox.className = 'diff-file';
    if(r.loading||r.message){const msg=document.createElement('div');msg.className='diff-msg';msg.textContent=r.loading?'正在加载差异…':r.message;fileBox.appendChild(msg);return fileBox;}
    const restricted=r.readOnlyReason||(r.hunks||[]).find(h=>h.incomplete||h.eofChanged)?.readOnlyReason;
    if(restricted){const msg=document.createElement('div');msg.className='diff-msg';msg.textContent=restricted;fileBox.appendChild(msg);}
    if (!(opts && opts.hideTitle)) {
      const title = document.createElement('div');
      title.className = 'diff-file-title';
      // 同一个文件「已暂存 + 未暂存」两块并排时标题会重名 → 带上侧的标记，否则两块看不出谁是谁
      const sideTag = r.side === 'staged' ? '<span class="side-tag staged">已暂存</span>'
        : r.side === 'unstaged' ? '<span class="side-tag">未暂存</span>' : '';
      title.innerHTML = `<span class="b">${esc(r.file)}</span>${sideTag}`;
      fileBox.appendChild(title);
    }
    if (r.binary) {
      const msg = document.createElement('div');
      msg.className = 'diff-msg';
      msg.textContent = '二进制文件，不支持文本对比（git diff 同款行为）';
      fileBox.appendChild(msg);
      return fileBox;
    }
    if (r.tooLarge) {
      const msg = document.createElement('div');
      msg.className = 'diff-msg';
      msg.textContent = '文件过大（' + (r.size / 1048576).toFixed(1) + ' MB），超出 20MB 对比限制';
      fileBox.appendChild(msg);
      return fileBox;
    }
    if (!r.hunks || !r.hunks.length) {
      const msg = document.createElement('div');
      msg.className = 'diff-msg';
      msg.textContent = '无内容差异';
      fileBox.appendChild(msg);
      return fileBox;
    }
    const table = document.createElement('table');
    table.className = 'diff-table' + (viewMode === 'unified' ? ' diff-table-unified' : '') + (isProse ? ' diff-font-prose' : ' diff-font-mono');
    const colCount = viewMode === 'unified' ? 3 : 4;
    const scope={projectRoot:root,repoRoot:r.snapshot?.root||root,generation:rootGeneration,seq:diffSeq,table};let hunkBusy=false;
    // table-layout:fixed 的列宽只看第一行/colgroup；首行是 colspan 的 hunk 行，
    // 不加 colgroup 会列宽均分 → 行号列撑成 1/4 窗口宽（大片空白根因）
    const cg = document.createElement('colgroup');
    cg.innerHTML = viewMode === 'unified'
      ? '<col class="c-ln"><col class="c-num"><col class="c-unified">'
      : '<col class="c-old"><col class="c-ln"><col class="c-num"><col class="c-new">';
    table.appendChild(cg);
    r.hunks.forEach((h, hIdx) => {
      const sep = document.createElement('tr');
      sep.className = 'diff-hunk-gap' + (hIdx > 0 ? ' has-gap' : '');
      const hAdds = h.incomplete ? 0 : h.rows.filter((x) => x.type === 'add').length;
      const hDels = h.incomplete ? 0 : h.rows.filter((x) => x.type === 'del').length;
      const statHtml = (hAdds || hDels)
        ? `<span class="diff-hunk-stat">${hAdds ? `<span class="a">+${hAdds}</span>` : ''}${hDels ? `<span class="d">-${hDels}</span>` : ''}</span>`
        : '';
      // 用内层 .diff-hunk-inner 承接 flex，避免直接在 td 上写 display:flex 破坏 colspan 通栏宽度
      sep.innerHTML = `<td colspan="${colCount}"><div class="diff-hunk-inner"><span class="diff-hunk-caret" aria-hidden="true">▾</span><span class="diff-hunk-range">@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@</span>${statHtml}<span class="hint"></span></div></td>`;
      const inner = sep.querySelector('.diff-hunk-inner');
      if(h.incomplete){const notice=document.createElement('span');notice.className='diff-limit-note';notice.textContent=' · 未精确对齐，不计入增删';notice.title=h.reason||restricted||'';inner.appendChild(notice);}
      if (act && act.onHunk && !restricted && !h.incomplete && !h.eofChanged) {
        // 多文件视图里每个文件的侧可能不同（有的已暂存、有的没有）→ 先用结果自带的 side，
        // 没有再按文件解析（同一个文件「已暂存 + 未暂存」两块并排时，只能靠 r.side 区分）
        const side = r.side || (act.sideOf ? act.sideOf(r.file) : act.side);
        const box = document.createElement('span');
        box.className = 'hunk-actions';
        const mk = (iconSvg, label, kind, title, danger) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'vt-btn hunk-act' + (danger ? ' danger' : '');
          b.innerHTML = iconSvg + ' ' + esc(label);
          b.title = title;
          b.disabled=!r.snapshot?.snapshotId||!h.hunkId;
          if(b.disabled)b.title='缺少原展示版本，请刷新差异';
            b.onclick = async(e) => { e.stopPropagation();if(hunkBusy)return;hunkBusy=true;const buttons=[...table.querySelectorAll('.hunk-act')];buttons.forEach(button=>button.disabled=true);try{await act.onHunk(r.file,kind,{snapshotId:r.snapshot.snapshotId,hunkId:h.hunkId,operationId:crypto.randomUUID()},scope);}catch(error){MI.toast(String(error.message||error),'err');}finally{hunkBusy=false;if(table.isConnected)buttons.forEach(button=>button.disabled=false);} };
          box.appendChild(b);
        };
        if (side === 'unstaged') {
          mk(IC.plus, '暂存此块', 'stage', '只把这一块加进暂存区（git add -p 的那一步）');
          mk(IC.rollback, '回退此块', 'revert', '只把工作区的这一块改回暂存区的样子（丢弃这处修改）', true);
        } else if (side === 'staged') {
          mk(IC.minus, '取消暂存此块', 'unstage', '把这一块从暂存区撤出来，改动仍留在工作区');
        }
        inner.appendChild(box);
      }
      table.appendChild(sep);
      const displayRows = prepareDiffRows(h.rows, viewMode);
      const rows = [], batchSize = 200;
      const anchor = document.createElement('tr');anchor.className='diff-hunk-more';anchor.hidden=true;
      const moreCell=document.createElement('td');moreCell.colSpan=colCount;
      const more=document.createElement('button');more.className='vt-btn';moreCell.appendChild(more);anchor.appendChild(moreCell);table.appendChild(anchor);
      let rendered=0;
      const appendBatch=()=>{
        const fragment=document.createDocumentFragment(),end=Math.min(rendered+batchSize,displayRows.length);
        for(;rendered<end;rendered++){
          const row=displayRows[rendered],tr=document.createElement('tr');
          const rowCls = [];
          if(row.type==='unresolved')rowCls.push('diff-unresolved-row');
          if(row.fence)rowCls.push('diff-in-fence');
          if(!row.aText&&!row.bText)rowCls.push('diff-blank-row');
          if(rowCls.length)tr.className=rowCls.join(' ');
          if(row.type==='unresolved')tr.title='此区域未能精确对齐，两侧原文不代表逐行相等';

          if (viewMode === 'unified') {
            const isDel = row.type === 'del', isAdd = row.type === 'add';
            const cls = isDel ? 'del' : isAdd ? 'add' : row.type === 'unresolved' ? 'unresolved' : 'ctx';
            const rawText = isAdd ? row.bText : row.aText;
            const noEof = isAdd ? row.bNoNewline : row.aNoNewline;
            const lnTd = document.createElement('td'); lnTd.className = 'ln ' + cls; lnTd.textContent = row.aNum || '';
            const numTd = document.createElement('td'); numTd.className = 'num ' + cls; numTd.textContent = row.bNum || '';
            const codeTd = document.createElement('td'); codeTd.className = (isAdd ? 'new ' : 'old ') + 'unified-code ' + cls;
            if (row.type === 'unresolved') {
              codeTd.textContent = rawText ?? '';
            } else if ((isDel || isAdd) && row.pairText != null) {
              const [aH, bH] = isDel
                ? buildInlineDiffHtml(row.aText, row.pairText, mdSoft, row.fence)
                : buildInlineDiffHtml(row.pairText, row.bText, mdSoft, row.fence);
              codeTd.innerHTML = isDel ? aH : bH;
            } else {
              codeTd.innerHTML = styleDiffMdSegment(rawText, mdSoft, row.fence);
            }
            if (noEof) { const note = document.createElement('span'); note.className = 'diff-eof-note'; note.textContent = ' ⏎ 无末尾换行'; codeTd.appendChild(note); }
            tr.append(lnTd, numTd, codeTd);
          } else {
            const oldCls = row.type === 'mod' ? 'del' : row.type === 'add' ? 'empty' : row.type;
            const newCls = row.type === 'mod' ? 'add' : row.type === 'del' ? 'empty' : row.type;
            let aHtml = null, bHtml = null;
            if (row.type === 'mod') {
              [aHtml, bHtml] = buildInlineDiffHtml(row.aText, row.bText, mdSoft, row.fence);
            } else if (row.type !== 'unresolved') {
              aHtml = oldCls === 'empty' ? '' : styleDiffMdSegment(row.aText, mdSoft, row.fence);
              bHtml = newCls === 'empty' ? '' : styleDiffMdSegment(row.bText, mdSoft, row.fence);
            }
            const specs = [
              ['old ' + oldCls, row.aText, row.aNoNewline, aHtml],
              ['ln ' + oldCls, row.aNum || '', false, null],
              ['num ' + newCls, row.bNum || '', false, null],
              ['new ' + newCls, row.bText, row.bNoNewline, bHtml],
            ];
            for (const [cls, text, noEof, html] of specs) {
              const td = document.createElement('td');
              td.className = cls;
              if (html != null) td.innerHTML = html;
              else td.textContent = text ?? '';
              if (noEof) { const note = document.createElement('span'); note.className = 'diff-eof-note'; note.textContent = ' ⏎ 无末尾换行'; td.appendChild(note); }
              tr.appendChild(td);
            }
          }
          rows.push(tr);fragment.appendChild(tr);
        }
        table.insertBefore(fragment,anchor);anchor.hidden=rendered>=displayRows.length;
        more.textContent='继续显示 '+Math.min(batchSize,displayRows.length-rendered)+' 行（已显示 '+rendered+' / '+displayRows.length+'）';
      };
      // 折叠必须避免创建隐藏DOM；即使展开整文件变更，一次也只绘制200行，保留完整行号与hunk身份。
      const setOpen=open=>{
        sep.dataset.open=open?'1':'';
        sep.querySelector('.hint').textContent=open?'':'（点击展开 '+h.rows.length+' 行）';
        if(open&&!rendered)appendBatch();
        rows.forEach(tr=>{tr.style.display=open?'':'none';});anchor.hidden=!open||rendered>=displayRows.length;
      };
      more.onclick=event=>{event.stopPropagation();appendBatch();};
      sep.onclick=()=>setOpen(!sep.dataset.open);
      setOpen(h.rows.length <= 30);
    });
    fileBox.appendChild(table);
    return fileBox;
  }

  // 整页 diff 视图（编辑区）：单个结果或数组（多文件堆叠）
  function renderDiffView(rs, label, act) {
    // 浏览器/依赖图占主区会盖住编辑区：diff 显示前先让位（log 底部停靠不挡，不动）
    if (window.App) {
      const tool = App.getTool();
      if (['browser', 'clipboard', 'quick-launch', 'bookshelf'].includes(tool)) App.backToEditor();
    }
    const list = Array.isArray(rs) ? rs : [rs];
    const view = document.getElementById('viewer');
    const empty = document.getElementById('empty-state');
    empty.classList.remove('visible');
    view.innerHTML = '';
    const wrap = document.createElement('div');
    wrap.className = 'diff-wrap';

    const adds = list.reduce((n, r) => n + countAdd(r.hunks), 0);
    const dels = list.reduce((n, r) => n + countDel(r.hunks), 0);
    const totalChg = adds + dels;
    const pipAdds = totalChg ? Math.round((adds / totalChg) * 5) : 0;
    const pipDels = totalChg ? 5 - pipAdds : 0;
    const pipHtml = totalChg
      ? `<span class="df-stat-bar" aria-hidden="true">${'<i class="a"></i>'.repeat(pipAdds)}${'<i class="d"></i>'.repeat(pipDels)}</span>`
      : '';
    const limited=list.some(r=>r.completeness==='incomplete'||r.hunks?.some(h=>h.incomplete));
    const head = document.createElement('div');
    head.className = 'diff-head';
    const pathEl = document.createElement('span');
    pathEl.className = 'df-path';
    if (list.length === 1) {
      const { dir, name } = splitDiffPath(list[0].file);
      pathEl.title = String(list[0].file || '');
      pathEl.innerHTML = (dir ? `<span class="df-path-dir">${esc(dir)}</span>` : '') + `<span class="df-path-name">${esc(name)}</span>`;
    } else {
      pathEl.innerHTML = `<span class="df-path-name">${esc(list.length + ' 个文件')}</span>`;
    }
    const metaEl = document.createElement('span');
    metaEl.className = 'df-meta';
    metaEl.innerHTML = (label ? `<span class="df-label">${esc(label)}</span>` : '') +
      `<span class="df-stats">${limited ? '<span class="df-limited">已确认 </span>' : ''}<span class="df-stat-add">+${adds}</span><span class="df-stat-sep">/</span><span class="df-stat-del">-${dels}</span>${pipHtml}${limited ? '<span class="df-limited"> · 另有未决区域</span>' : ''}</span>`;
    head.append(pathEl, metaEl);

    let viewMode = 'split';
    let fontMode = list.length && list.every((r) => isDiffProseFile(r.file)) ? 'prose' : 'mono';
    const bodyEl = document.createElement('div');
    bodyEl.className = 'diff-body';
    const nav = makeHunkNav();
    const renderTables = () => {
      bodyEl.innerHTML = '';
      bodyEl.classList.toggle('is-unified', viewMode === 'unified');
      // 只有一个文件时顶部已经写了路径 + 侧别 → 表格里不再重复一遍
      for (const r of list) bodyEl.appendChild(buildDiffTable(r, act, { hideTitle: list.length === 1, viewMode, fontMode }));
      hunkNavIdx = 0;
      const gaps = bodyEl.querySelectorAll('.diff-hunk-gap');
      const navLabel = nav.querySelector('.df-nav-label');
      if (navLabel) navLabel.textContent = gaps.length ? '1/' + gaps.length : '';
    };

    const controls = document.createElement('span');
    controls.className = 'df-controls';
    const mkSeg = (items, getCur, onPick, ariaLabel) => {
      const seg = document.createElement('span');
      seg.className = 'df-seg';
      seg.setAttribute('role', 'group');
      seg.setAttribute('aria-label', ariaLabel);
      const btns = items.map(([val, text, tip]) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = text;
        b.title = tip;
        b.classList.toggle('active', getCur() === val);
        b.onclick = () => {
          if (getCur() === val) return;
          onPick(val);
          btns.forEach((x, idx) => x.classList.toggle('active', items[idx][0] === val));
          renderTables();
        };
        seg.appendChild(b);
        return b;
      });
      return seg;
    };
    controls.appendChild(mkSeg(
      [['split', '并排', '左右分栏并排对照'], ['unified', '统一', '全宽单栏阅读（长中文文档更整洁）']],
      () => viewMode, (v) => { viewMode = v; }, '对比视图模式'
    ));
    controls.appendChild(mkSeg(
      [['prose', '文档', '清爽无衬线文档排版（代码块保持等宽）'], ['mono', '等宽', '等宽代码字体']],
      () => fontMode, (v) => { fontMode = v; }, '差异字体'
    ));
    head.appendChild(controls);
    head.appendChild(nav);
    if(act?.onHunk){const operationRoot=root,epoch=rootGeneration,seq=diffSeq;const reload=document.createElement('button');reload.className='vt-btn diff-refresh';reload.textContent='刷新差异';reload.onclick=async()=>{if(root!==operationRoot||rootGeneration!==epoch||diffSeq!==seq)return;reload.disabled=true;await refresh();if(root!==operationRoot||rootGeneration!==epoch||diffSeq!==seq)return;if(new Set(list.map(r=>r.file)).size>1){await diffChecked(new Set(list.map(r=>r.file)));return;}const c=state?.changed?.find(c=>c.file===list[0].file);if(c)await showFileDiff(c);else closeDiffView();};head.appendChild(reload);}
    // 关闭对比视图：回到编辑器（PyCharm 式，不再用「返回」）
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'vt-btn';
    close.innerHTML = IC.close;
    close.setAttribute('aria-label', '关闭对比视图');
    close.title = '关闭对比视图 (Esc)';
    close.onclick = closeDiffView;
    head.appendChild(close);
    wrap.appendChild(head);

    renderTables();
    wrap.appendChild(bodyEl);
    view.appendChild(wrap);
    // Esc 关闭
    document.addEventListener('keydown', escCloseDiff);
  }
  function escCloseDiff(e) {
    if (e.key !== 'Escape') return;
    const ae = document.activeElement;
    if (ae && (/^(TEXTAREA|INPUT)$/.test(ae.tagName) || ae.isContentEditable)) return;
    if (Modal.stack.length) return; // 有弹窗时让位
    closeDiffView();
  }
  function closeDiffView() {
    document.removeEventListener('keydown', escCloseDiff);
    const view = document.getElementById('viewer');
    if (!view || !view.querySelector('.diff-wrap')) return;
    const t = Viewer.activeTab;
    if (t) { Viewer.activate(Viewer.openTabs.indexOf(t)); }
    else { view.innerHTML = ''; document.getElementById('empty-state').classList.add('visible'); }
  }

  function esc(s) {
    const d = document.createElement('div');
    d.textContent = s == null ? '' : String(s);
    return d.innerHTML;
  }
  function fmtDate(ts) {
    const d = new Date(ts);
    const now = Date.now();
    const diff = now - ts;
    if (diff < 60e3) return '刚刚';
    if (diff < 3600e3) return Math.floor(diff / 60e3) + ' 分钟前';
    if (diff < 86400e3) return Math.floor(diff / 3600e3) + ' 小时前';
    if (diff < 7 * 86400e3) return Math.floor(diff / 86400e3) + ' 天前';
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  function countAdd(hunks) {
    return (hunks || []).reduce((n, h) => n + h.rows.filter((r) => r.type === 'add').length, 0);
  }
  function countDel(hunks) {
    return (hunks || []).reduce((n, h) => n + h.rows.filter((r) => r.type === 'del').length, 0);
  }

  // ---------- 键盘导航（↑↓ 选择 + Enter 差异预览） ----------
  let gitSelIdx = -1;
  const navRows = () => filesEl ? [...filesEl.querySelectorAll('.git-file')]
    .filter((r) => {
      // 跳过折叠分组里的行（组容器 display:none，行自身不变）
      let n = r.parentElement;
      while (n && n !== filesEl) {
        if (n.style && n.style.display === 'none') return false;
        n = n.parentElement;
      }
      return true;
    }) : [];
  function setGitSel(i) {
    const items = navRows();
    if (!items.length) return;
    gitSelIdx = Math.max(0, Math.min(i, items.length - 1));
    items.forEach((r, k) => r.classList.toggle('key-nav-sel', k === gitSelIdx));
    try { items[gitSelIdx].scrollIntoView({ block: 'nearest' }); } catch {}
  }
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
    if (!['ArrowUp', 'ArrowDown', 'Enter'].includes(e.key)) return;
    if (!isOpen()) return;
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    if (t && t.closest && t.closest('.cm-editor')) return;
    const items = navRows();
    if (!items.length) return;
    e.preventDefault();
    if (e.key === 'ArrowDown') { setGitSel(gitSelIdx < 0 ? 0 : gitSelIdx + 1); return; }
    if (e.key === 'ArrowUp') { setGitSel(gitSelIdx < 0 ? items.length - 1 : gitSelIdx - 1); return; }
    if (e.key === 'Enter' && gitSelIdx >= 0) {
      const row = items[gitSelIdx];
      row.click();
    }
  });

  // ---------- 浮动小菜单（提交消息历史 / 提交并推送 选项）----------
  function closeFloatMenu() {
    const m = document.getElementById('git-float-menu');
    if (m) m.remove();
    document.removeEventListener('mousedown', onFloatMenuOutside, true);
  }
  function onFloatMenuOutside(e) {
    const m = document.getElementById('git-float-menu');
    if (m && !m.contains(e.target)) closeFloatMenu();
  }
  function openFloatMenu(anchor, items) {
    closeFloatMenu();
    const menu = document.createElement('div');
    menu.id = 'git-float-menu';
    menu.className = 'git-float-menu'; menu.setAttribute('role', 'menu');
    menu.onkeydown = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeFloatMenu(); anchor.focus(); } };
    for (const it of items) {
      if (it.sep) {
        const sep = document.createElement('div');
        sep.className = 'git-float-sep';
        sep.setAttribute('role', 'separator');
        menu.appendChild(sep);
        continue;
      }
      const d = document.createElement('div');
      // `checked` 不为 undefined 的条目 = **可勾选的状态项**（分组方式 / 显示开关）：
      //   渲染成「固定宽勾选列 + 文字」，并把当前项高亮（.on）—— 只靠一个 ✓ 字符，
      //   用户看不出当前选的是哪个（2026-09-27："不能很好的看出当前选择的状态"）。
      const isCheck = it.checked !== undefined;
      d.className = 'ctx-item' + (it.danger ? ' danger' : '') + (it.header ? ' ctx-title' : '')
        + (isCheck ? ' ctx-check' + (it.checked ? ' on' : '') : '')
        + (!isCheck && it.icon ? ' ctx-with-ic' : '');
      if (isCheck) {
        const ck = document.createElement('span');
        ck.className = 'ck';
        ck.innerHTML = it.checked ? IC.checkSm : '';
        const tx = document.createElement('span');
        tx.className = 'tx';
        tx.textContent = it.label;
        d.appendChild(ck);
        d.appendChild(tx);
      } else if (it.icon) {
        const ic = document.createElement('span');
        ic.className = 'ctx-ic';
        ic.setAttribute('aria-hidden', 'true');
        ic.innerHTML = it.icon;
        const tx = document.createElement('span');
        tx.className = 'tx';
        tx.textContent = it.label;
        d.appendChild(ic);
        d.appendChild(tx);
      } else {
        d.textContent = it.label;
      }
      d.title = it.title || it.label;
      d.setAttribute('role', it.header ? 'presentation' : 'menuitem');
      if (it.disabled) { d.classList.add('disabled'); d.setAttribute('aria-disabled', 'true'); }
      if (!it.header && !it.disabled) { d.tabIndex = 0; d.onclick = () => { closeFloatMenu(); it.run(); }; d.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); d.click(); } }; }
      menu.appendChild(d);
    }
    document.body.appendChild(menu);
    menu.querySelector('.ctx-item[tabindex]')?.focus();
    const r = anchor.getBoundingClientRect();
    const w = menu.offsetWidth, h = menu.offsetHeight;
    menu.style.left = Math.max(6, Math.min(r.right - w, window.innerWidth - w - 8)) + 'px';
    menu.style.top = Math.min(r.bottom + 2, window.innerHeight - h - 8) + 'px';
    setTimeout(() => document.addEventListener('mousedown', onFloatMenuOutside, true), 0);
  }

  // 提交消息历史（🕘）：最近用过的提交消息，点击填充（全局，与 PyCharm 的 Recent Messages 一致）
  function openHistoryMenu(anchor) {
    const list = loadMsgHistory();
    if (!list.length) { MI.toast('还没有历史提交消息', 'err'); return; }
    const msgEl = document.getElementById('commit-msg');
    const items = [{ label: '最近提交消息', header: true }];
    for (const m of list.slice(0, 12)) {
      items.push({
        label: (m.split('\n')[0] || '(空)').slice(0, 60),
        run: () => {
          if (!msgEl) return;
          amendBackup = null;
          msgEl.value = m;
          commitMsg = m;
          lastDraft = m;
          saveDraft(m);
          focusMessage();
        },
      });
    }
    items.push({ label: '清空历史', danger: true, run: () => {
      try { localStorage.removeItem(MSG_HIST_KEY); } catch {}
    } });
    openFloatMenu(anchor, items);
  }

  // 「提交并推送」下拉：其他远程 / 强制推送
  async function openPushMenu(anchor) {
    const items = [{ label: '提交并推送', run: () => doCommit(true) }];
    let remotes = [];
    try { const r = await window.myIDE.git.listRemotes(root); remotes = (r && r.remotes) || []; } catch {}
    if (remotes.length > 1) {
      items.push({ label: '提交并推送到…', header: true });
      for (const rm of remotes) items.push({ label: rm.name, run: () => doCommit(true, { remote: rm.name }) });
    }
    items.push({
      label: '提交并安全强推（--force-with-lease）',
      title: '以本地记录的远程分支为租约：上次拉取后远程又被别人推过 → 推送被拒绝（比裸 --force 安全）',
      danger: true,
      run: async () => {
        const yes = await Modal.confirm('安全强推（--force-with-lease）',
          '会覆盖远程分支上你本地已知的提交。若别人在你上次拉取之后推过新内容，推送会被拒绝（不会丢别人的工作）。\n\n确定继续吗？');
        if (yes) doCommit(true, { lease: true });
      },
    });
    openFloatMenu(anchor, items);
  }

  // ---------- 修正上次提交（amend）：勾选时自动回填上次的提交消息 ----------
  async function onAmendToggle() {
    const el = document.getElementById('commit-amend');
    const msgEl = document.getElementById('commit-msg');
    if (!el || !msgEl) return;
    const hist = document.getElementById('commit-history');
    if (el.checked) {
      if (amendBackup === null) amendBackup = msgEl.value;
      const r = await window.myIDE.git.log(root, 1).catch(() => null);
      const last = r && r.commits && r.commits[0] ? r.commits[0].fullMessage : '';
      if (last) {
        msgEl.value = last;
        commitMsg = last;
        lastDraft = last;
        if (hist) hist.classList.add('active');
      } else {
        MI.toast('没有可修正的提交', 'err');
        el.checked = false;
      }
    } else if (amendBackup !== null) {
      msgEl.value = amendBackup;
      commitMsg = amendBackup;
      lastDraft = amendBackup;
      amendBackup = null;
      if (hist) hist.classList.remove('active');
    }
    syncCleanClass();
  }

  // ---------- 初始化（静态面板事件绑定） ----------
  function init() {
    filesEl = document.getElementById('cd-files');
    if (!filesEl) return;
    loadPreCfg();   // M5：提交前检查配置（按项目，懒加载一次；切项目时重载）
    const msg = document.getElementById('commit-msg');
    if (msg) {
      // 草稿优先（按项目持久化）——此前 commitMsg 只在内存里，刷新一次就丢
      const draft = loadDraft();
      msg.value = draft || commitMsg;
      commitMsg = msg.value;
      lastDraft = msg.value;
      msg.addEventListener('input', () => {
        commitMsg = msg.value;
        lastDraft = msg.value;
        scheduleDraftSave(msg.value);
        syncCleanClass();
      });
      msg.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); doCommit(false); }
      });
    }
    const ok = document.getElementById('cm-ok');
    if (ok) ok.onclick = () => doCommit(false);
    const okp = document.getElementById('cm-ok-push');
    if (okp) okp.onclick = () => doCommit(true);
    const okm = document.getElementById('cm-ok-push-menu');
    if (okm) okm.onclick = () => openPushMenu(okm);
    const amd = document.getElementById('commit-amend');
    if (amd) amd.onchange = onAmendToggle;
    const hst = document.getElementById('commit-history');
    if (hst) hst.onclick = () => openHistoryMenu(hst);
    // 「⋯ 更多」：本次作者 / 提交前检查（原来在工具行占了两个图标位）
    const cm = document.getElementById('commit-more');
    if (cm) cm.onclick = () => openCommitMoreMenu(cm);
    // M5：Sign-off 勾选（持久化）+ 提交前检查 / 作者入口
    const so = document.getElementById('commit-signoff');
    if (so) {
      so.checked = signoff;
      so.onchange = () => { signoff = !!so.checked; saveUiPrefs(); };
    }
    // ⚠ 「提交前 / 作者」两个按钮现在由 buildToolbar 每次重建时创建并绑定（见那里的说明），
    //   这里不能再按 id 绑一次 —— render() 之后拿到的是新节点，绑旧节点等于没绑。
    const pull = document.getElementById('cd-pull');
    if (pull) pull.onclick = () => doPull('ff');
    const pullOptions = document.getElementById('cd-pull-options');
    if (pullOptions) pullOptions.onclick = (e) => openPullMenu(e.currentTarget);
    const push = document.getElementById('cd-push');
    if (push) push.onclick = () => doPush();
    // 搁置 / 远程 / 日志 已在 buildToolbar 里创建并直接绑好 handler（它们随 render 重建，
    // 不能在这里按 id 绑一次 —— 重建后就是新节点了）
    const br = document.getElementById('cd-branch');
    if (br) br.onclick = () => openBranchDialog();
  }
  init();

  // 提交工具窗口是否可见（支持与浏览器/Git 日志等主编辑区工具同时可见；无 App 时回退查 DOM）
  function isOpen() {
    if (window.App && typeof App.isSidePanelVisible === 'function') return App.isSidePanelVisible('git');
    if (window.App && App.getTool) return App.getTool() === 'git';
    const p = document.getElementById('panel-git');
    return !!p && !p.classList.contains('hidden');
  }

  return {
    refresh, openCommit, closeDialog, isOpen, syncVisible, openBranchDialog, openRemoteDialog, cancelDiff,
    buildDiffTable, makeHunkNav, renderDiffView, closeDiffView, esc, fmtDate, countAdd, countDel,
    doPull, doPush, updateAheadBehind,
    doCommit, focusMessage, setAllCollapsed, openCommitMoreMenu, openViewOptionsMenu, closeFloatMenu,
    get rootDir() { return root; },
    set rootDir(v) {
      if (v !== root) {
        state=null;checked.clear();knownFiles.clear();op=null;conflictFiles=[];
        lastTracked=null;lastTrackedVersion=null;lastTrackedRoot=null;panelDirty=false;
        // 切项目：输入框里若还是上一个项目的草稿（用户没改过），换成新项目的草稿
        const msgEl = document.getElementById('commit-msg');
        if (msgEl && msgEl.value === lastDraft) {
          const d = loadDraftFor(v);
          msgEl.value = d;
          commitMsg = d;
          lastDraft = d;
        }
        amendBackup = null;
        // M5：提交前检查配置随项目；作者覆盖是"这一次"的临时状态 → 切项目即失效
        loadPreCfg();
        authorOverride = null;
        updateAuthorBtn();
        const amd = document.getElementById('commit-amend');
        if (amd) amd.checked = false;
        const hist = document.getElementById('commit-history');
        if (hist) hist.classList.remove('active');
      }
      root = v;rootGeneration++;refreshSeq++;refreshActive=null;refreshBusy(false);cancelDiff();closeFloatMenu();showSyncNotice(null);
      // ⚠ 「忽略的文件」是**整个会话缓存**的（ignoredFiles/ignoredAll），不随 root 走：
      //   切项目不清会让新项目显示上一个项目的忽略清单（自检截图抓到过：新仓库里列出 48 个忽略文件）。
      invalidateIgnored();
      loadCls();   // 变更列表随项目：切项目要换成该项目自己的列表（异步，读完自己 render）
    },
    // 变更列表（M1）：给测试/自检用的读写口
    openChangelistDialog, clMoveTo, clSetActive, clNameOf, clListOf,
    // M4：进行中的 Git 操作与冲突解决（给测试/自检用的读写口）
    openConflictDialog, doContinue, doSkip, doAbort, buildOpBar, closeFloatMenu,
    // M5：提交前检查 / Sign-off / 作者覆盖（给测试与自检用的读写口）
    openPrecheckDialog, openAuthorDialog, openIgnoreDialog, runPreChecks, showPreCheckResult, appendSignoff,
    // 分组方式切换（按目录 ↔ 平铺）：给测试与自检一个稳定入口，不用去猜工具行的索引
    toggleGroupByDir() { groupByDir = !groupByDir; saveUiPrefs(); render(); },
    get groupByDir() { return groupByDir; },
    // 「忽略的文件」显示开关（真隐藏）：同上，给测试与自检一个入口
    toggleShowIgnored() { setShowIgnored(!showIgnored); },
    get showIgnored() { return showIgnored; },
    set showIgnored(v) { setShowIgnored(v); },
    get preCfg() { return Object.assign({}, preCfg, { commands: preCfg.commands.slice() }); },
    set preCfg(v) { preCfg = pcNormalize(v); },
    get signoff() { return signoff; },
    set signoff(v) { signoff = !!v; saveUiPrefs(); const el = document.getElementById('commit-signoff'); if (el) el.checked = signoff; },
    get authorOverride() { return authorOverride ? Object.assign({}, authorOverride) : null; },
    set authorOverride(v) { authorOverride = v || null; updateAuthorBtn(); },
    loadPreCfg,
    get op() { return op ? Object.assign({}, op) : null; },
    set op(v) { op = v; render(true); },
    get conflicts() { return conflictFiles.slice(); },
    set conflicts(v) { conflictFiles = Array.isArray(v) ? v : []; render(true); },
    get changelists() { return JSON.parse(JSON.stringify(cls)); },
    set changelists(v) { cls = clNormalize(v); saveCls(); render(true); },
    get activeChangelist() { return cls.active; },
    reloadChangelists: () => loadCls(),
  };
})();
window.GitPanel = GitPanel;
