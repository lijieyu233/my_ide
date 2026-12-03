// git-log.js —— Git 日志工具窗口（PyCharm Alt+9）：SVG 彩色提交图 + 提交详情双栏
// 停靠 #content 底部（编辑器在上）；数据来自 git-service.logGraph（拓扑序 + 分支头映射）
const GitLog = (() => {
  const panel = document.getElementById('git-log-panel');
  const listEl = document.getElementById('gl-list');
  const rightEl = document.getElementById('gl-right');
  const refSel = document.getElementById('gl-ref');
  const authorEl = document.getElementById('gl-author');
  const searchEl = document.getElementById('gl-search');

  const RH = 38;   // 行高（两行文本：消息 + 元信息）
  const LW = 14;   // 车道间距
  const DOT = 4;   // 提交点半径
  const PALETTE = ['#e06c75', '#61afef', '#98c379', '#e5c07b', '#c678dd', '#56b6c2', '#d19a66', '#ff6b81', '#4fd6be', '#8ba3d8'];
  const PALETTE_VARS = ['--accent', '--green', '--syn-kw', '--yellow', '--red', '--syn-op', '--syn-fn', '--syn-str', '--syn-num', '--syn-var'];
  function themePalette() {
    try {
      const cs = document.body ? getComputedStyle(document.body) : null;
      if (cs) {
        const vals = PALETTE_VARS.map((v, idx) => cs.getPropertyValue(v).trim() || PALETTE[idx % PALETTE.length]);
        if (vals.some(Boolean)) return vals;
      }
    } catch {}
    return PALETTE;
  }

  let root = null;
  let refreshEpoch=0,refreshPending=null,renderedHistory=null;
  let opened = false;
  let commits = [];
  let branchHeads = {}; // oid -> [分支名]
  let headOid = null;
  let currentBranch = '';
  let truncated = false;
  let limit = 500;
  let refFilter = null;      // null=所有分支 / 'HEAD' / 分支名
  let authorQ = '';
  let searchQ = '';
  let selOid = null;
  let selectedFile = null, detailOid = null, detailComplete = false, detailSeq = -1;
  let selSeq = 0;            // 异步竞态防护：详情请求序号
  let graph = null;          // buildGraph 结果 {rows, maxLanes}
  let pathFilter = null;     // 文件历史模式：仅显示改动该文件的提交（树右键「显示历史」）
  let cmp = null;            // 分支对比模式：{ a, b, data }（⇄ 按钮）
  let cmpSeq = 0;            // 对比请求竞态防护
  let selectTimer=null,selectWake=null,diffRequest=0;
  function cancelSelection(){clearTimeout(selectTimer);selectWake?.();selectWake=null;}
  const detailCache=new Map(),diffCache=new Map();let diffBytes=0;
  function memoDetail(project,oid){const key=project+'\0'+oid;let pending=detailCache.get(key);if(!pending){pending=window.myIDE.git.commitFiles(project,oid);detailCache.set(key,pending);while(detailCache.size>32)detailCache.delete(detailCache.keys().next().value);pending.then(result=>{if(result?.error&&detailCache.get(key)===pending)detailCache.delete(key);},()=>detailCache.delete(key));}return pending;}
  async function memoDiff(project,oid,file){const key=project+'\0'+oid+'\0'+file;const hit=diffCache.get(key);if(hit){diffCache.delete(key);diffCache.set(key,hit);return hit.result;}const result=await window.myIDE.git.diffCommit(project,oid,file);if(project===root&&result&&!result.error){const bytes=JSON.stringify(result).length*2;if(bytes<=4*1024*1024){diffBytes-=diffCache.get(key)?.bytes||0;diffCache.set(key,{result,bytes});diffBytes+=bytes;while(diffCache.size>16||diffBytes>8*1024*1024){const first=diffCache.keys().next().value;diffBytes-=diffCache.get(first).bytes;diffCache.delete(first);}}}return result;}

  const esc = (s) => GitPanel.esc(s);
  const fmtDate = (ts) => GitPanel.fmtDate(ts);
  const laneColor = (lane, palette) => { const p = palette || themePalette(); return p[lane % p.length]; };
  // 分支 → 颜色：当前分支走 CSS 的 .cur（强调色），其余按名字散列到调色板。
  // 用户反馈"分支树这里好像没能很好区分不同分支"——同一行挂两个分支时，光看名字不够快。
  const branchColor = (name, palette) => {
    if (!name || name === currentBranch) return null;
    let h = 0;
    for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
    const p = palette || themePalette();
    return p[h % p.length];
  };
  // 当前分支（HEAD）可达的提交集合：不在集合里的行整体压暗 —— 一眼分得清"我这条线"和"别的分支的历史"
  function reachableFromHead() {
    const byOid = new Map(commits.map((c) => [c.oid, c]));
    const seen = new Set();
    if (!headOid) return new Set(commits.map((c) => c.oid));   // 无 HEAD（文件历史模式等）→ 不压暗
    const st = [headOid];
    while (st.length) {
      const o = st.pop();
      if (seen.has(o)) continue;
      seen.add(o);
      const c = byOid.get(o);
      if (c) for (const p of c.parents) st.push(p);
    }
    return seen;
  }
  const laneX = (lane) => lane * LW + LW / 2 + 4;

  // ---------- 车道分配（gitk 式状态机） ----------
  // lanes[i] = 该车道正在等待的提交 oid（null=空闲）；每行输出绘图所需信息
  function buildGraph(cs) {
    const lanes = [];
    const rows = [];
    for (const c of cs) {
      // 等待本提交的车道（可能多个：分叉后又汇到同一提交）
      const waiting = [];
      for (let i = 0; i < lanes.length; i++) if (lanes[i] === c.oid) waiting.push(i);
      let lane;
      const dupWaiters = [];
      if (waiting.length) {
        lane = waiting[0];
        dupWaiters.push(...waiting.slice(1));
      } else {
        lane = lanes.indexOf(null);
        if (lane === -1) { lanes.push(null); lane = lanes.length - 1; }
      }
      const row = { c, lane, dupWaiters, mergeOut: [], collapseTo: null, bornHere: waiting.length === 0 };
      // 先占位本车道（防 merge 父抢走本提交自己尚未写入的车道，导致第二父连线断链）
      lanes[lane] = c.oid;
      // merge 父（第 2+ 父）：开新车道或复用已等待它的车道
      for (let i = 1; i < c.parents.length; i++) {
        const p = c.parents[i];
        let pl = lanes.indexOf(p);
        if (pl === -1) {
          pl = lanes.indexOf(null);
          if (pl === -1) { lanes.push(null); pl = lanes.length - 1; }
        }
        lanes[pl] = p;
        row.mergeOut.push(pl);
      }
      // 重复等待的车道收拢进本车道后释放
      for (const w of dupWaiters) lanes[w] = null;
      // 第一父：延续本车道；若已有车道等待它 → 本车道收拢过去
      const first = c.parents[0] || null;
      if (!first) {
        lanes[lane] = null;
      } else {
        const fl = lanes.indexOf(first);
        if (fl !== -1 && fl !== lane) {
          row.collapseTo = fl;
          lanes[lane] = null;
        } else {
          lanes[lane] = first;
        }
      }
      row.lanesAfter = lanes.slice();
      rows.push(row);
    }
    const maxLanes = rows.reduce((m, r) => Math.max(m, r.lanesAfter.length), 1);
    return { rows, maxLanes };
  }

  // ---------- 提交图 SVG ----------
  function buildGraphSvg(palette) {
    const pal = palette || themePalette();
    const NS = 'http://www.w3.org/2000/svg';
    const W = graph.maxLanes * LW + 10;
    const H = graph.rows.length * RH;
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'gl-svg');
    svg.setAttribute('width', W);
    svg.setAttribute('height', Math.max(H, 1));
    const frag = document.createDocumentFragment();
    const el = (tag, attrs) => {
      const e = document.createElementNS(NS, tag);
      for (const k in attrs) e.setAttribute(k, attrs[k]);
      return e;
    };
    const curve = (x1, y1, x2, y2) => {
      const k = Math.max(6, (y2 - y1) * 0.55);
      return el('path', { d: `M ${x1} ${y1} C ${x1} ${y1 + k}, ${x2} ${y2 - k}, ${x2} ${y2}`, fill: 'none' });
    };
    graph.rows.forEach((row, i) => {
      const y0 = i * RH, y1 = y0 + RH, cy = y0 + RH / 2;
      const L = row.lane;
      const after = row.lanesAfter;
      const before = i > 0 ? graph.rows[i - 1].lanesAfter : null;
      const actAfter = (j) => j < after.length && after[j] != null;
      const actBefore = (j) => !!(before && j < before.length && before[j] != null);
      const vline = (j, ya, yb) => frag.appendChild(el('line', {
        x1: laneX(j), x2: laneX(j), y1: ya, y2: yb, stroke: laneColor(j, pal), 'stroke-width': 1.5,
      }));
      // 1. 穿越线：上边界存在且下边界仍活跃的车道
      for (let j = 0; j < after.length; j++) {
        if (!actAfter(j) || !actBefore(j)) continue;
        if (j === L && row.bornHere) continue;
        vline(j, y0, y1);
      }
      // 2. 本行车道：上方接入 / 下方延伸
      if (!row.bornHere && !actAfter(L)) vline(L, y0, cy);
      if (row.bornHere && actAfter(L)) vline(L, cy, y1);
      // 3. 收拢：重复等待本提交的车道 → 曲线并入
      for (const w of row.dupWaiters) {
        const p = curve(laneX(w), y0, laneX(L), cy);
        p.setAttribute('stroke', laneColor(w, pal));
        p.setAttribute('stroke-width', 1.5);
        frag.appendChild(p);
      }
      // 4. merge 父 / collapse：从提交点曲线到目标车道底部
      for (const to of [...row.mergeOut, ...(row.collapseTo != null ? [row.collapseTo] : [])]) {
        const p = curve(laneX(L), cy, laneX(to), y1);
        p.setAttribute('stroke', laneColor(to, pal));
        p.setAttribute('stroke-width', 1.5);
        frag.appendChild(p);
      }
      // 5. 提交点（合并提交：空心；HEAD：外圈）
      const isMerge = row.c.parents.length > 1;
      const isHead = row.c.oid === headOid;
      if (isMerge) {
        const dot = el('circle', { cx: laneX(L), cy, r: DOT, stroke: laneColor(L, pal), 'stroke-width': 2 });
        // CSS 变量在 SVG 表现属性里不生效（Chromium），空心圆的填充必须走 style
        dot.style.fill = 'var(--bg-panel)';
        frag.appendChild(dot);
      } else {
        frag.appendChild(el('circle', { cx: laneX(L), cy, r: DOT, fill: laneColor(L, pal) }));
      }
      if (isHead) {
        frag.appendChild(el('circle', {
          cx: laneX(L), cy, r: DOT + 2.5, fill: 'none', stroke: laneColor(L, pal), 'stroke-width': 1,
        }));
      }
    });
    svg.appendChild(frag);
    return svg;
  }

  function showCommitCtxMenu(e, c) {
    e.preventDefault();
    e.stopPropagation();
    const menu = document.getElementById('ctx-menu');
    window.App?.resetCtxMenu?.();
    menu.innerHTML = '';
    const mk = (label, fn, danger) => {
      const d = document.createElement('div');
      d.className = 'ctx-item' + (danger ? ' danger' : '');
      d.textContent = label;
      d.onclick = () => { menu.classList.add('hidden'); fn(); };
      menu.appendChild(d);
    };
    mk('↩ 还原此提交（Revert）', async () => {
      const yes = await Modal.confirm('还原提交', `将生成一个反向提交，撤销「${c.message}」的更改。继续吗？`);
      if (!yes) return;
      const r = await window.myIDE.git.revert(root, c.oid);
      if (r.ok) { refresh(); if (window.GitPanel) GitPanel.refresh(); }
      else MI.toast('还原失败: ' + r.error, 'err');
    }, true);
    mk('🍒 摘取此提交（Cherry-pick）', async () => {
      const yes = await Modal.confirm('摘取提交', `将「${c.message}」的变更重放到当前分支并生成新提交。继续吗？`);
      if (!yes) return;
      const r = await window.myIDE.git.cherryPick(root, c.oid);
      if (r.ok) { refresh(); if (window.GitPanel) GitPanel.refresh(); }
      else MI.toast('摘取失败: ' + r.error, 'err');
    }, true);
    mk('🏷 在此提交上新建标签', async () => {
      const name = await Modal.prompt('新建标签', '标签名（指向提交 ' + c.short + '）', '');
      if (!name) return;
      const r = await window.myIDE.git.createTag(root, { name: name.trim(), oid: c.oid });
      if (!r.ok) MI.toast('创建失败: ' + r.error, 'err');
    });
    mk('📋 复制完整哈希', () => { MI.copyText(c.oid); });
    mk('📋 复制提交消息', () => { MI.copyText(c.message); });
    menu.classList.remove('hidden');
    const mw = menu.offsetWidth, mh = menu.offsetHeight;
    menu.style.left = Math.min(e.clientX, window.innerWidth - mw - 8) + 'px';
    menu.style.top = Math.min(e.clientY, window.innerHeight - mh - 8) + 'px';
  }

  // ---------- 列表渲染 ----------
  function renderList() {
    authorEl.disabled=searchEl.disabled=refSel.disabled=false;
    const scroll = listEl.scrollTop;
    const filtered = filteredCommits();
    const countEl = document.getElementById('gl-count');
    if (countEl) {
      countEl.textContent = commits.length
        ? (filtered.length === commits.length ? commits.length + ' 条' : filtered.length + ' / ' + commits.length + ' 条')
        : '';
    }
    graph = buildGraph(filtered);
    listEl.innerHTML = '';
    if (!commits.length) {
      const d = document.createElement('div');
      d.className = 'git-empty';
      d.textContent = '还没有提交';
      listEl.appendChild(d);
      return;
    }
    if (!filtered.length) {
      const d = document.createElement('div');
      d.className = 'git-empty';
      d.textContent = '没有匹配的提交 ';
      const clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.className = 'vt-btn';
      clearBtn.textContent = '清除筛选';
      clearBtn.onclick = () => {
        authorQ = ''; searchQ = '';
        authorEl.value = ''; searchEl.value = '';
        applyFilter();
      };
      d.appendChild(clearBtn);
      listEl.appendChild(d);
      return;
    }
    // ⚡ 单次渲染只读一次主题调色板，消除 2000+ 次 getComputedStyle 样式重算
    const pal = themePalette();
    // 图（绝对定位在列表左列，行文本右移让位）
    const graphW = graph.maxLanes * LW + 10;
    listEl.appendChild(buildGraphSvg(pal));
    const rows = document.createElement('div');
    rows.className = 'gl-rows';
    rows.style.paddingLeft = graphW + 'px';
    const reach = reachableFromHead();
    const byOid = new Map();
    const frag = document.createDocumentFragment();
    graph.rows.forEach((row) => {
      const c = row.c;
      byOid.set(c.oid, c);
      const el = document.createElement('div');
      const off = headOid && !reach.has(c.oid);
      el.className = 'gl-row' + (c.oid === selOid ? ' sel' : '') + (off ? ' off-branch' : '');
      if (off) el.title = '不在当前分支上（别的分支的历史）';
      el.dataset.oid = c.oid;
      const names = branchHeads[c.oid] || [];
      const badges = names.map((b) => {
        const bc = branchColor(b, pal);
        return `<span class="gl-branch${b === currentBranch ? ' cur' : ''}"`
          + (bc ? ` style="--bc:${bc}"` : '') + `>${esc(b)}</span>`;
      }).join('');
      const headBadge = c.oid === headOid ? '<span class="gl-head">HEAD</span>' : '';
      el.innerHTML = `<div class="gl-l1"><span class="gl-msg">${esc(c.message)}</span>${badges}${headBadge}</div>` +
        `<div class="gl-l2"><span class="gl-hash">${c.short}</span><span class="gl-author">${esc(c.author)}</span><span class="gl-date">${fmtDate(c.timestamp)}</span></div>`;
      el.style.top = '0';
      frag.appendChild(el);
    });
    rows.appendChild(frag);
    rows.onclick = (e) => {
      const r = e.target.closest?.('.gl-row');
      if (r && r.dataset.oid) select(r.dataset.oid);
    };
    rows.oncontextmenu = (e) => {
      const r = e.target.closest?.('.gl-row');
      const c = r && byOid.get(r.dataset.oid);
      if (c) showCommitCtxMenu(e, c);
    };
    listEl.appendChild(rows);
    // 加载更多
    if (truncated) {
      const more = document.createElement('button');
      more.className = 'tb-btn gbtn gl-more';
      more.id = 'gl-load-more';
      more.textContent = '加载更多…';
      more.onclick = async () => { limit += 500; await refresh(); };
      rows.appendChild(more);
    }
    listEl.scrollTop = scroll;
  }

  // 文本与图使用同一可见子集，否则 display:none 会让后续文本错配原图的行号。
  // 搜索支持正则：以 / 开头按正则匹配（如 /bug\s*fix/i），失败回退子串
  function filteredCommits() {
    const a = authorQ.trim().toLowerCase();
    const rawQ = searchQ.trim();
    let re = null;
    if (rawQ.startsWith('/')) {
      const m = rawQ.slice(1).match(/^(.*)\/([imu]*)$/s);
      if (m) { try { re = new RegExp(m[1], m[2]); } catch { re = null; } }
    }
    const q = rawQ.toLowerCase();
    return commits.filter((c) => {
      const okA = !a || (c.author + ' ' + (c.email || '')).toLowerCase().includes(a);
      const okQ = !rawQ || (re ? re.test(c.message + ' ' + c.oid + ' ' + c.author)
        : (c.message + ' ' + c.oid).toLowerCase().includes(q));
      return okA && okQ;
    });
  }
  function applyFilter() { if (!cmp && graph) renderList(); }

  // ---------- 右侧详情 ----------
  async function select(oid, preferredFile = null) {
    const c = commits.find((x) => x.oid === oid);
    if (!c || !opened || cmp) return;
    selOid = oid;
    selectedFile = preferredFile; detailOid = oid; detailComplete = false;
    const seq = ++selSeq; detailSeq = seq;
    const project=root;diffRequest++;cancelSelection();
    listEl.querySelectorAll('.gl-row').forEach((el) => el.classList.toggle('sel', el.dataset.oid === oid));
    renderDetailHead(c, null);
    GitPanel.renderDiffView({file:c.short,loading:true},'正在加载提交差异…');
    // 连续键盘/鼠标选择只派发最后一项，不能让过期提交阻塞当前选择。
    await new Promise(resolve=>{selectWake=resolve;selectTimer=setTimeout(()=>{selectWake=null;resolve();},70);});
    if(seq!==selSeq||project!==root||!opened)return;
    let r;try{r=await memoDetail(project,oid);}catch(error){r={error:String(error.message||error)};}
    if (seq !== selSeq||project!==root||!opened) return;
    if(r?.error){renderDetailHead(c,[]);GitPanel.renderDiffView({file:c.short,message:r.error},'提交读取失败');return;}
    const files = (r && r.files) || [];
    selectedFile = files.find(f => f.file === preferredFile)?.file || files[0]?.file || null;
    renderDetailHead(c, files);
    if (!files.length){detailComplete=true;GitPanel.renderDiffView({file:c.short,message:'没有文件变更'},'提交 '+c.short);return;}
    // 刷新/重新打开只在原文件消失时回退到第一个文件。
    loadDetailDiff(oid, selectedFile, c);
  }

  function renderDetailHead(c, files) {
    rightEl.innerHTML = '';
    const head = document.createElement('div');
    head.className = 'gl-dhead';
    const mergeNote = c.parents.length > 1 ? '<div class="gl-merge-note">合并提交 · 与第一父提交比较</div>' : '';
    head.innerHTML = `<div class="gl-dmsg">${esc(c.fullMessage)}</div>
      <div class="gl-dmeta">
        <span class="gl-dhash" title="点击复制完整哈希">${c.oid}</span>
        <span>${esc(c.author)}</span><span>${new Date(c.timestamp).toLocaleString()}</span>
      </div>${mergeNote}`;
    head.querySelector('.gl-dhash').onclick = () => { MI.copyText(c.oid); };
    rightEl.appendChild(head);

    const filesBox = document.createElement('div');
    filesBox.className = 'gl-dfiles';
    if (files == null) {
      filesBox.innerHTML = '<div class="diff-msg">加载文件列表…</div>';
    } else if (!files.length) {
      filesBox.innerHTML = '<div class="diff-msg">没有文件变更</div>';
    } else {
      const ST = { added: ['A', 'added'], modified: ['M', 'modified'], deleted: ['D', 'deleted'] };
      for (const f of files) {
        const [tag, cls] = ST[f.status] || ['?', 'modified'];
        const row = document.createElement('div');
        row.className = 'gl-dfile' + (f.file === selectedFile ? ' sel' : '');
        row.dataset.file = f.file;
        row.innerHTML = `<span class="badge ${cls}">${tag}</span><span class="nm" title="${esc(f.file)}">${esc(f.file)}</span>`;
        row.onclick = () => {
          filesBox.querySelectorAll('.gl-dfile').forEach((x) => x.classList.remove('sel'));
          row.classList.add('sel');
          loadDetailDiff(c.oid, f.file, c);
        };
        filesBox.appendChild(row);
      }
    }
    rightEl.appendChild(filesBox);
  }

  // 文件 diff 渲染到右侧主窗口（编辑区，PyCharm 式），不放底部小区域
  async function loadDetailDiff(oid, file, commit) {
    if (!opened || cmp || oid !== selOid || !commits.some(c => c.oid === oid)) return;
    selectedFile = file; detailComplete = false;
    const seq = selSeq,ticket=++diffRequest,project=root;
    const label = commit && commit.short ? `提交 ${commit.short} · 与父提交比较` : '与父提交比较';
    GitPanel.renderDiffView({file,loading:true},label);
    let r;try{r=await memoDiff(project,oid,file);}catch(error){r={error:String(error.message||error)};}
    if (seq !== selSeq||ticket!==diffRequest||project!==root||!opened||cmp) return;
    detailComplete = true;
    if (r.error) { GitPanel.renderDiffView({file,message:r.error},label);return; }
    if (r.unchanged) { GitPanel.renderDiffView({file,message:'文件无差异'},label);return; }
    GitPanel.renderDiffView(r, label);
  }

  // ---------- 工具栏 ----------
  function renderRefOptions(branchNames) {
    refSel.textContent = '';
    const mk = (v, t) => {
      const o = document.createElement('option');
      o.value = v;
      o.textContent = t;
      refSel.appendChild(o);
    };
    mk('__all__', '所有分支');
    mk('HEAD', '当前分支' + (currentBranch ? ' (' + currentBranch + ')' : ''));
    for (const b of branchNames) {
      if (b === currentBranch) continue;
      mk(b, b);
    }
    refSel.value = refFilter === null ? '__all__' : (refFilter === 'HEAD' ? 'HEAD' : (branchNames.includes(refFilter) ? refFilter : 'HEAD'));
  }

  // 新提交/分支标签变化不意味着正在读的不可变提交或 diff 变化。
  function renderHistoryList() {
    const previous = selOid;
    const keepDetail = !!listEl.querySelector('.gl-rows') && detailOid === previous;
    if (!commits.some(c => c.oid === selOid)) selOid = commits[0]?.oid || null;
    renderList();
    if (selOid && (!keepDetail || previous !== selOid || (!detailComplete && detailSeq !== selSeq))) {
      select(selOid, previous === selOid ? selectedFile : null);
    } else if (!selOid && opened) {
      rightEl.textContent = ''; selectedFile = null; detailOid = null;
      selSeq++;diffRequest++;cancelSelection();
      GitPanel.renderDiffView({file:'',message:'没有提交'},'提交历史');
    }
  }
  function resumeDetail() {
    if (!selOid && commits.length) select(commits[0].oid);
    else if (selOid && !detailComplete && detailSeq !== selSeq) select(selOid, selectedFile);
  }

  // ---------- 数据加载 ----------
  // 保存/文件监视会同时触发刷新；同一查询共享在途请求，代次隔离项目往返后的迟到结果。
  function refresh(){
    if(!root)return Promise.resolve();
    const key=JSON.stringify([root,refreshEpoch,pathFilter,refFilter,limit,cmp?.a,cmp?.b]);
    if(refreshPending?.key===key)return refreshPending.promise;
    const epoch=++refreshEpoch,request={key:JSON.stringify([root,epoch,pathFilter,refFilter,limit,cmp?.a,cmp?.b])};
    request.promise=refreshHistory(epoch).finally(()=>{if(refreshPending===request)refreshPending=null;});refreshPending=request;return request.promise;
  }
  async function refreshHistory(epoch) {
    if (!root) return;
    const project=root,valid=()=>epoch===refreshEpoch&&root===project&&opened;
    // 分支对比模式：刷新 = 重跑当前对比；尚在选择分支时只恢复选择条。
    if (cmp) { if(cmp.a && cmp.b) await runCompare(cmp.a, cmp.b); else await startCompare(); return; }
    const box = listEl.querySelector('.gl-rows');
    if (!box) listEl.innerHTML = '<div class="diff-msg">加载中…</div>';
    // 文件历史模式（树右键「显示历史」）：数据源换成 logFile
    const chip = document.getElementById('gl-path-chip');
    if (pathFilter) {
      const lf = await window.myIDE.git.logFile(project, pathFilter, limit);
      if(!valid())return;
      // 多文件历史：标签显示「N 个文件」，悬停列出全部（最多 10 行，再多就是刷屏）
      const paths = Array.isArray(pathFilter) ? pathFilter : [pathFilter];
      if (chip) {
        chip.classList.remove('hidden');
        const chipLabel = paths.length === 1 ? paths[0].split(/[\\/]/).pop() : paths.length + ' 个文件';
        chip.innerHTML = '<svg class="ic" style="width:12px;height:12px" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 4.2A1.2 1.2 0 0 1 3.2 3h3l1.3 1.5h5.3A1.2 1.2 0 0 1 14 5.7v6.1A1.2 1.2 0 0 1 12.8 13H3.2A1.2 1.2 0 0 1 2 11.8z"/></svg>'
          + '<span>' + esc(chipLabel) + '</span>'
          + '<svg class="ic" style="width:11px;height:11px" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
        chip.title = paths.length === 1
          ? '文件历史：' + paths[0] + '（点击退出文件模式）'
          : '文件历史（' + paths.length + ' 个文件）：\n' + paths.slice(0, 10).join('\n')
            + (paths.length > 10 ? '\n…还有 ' + (paths.length - 10) + ' 个' : '') + '\n（点击退出文件模式）';
        chip.onclick = () => { refreshEpoch++;selSeq++;diffRequest++;cancelSelection();pathFilter = null; selOid = null; refresh(); };
      }
      if (!lf.isRepo) {
        if (lf.error) MI.toast(lf.error, 'err');
        listEl.innerHTML = '<div class="git-empty">'+(lf.error ? '历史未载入' : '不是 Git 仓库')+'</div>';
        return;
      }
      const signature=JSON.stringify([pathFilter,lf]);if(signature===renderedHistory&&listEl.querySelector('.gl-rows')){resumeDetail();return;}renderedHistory=signature;
      commits = lf.commits || [];
      branchHeads = {};
      headOid = null;
      currentBranch = '';
      truncated = false;
      if (chip) chip.classList.toggle('hidden', false);
      renderHistoryList();
      return;
    }
    if (chip) chip.classList.add('hidden');
    const refArg = refFilter === '__all__' || refFilter === null ? null : refFilter;
    const [lg, br] = await Promise.all([
      window.myIDE.git.logGraph(project, limit, refArg),
      window.myIDE.git.branches(project),
    ]);
    if(!valid())return;
    if (!lg.isRepo) {
      if (lg.error) MI.toast(lg.error, 'err');
        listEl.innerHTML = '<div class="git-empty">'+(lg.error ? '历史未载入' : '不是 Git 仓库')+'</div>';
      return;
    }
    // HEAD与分支没变化时不要清空列表/重新选首文件；对比页退出则必须重新建回列表。
    const signature=JSON.stringify([refArg,lg,br?.branches]);
    if(signature===renderedHistory&&listEl.querySelector('.gl-rows')){resumeDetail();return;}renderedHistory=signature;
    commits = lg.commits || [];
    branchHeads = lg.branchHeads || {};
    headOid = lg.headOid || null;
    currentBranch = lg.branch || '';
    truncated = !!lg.truncated;
    renderRefOptions((br && br.branches) || []);
    renderHistoryList();
  }

  // ---------- 分支对比（⇄ 工具栏按钮）----------
  // 入口：点击 ⇄ → 列表顶部出现 A vs B 选择条 → 对比 → 展示双方独有提交 + 差异文件
  async function startCompare() {
    if (!root || !opened) return;
    refreshEpoch++;selSeq++;diffRequest++;cancelSelection();
    const project = root, seq = ++cmpSeq;
    cmp = { a: null, b: null, data: null, names: [], loading: true };
    // 普通详情请求已失效，不能把它的「加载文件列表」永远留在对比页。
    rightEl.innerHTML = '<div class="diff-msg">分支对比结果显示在左侧，点击差异文件可在主区查看。</div>';
    renderCompareList(cmp.names);
    let br;try { br = await window.myIDE.git.branches(project); } catch(error) { br = {error:String(error.message || error)}; }
    if (seq !== cmpSeq || project !== root || !opened || !cmp) return;
    cmp.names = br?.branches || []; cmp.loading = false;
    if (br?.error || !cmp.names.length) {
      cmp.error = br?.error || '仓库中没有分支，无法对比';
      MI.toast(cmp.error, 'err');
    }
    renderCompareList(cmp.names);
  }

  function exitCompare() {
    cmpSeq++;selSeq++;diffRequest++;refreshEpoch++;cancelSelection();
    cmp = null;
    return refresh();
  }

  // 对比条（列表顶部）：分支 A vs 分支 B + 对比 / 退出
  function buildCompareBar(names) {
    const bar = document.createElement('div');
    bar.className = 'gl-cmp-bar';
    const mkSel = (val) => {
      const s = document.createElement('select');
      for (const b of names) {
        const o = document.createElement('option');
        o.value = b; o.textContent = b;
        s.appendChild(o);
      }
      if (val && names.includes(val)) s.value = val;
      return s;
    };
    const sa = mkSel(cmp && cmp.a ? cmp.a : currentBranch);
    const sb = mkSel(cmp && cmp.b ? cmp.b : (names.find((b) => b !== sa.value) || names[0]));
    const run = document.createElement('button');
    run.className = 'vt-btn'; run.textContent = '对比'; run.title = '比较所选两个分支';
    run.onclick = () => names.length ? runCompare(sa.value, sb.value) : startCompare();
    const exit = document.createElement('button');
    exit.type = 'button'; exit.className = 'vt-btn'; exit.title = '退出对比模式'; exit.setAttribute('aria-label', '退出对比模式');
    exit.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg><span class="sr-only">✕</span>';
    exit.onclick = exitCompare;
    const vs = document.createElement('span');
    vs.className = 'gl-cmp-vs'; vs.textContent = 'vs';
    bar.appendChild(sa); bar.appendChild(vs); bar.appendChild(sb); bar.appendChild(run); bar.appendChild(exit);
    return bar;
  }

  async function runCompare(a, b) {
    if (!root || !opened || !cmp) return;
    if (!a || !b || a === b) { MI.toast('请选择两个不同的分支', 'err'); return; }
    const seq = ++cmpSeq, project = root;
    refreshEpoch++;selSeq++;diffRequest++;cancelSelection();
    const mode = cmp = { a, b, data: null, names: cmp.names || [], loading: true };
    renderCompareList(mode.names);
    let data;try { data = await window.myIDE.git.compareRefs(project, a, b); } catch(error) { data = {error:String(error.message || error)}; }
    if (seq !== cmpSeq || project !== root || !opened || cmp !== mode) return;
    mode.loading = false;
    if (!data || data.error) {
      mode.error = data?.error || '没有收到对比结果';
      MI.toast('对比分支失败：' + mode.error, 'err');
    } else mode.data = data;
    renderCompareList(mode.names);
  }

  function renderCompareList(names) {
    authorEl.disabled=searchEl.disabled=refSel.disabled=true;
    document.getElementById('gl-path-chip')?.classList.add('hidden');
    listEl.innerHTML = '';
    listEl.appendChild(buildCompareBar(names));
    if (!cmp || !cmp.data) {
      const tip = document.createElement('div');
      tip.className = 'diff-msg';
      tip.textContent = cmp?.loading ? '对比中…' : cmp?.error ? '结果未载入' : '选择两个分支后点击「对比」';
      listEl.appendChild(tip);
      return;
    }
    const { a, b, data } = cmp;
    if (data.same) {
      const d = document.createElement('div');
      d.className = 'diff-msg';
      d.textContent = '两个分支指向同一提交，无差异';
      listEl.appendChild(d);
      return;
    }
    // 摘要
    const sum = document.createElement('div');
    sum.className = 'gl-cmp-summary';
    sum.innerHTML = `<b>${esc(a)}</b> 独有 <b>${data.aOnly.length}</b> 个提交 · <b>${esc(b)}</b> 独有 <b>${data.bOnly.length}</b> 个提交 · <b>${data.files.length}</b> 个文件差异`;
    listEl.appendChild(sum);
    listEl.appendChild(buildCommitSection(a + ' 独有提交', data.aOnly));
    listEl.appendChild(buildCommitSection(b + ' 独有提交', data.bOnly));
    listEl.appendChild(buildFileSection('差异文件', data.files));
  }

  // 独有提交区：标题 + 提交行（消息 / 哈希 / 作者 / 日期）
  function buildCommitSection(title, list) {
    const box = document.createElement('div');
    box.className = 'gl-cmp-sec';
    const h = document.createElement('div');
    h.className = 'gl-cmp-sec-title';
    h.textContent = title + ' (' + list.length + ')';
    box.appendChild(h);
    if (!list.length) {
      const d = document.createElement('div');
      d.className = 'gl-cmp-empty';
      d.textContent = '无';
      box.appendChild(d);
      return box;
    }
    for (const c of list) {
      const el = document.createElement('div');
      el.className = 'gl-row';
      el.innerHTML = `<div class="gl-l1"><span class="gl-msg">${esc(c.message)}</span></div>` +
        `<div class="gl-l2"><span class="gl-hash">${c.short}</span><span class="gl-author">${esc(c.author)}</span><span class="gl-date">${fmtDate(c.timestamp)}</span></div>`;
      el.style.position = 'relative';
      el.style.top = '0';
      box.appendChild(el);
    }
    return box;
  }

  // 差异文件区：点击在主区预览 A → B 的文件 diff
  function buildFileSection(title, files) {
    const box = document.createElement('div');
    box.className = 'gl-cmp-sec';
    const h = document.createElement('div');
    h.className = 'gl-cmp-sec-title';
    h.textContent = title + ' (' + files.length + ')';
    box.appendChild(h);
    if (!files.length) {
      const d = document.createElement('div');
      d.className = 'gl-cmp-empty';
      d.textContent = '无';
      box.appendChild(d);
      return box;
    }
    const ST = { added: ['A', 'added'], modified: ['M', 'modified'], deleted: ['D', 'deleted'] };
    for (const f of files) {
      const [tag, cls] = ST[f.status] || ['?', 'modified'];
      const row = document.createElement('div');
      row.className = 'gl-dfile';
      row.dataset.file = f.file;
      row.innerHTML = `<span class="badge ${cls}">${tag}</span><span class="nm" title="${esc(f.file)}">${esc(f.file)}</span>`;
      row.onclick = () => {
        box.querySelectorAll('.gl-dfile').forEach((x) => x.classList.remove('sel'));
        row.classList.add('sel');
        loadCmpDiff(f.file);
      };
      box.appendChild(row);
    }
    return box;
  }

  async function loadCmpDiff(file) {
    if (!cmp?.data || !opened) return;
    const seq = cmpSeq, ticket = ++diffRequest, project = root, mode = cmp;
    const label = '分支对比 ' + mode.a + ' → ' + mode.b;
    GitPanel.renderDiffView({file,loading:true},label);
    let r;try { r = await window.myIDE.git.diffRefs(project, mode.a, mode.b, file); } catch(error) { r = {error:String(error.message || error)}; }
    if (seq !== cmpSeq || ticket !== diffRequest || project !== root || !opened || cmp !== mode) return;
    if (r.error) { GitPanel.renderDiffView({file,message:r.error},label); return; }
    if (r.unchanged) { GitPanel.renderDiffView({file,message:'文件无差异'},label); return; }
    GitPanel.renderDiffView(r, label);
  }

  // 文件历史入口（树/标签页右键「显示历史」）：打开日志窗口并过滤到该文件。
  // 多选（2026-10-30）：传数组 → 过滤到整组文件，与单文件共用同一条过滤链路
  // （pathFilter 支持数组，logFile 侧也接受数组）。
  function showFileHistory(file) {
    if (!root || !file) return;
    const list = (Array.isArray(file) ? file : [file]).filter(Boolean);
    if (!list.length) return;
    refreshEpoch++;cmpSeq++;selSeq++;diffRequest++;cancelSelection();
    const rel = (p) => {
      let v = String(p).replace(/\\/g, '/');
      // 相对化（树传绝对路径，其它入口可能传相对路径）
      const base = String(root).replace(/\\/g, '/');
      if (v.toLowerCase().startsWith(base.toLowerCase() + '/')) v = v.slice(base.length + 1);
      return v;
    };
    pathFilter = list.length === 1 ? rel(list[0]) : list.map(rel);
    renderedHistory = null;
    selOid = null;
    cmp = null; // 文件历史模式退出对比模式
    if (App.getTool() !== 'log') App.showTool('log');
    else refresh();
  }

  // ---------- 窗口开关 ----------
  function open() {
    if (!root) { MI.toast('请先打开一个文件夹', 'err'); return; }
    opened = true;
    panel.classList.remove('hidden');
    document.getElementById('tool-log').classList.add('active');
    // 缓存提交不代表当前 path/ref 查询已加载；打开本身必须取对的数据源。
    refresh();
  }
  function hide() {
    refreshEpoch++;cmpSeq++;selSeq++;diffRequest++;cancelSelection();
    opened = false;
    panel.classList.add('hidden');
    document.getElementById('tool-log').classList.remove('active');
  }
  function toggle() { opened ? hide() : open(); }
  function isOpen() { return opened; }
  function setRoot(p) {
    cmpSeq++;selSeq++;diffRequest++;cancelSelection();detailCache.clear();diffCache.clear();diffBytes=0;
    refreshEpoch++;renderedHistory=null;
    root = p;
    commits = [];
    graph = null;
    selOid = null; selectedFile = null; detailOid = null; detailComplete = false;
    pathFilter = null; refFilter = null;
    authorQ = ''; searchQ = '';
    if (authorEl) authorEl.value = '';
    if (searchEl) searchEl.value = '';
    document.getElementById('gl-path-chip')?.classList.add('hidden');
    const countEl = document.getElementById('gl-count');
    if (countEl) countEl.textContent = '';
    cmp = null; // 切项目退出对比模式
    if (opened) refresh();
  }

  // ---------- 事件绑定（一次） ----------
  refSel.addEventListener('change', () => {
    cmpSeq++;selSeq++;diffRequest++;refreshEpoch++;cancelSelection();
    refFilter = refSel.value === '__all__' ? null : refSel.value;
    selOid = null;
    cmp = null; // 切分支过滤 = 离开对比视图
    refresh();
  });
  authorEl.addEventListener('input', () => { authorQ = authorEl.value; applyFilter(); });
  searchEl.addEventListener('input', () => { searchQ = searchEl.value; applyFilter(); });
  document.getElementById('gl-refresh').onclick = () => refresh();
  document.getElementById('gl-compare').onclick = () => startCompare();
  document.getElementById('gl-close').onclick = () => {
    // 正常由工具条/快捷键打开（App 处于 log 态）→ 走 switchTool 收起同步按钮；
    // 被直接 GitLog.open() 打开时 App 不在 log 态，只收面板本身
    if (App.getTool() === 'log') App.switchTool('log');
    else hide();
  };

  // 高度拖拽（上边缘）
  (function initResizer() {
    const rz = document.getElementById('gl-resizer');
    let dragging = false;
    rz.addEventListener('mousedown', (e) => {
      dragging = true;
      e.preventDefault();
      document.body.classList.add('gl-resizing');
    });
    document.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      const content = document.getElementById('content');
      const rect = content.getBoundingClientRect();
      const h = rect.bottom - e.clientY;
      const max = rect.height * 0.85;
      panel.style.height = Math.max(160, Math.min(h, max)) + 'px';
    });
    document.addEventListener('mouseup', () => {
      if (!dragging) return;
      dragging = false;
      document.body.classList.remove('gl-resizing');
      try { localStorage.setItem('myide-gl-height', panel.style.height); } catch {}
    });
    try {
      const saved = localStorage.getItem('myide-gl-height');
      if (saved && /^\d+(\.\d+)?px$/.test(saved)) panel.style.height = saved;
    } catch {}
  })();

  // 左右宽度拖拽（gl-splitter：右侧详情区宽度，百分比持久化）
  (function initSplitter() {
    const sp = document.getElementById('gl-splitter');
    const right = document.getElementById('gl-right');
    if (!sp || !right) return;
    try {
      const saved = parseFloat(localStorage.getItem('myide-gl-right-pct'));
      if (saved >= 20 && saved <= 75) right.style.width = saved + '%';
    } catch {}
    let dragging = false;
    sp.addEventListener('mousedown', (e) => {
      dragging = true;
      e.preventDefault();
      document.body.classList.add('gl-ew-resizing');
    });
    document.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      const bodyRect = document.querySelector('.gl-body').getBoundingClientRect();
      // 以右边缘为基准：鼠标向右 → 右侧详情区变窄（分割条跟随鼠标方向）
      const pct = ((bodyRect.right - e.clientX) / bodyRect.width) * 100;
      right.style.width = Math.max(20, Math.min(pct, 75)) + '%';
    });
    document.addEventListener('mouseup', () => {
      if (!dragging) return;
      dragging = false;
      document.body.classList.remove('gl-ew-resizing');
      try { localStorage.setItem('myide-gl-right-pct', right.style.width); } catch {}
    });
  })();

  // 日志列表才拥有上下键；底部面板可见不等于编辑器/原生 select 的按键归它。
  listEl.tabIndex = 0;
  document.addEventListener('keydown', (e) => {
    if (!opened || cmp || e.defaultPrevented || !listEl.contains(e.target)) return;
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if (!['ArrowUp', 'ArrowDown'].includes(e.key)) return;
    const t = e.target;
    if (t?.closest('input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"],.cm-editor')) return;
    const rows = [...listEl.querySelectorAll('.gl-row')].filter((el) => el.style.display !== 'none');
    if (!rows.length) return;
    e.preventDefault();
    let i = rows.findIndex((el) => el.dataset.oid === selOid);
    i = e.key === 'ArrowDown' ? Math.min(i + 1, rows.length - 1) : Math.max(i - 1, 0);
    if (i < 0) i = 0;
    const target = rows[i];
    select(target.dataset.oid);
    try { target.scrollIntoView({ block: 'nearest' }); } catch {}
  });

  return { open, hide, toggle, isOpen, refresh, setRoot, buildGraph, showFileHistory, selectCommit:select };
})();
window.GitLog = GitLog;
