(() => {
  let request = null, settled = false;
  const $ = id => document.getElementById(id), line = (text, className = '') => { const node = document.createElement('div'); node.className = className; node.textContent = text; $('preview').appendChild(node); };
  function syncHeight() {
    if (!request || typeof window.aiApproval?.resize !== 'function') return;
    const send = () => {
      if (!request || settled) return;
      const rootEl = document.querySelector('.ai-confirm');
      if (!rootEl) return;
      let total = 4;
      for (const child of rootEl.children) {
        if (child.hidden) continue;
        if (child.id === 'preview') {
          if (child.children.length) {
            const cs = getComputedStyle(child);
            const pad = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
            let innerH = 0;
            for (const row of child.children) innerH += row.offsetHeight;
            total += Math.min(360, Math.ceil(innerH + pad));
          }
        } else {
          total += child.offsetHeight;
        }
      }
      void window.aiApproval.resize(request.id, Math.max(120, Math.ceil(total))).catch(() => {});
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => requestAnimationFrame(send));
    else send();
  }
  async function answer(approved, scope = 'once') {
    if (!request || settled) return; settled = true;
    document.querySelectorAll('button').forEach(b => b.disabled = true);
    const result = await window.aiApproval.answer(request.id, approved, scope).catch(() => ({ ok: false }));
    if (!result.ok) { settled = false; $('note').textContent = '确认已失效，请拒绝后重新申请'; $('close').disabled = false; $('reject').disabled = false; }
  }
  window.aiApproval.show(data => {
    if (request) return; request = data;
    document.body.classList.toggle('light', data.appearance?.light === true);
    if (data.appearance?.tokens && typeof data.appearance.tokens === 'object') {
      const rootStyle = document.documentElement.style;
      for (const [k, cssVar] of [['text','--text'],['bg','--bg'],['muted','--muted'],['border','--border'],['hover','--button-hover'],['accent','--accent'],['onAccent','--on-accent'],['add','--add'],['del','--del']]) {
        const val = data.appearance.tokens[k];
        if (typeof val === 'string' && val.trim()) rootStyle.setProperty(cssVar, val.trim());
      }
    }
    $('stop').hidden=data.type!=='operation';
    $('target').textContent = data.type === 'policy' ? 'AI 访问权限' : data.type === 'antigravity-cli-rules' ? (data.before?.path || '~/.gemini/antigravity-cli/settings.json') : data.type === 'session' ? data.root : data.type === 'antigravity' ? data.context.rootId : data.effect.target;
    $('note').classList.toggle('danger', data.danger === true);
    if (data.type === 'antigravity') {
      $('title').textContent = 'Antigravity 请求确认';
      $('accept').textContent = '仅允许本次';
      $('accept').hidden = !data.review.canAllow;
      $('note').textContent = data.review.canAllow ? '批准仅作用于上方项目的当前会话。' : '请求缺少可完整核对的操作详情。';
      line(data.review.title);
      for (const detail of data.review.details) line(detail);
    } else if (data.type === 'session') {
      $('title').textContent = '放行本次 AI 对话'; $('accept').textContent = '放行本次对话';
      $('note').textContent = '允许本次对话修改项目文件、执行命令。危险命令、清空文件和禁止项仍受保护；关闭面板、切项目或开始新对话时恢复。';
      line('仅限上方项目与当前对话，不保存为永久授权。');
    } else if (data.type === 'policy') {
      $('target').hidden = true;
      $('title').textContent = '更改 AI 访问权限'; $('accept').textContent = '保存权限';
      $('note').textContent = '保存后即时生效，旧操作批准将失效。';
      if (data.modeChanged) {
        const labels = { 'read-only': '按操作确认', 'workspace-write': '工作区写入', 'danger-full-access': '完全权限' };
        line('Codex 权限：' + labels[data.before.codexPermission] + ' → ' + labels[data.after.codexPermission]);
        const full = data.after.codexPermission === 'danger-full-access';
        $('note').classList.toggle('danger', full);
        $('note').textContent = (full ? 'Codex 可在沙箱外执行命令和修改文件，无需逐次确认。' : '') + '适用于 KiraKira 内的 Codex 会话，从下一轮起生效。';
      }
      if (data.antigravityChanged) {
        const agyLabels = { ask: '按操作确认', 'workspace-auto': '工作区自动', 'full-access': '完全权限' };
        line('Antigravity 权限：' + (agyLabels[data.before.antigravityPermission] || data.before.antigravityPermission || '按操作确认') + ' → ' + (agyLabels[data.after.antigravityPermission] || data.after.antigravityPermission));
        if (data.after.antigravityPermission === 'full-access') {
          $('note').classList.add('danger');
          const agyNote = 'Antigravity CLI 将以 --dangerously-skip-permissions 启动，所有工具与命令无需确认自动执行。';
          $('note').textContent = data.modeChanged ? $('note').textContent + '\n' + agyNote : agyNote;
        } else if (data.after.antigravityPermission === 'workspace-auto') {
          const agyNote = '当前项目目录内的文件读写与编辑将自动放行；终端命令及项目外文件仍会弹窗确认。';
          $('note').textContent = data.modeChanged ? $('note').textContent + '\n' + agyNote : agyNote;
        }
      }
      if (data.myideChanged !== false) {
        const names = { confirm: '每次确认', auto: '自动', full: '完全权限', deny: '禁止' };
        for (const [key, label] of [['permWrite', '改文件'], ['permRun', '执行命令']]) line(label + '：' + names[data.before[key]] + ' → ' + names[data.after[key]]);
        const fullWrite = data.after.permWrite === 'full', fullRun = data.after.permRun === 'full';
        if (fullWrite || fullRun) {
          const operations = [fullWrite && '清空文件', fullRun && '执行危险命令'].filter(Boolean).join('、');
          $('note').classList.add('danger');
          const note = 'KiraKira 工具权限适用于所有项目。' + operations + '也将免确认。';
          $('note').textContent = (data.modeChanged || data.antigravityChanged) ? $('note').textContent + '\n' + note : note;
        }
        line('写入路径白名单：\n' + (data.after.allowPaths.join('\n') || '无'));
        line('需确认的命令前缀' + (fullRun ? '（当前档位停用）' : '') + '：\n' + (data.after.denyCmds.join('\n') || '无'));
      }
    } else if (data.type === 'antigravity-cli-rules') {
      $('title').textContent = '更改 Antigravity CLI 规则';
      $('accept').textContent = '保存规则';
      $('note').classList.add('danger');
      $('note').textContent = '将写入 Antigravity CLI 全局配置文件，放宽后的操作不再逐次弹窗。';
      const before = data.before || {}, after = data.after || {};
      if (after.toolPermission !== undefined && after.toolPermission !== (before.toolPermission || '')) {
        line('toolPermission：' + (before.toolPermission || '默认') + ' → ' + (after.toolPermission || '默认'));
      }
      if (after.agentMode !== undefined && after.agentMode !== (before.agentMode || '')) {
        line('agentMode：' + (before.agentMode || '默认') + ' → ' + (after.agentMode || '默认'));
      }
      if (after.allowNonWorkspaceAccess !== undefined && after.allowNonWorkspaceAccess !== Boolean(before.allowNonWorkspaceAccess)) {
        line('允许工作区外访问：' + (before.allowNonWorkspaceAccess ? '是' : '否') + ' → ' + (after.allowNonWorkspaceAccess ? '是' : '否'));
      }
      const perms = after.permissions || {};
      line('Allow 规则：\n' + ((perms.allow || []).join('\n') || '无'));
      line('Ask 规则：\n' + ((perms.ask || []).join('\n') || '无'));
      line('Deny 规则：\n' + ((perms.deny || []).join('\n') || '无'));
    } else if(data.effect.browser){
      $('title').textContent=data.effect.label;$('accept').textContent='确认操作';$('target').textContent=data.effect.url||'内置浏览器';
      $('note').textContent='仅批准本次浏览器操作；网页跳转或目标元素变化后请重新读取。点击可能提交表单或发送数据。';
      if(data.effect.frame)line('网页框架：'+data.effect.frame.url);
      if(data.effect.element)line('目标：'+(data.effect.element.label||data.effect.element.tag)+'（'+data.effect.element.id+'）');
      if(data.effect.element?.href)line('链接地址：'+data.effect.element.href);if(data.effect.element?.formAction)line('表单地址：'+data.effect.element.formAction);
      if(data.effect.text!==null)line('填写内容：\n'+data.effect.text);
      if(data.effect.title)line('收藏名称：'+data.effect.title);if(data.effect.folder)line('收藏文件夹：'+data.effect.folder);
      if(data.effect.direction)line('滚动方向：'+data.effect.direction);
      if(data.effect.dialog){line('网页弹窗：'+data.effect.dialog.type+' — '+data.effect.dialog.message);line(data.call.args.accept?'确认此弹窗':'取消此弹窗');if(data.call.args.prompt_text)line('填写：'+data.call.args.prompt_text);}
      if(data.effect.download){line('下载地址：'+data.effect.download.url);if(data.effect.download.id)line('任务：'+data.effect.download.id+' · '+data.effect.download.action);else line('保存到独立下载目录，不覆盖或执行已有文件。');}
      if(data.effect.upload){line('上传文件：'+data.effect.upload.path+'（'+data.effect.upload.bytes+' 字节）');line('SHA256：'+data.effect.upload.sha256);line('网页可能在选择后立即发送文件；不自动点击提交。','muted');}
      if(data.effect.scheme)line('网页显示：'+data.effect.scheme);
      if(typeof data.effect.enabled==='boolean')line(data.effect.enabled?'进入浏览器全屏':'退出浏览器全屏');
      if(data.effect.capture)line(Object.keys(data.effect.capture).length?'截图区域：'+JSON.stringify(data.effect.capture):'截取当前网页视口，不包含IDE窗口。');
      if(data.effect.tabs){
        const effect=data.effect, index=effect.tabs.findIndex(tab=>tab.id===effect.tabId);
        $('note').textContent='仅批准本次标签操作；项目、标签或标签组变化后需要重新读取并确认。';
        if(effect.name)line((effect.operation==='tab_group_rename'?'新名称：':'标签组名称：')+effect.name);
        if(effect.group)line('标签组：'+effect.group.name+'（'+effect.group.count+' 个网页）');
        if(Number.isInteger(effect.index))line('移动到第 '+(effect.index+1)+' 个位置');
        const targets=effect.operation==='tab_close'?(effect.mode==='others'?effect.tabs.filter(tab=>tab.id!==effect.tabId):effect.mode==='right'?effect.tabs.slice(index+1):effect.tabs.filter(tab=>tab.id===effect.tabId)):effect.operation==='tab_group_save'?effect.tabs.filter(tab=>tab.url):effect.tabs.filter(tab=>tab.id===effect.tabId);
        if(targets.length){line('涉及 '+targets.length+' 个标签：');for(const tab of targets.slice(0,10))line((tab.title||'新标签页')+(tab.url?' — '+tab.url:''));if(targets.length>10)line('另有 '+(targets.length-10)+' 个标签');}
        if(effect.closed)line('恢复：'+(effect.closed.title||'新标签页')+(effect.closed.url?' — '+effect.closed.url:''));
        if(effect.operation==='tab_close')line('关闭可能丢失未提交表单；重新打开只保证恢复网址。','muted');
        if(effect.operation==='tab_group_delete')line('只删除保存的标签组，已打开的网页保留。','muted');
      }
    } else if(data.effect.remote){
      $('title').textContent=data.effect.label;$('accept').textContent=data.danger?'仍然执行':'确认操作';
      const s=data.effect.session;$('target').textContent=s.name+' · '+s.username+'@'+s.host+':'+s.port;
      $('note').textContent=data.danger?'此远程命令可能有破坏性，必须逐次批准。':'仅批准本次SSH会话和终端操作；终端收到其它输入后批准会失效。';
      line('连接会话：'+s.id);if(data.effect.terminal)line('终端：'+data.effect.terminal);if(data.effect.command)line(data.effect.command);
      if(data.effect.operation==='open')line('新建独立终端，不复用正在操作的终端。');
      if(['interrupt','close'].includes(data.effect.operation))line('中断或关闭终端不保证远程后台进程停止。','muted');
    } else if (data.effect.application) {
      $('title').textContent=data.effect.label; $('accept').textContent=data.danger?'仍然执行':'确认'+({add:'添加',update:'保存',start:'启动',stop:'停止',restart:'重启'}[data.effect.operation]||'操作');
      $('target').textContent=(data.effect.after?.name||'程序')+' · '+data.effect.entryId;
      $('note').textContent=data.danger?'启动命令可能有破坏性，必须逐次批准。':'批准仅对应当前程序和配置；改动期间配置变化将取消本次操作。';
      const fields=[['name','名称'],['category','分类'],['cwd','工作目录'],['command','启动命令'],['port','端口'],['openUrl','页面地址'],['script','桥接脚本'],['python','Python解释器']];
      for(const [key,label]of fields){if(!Object.hasOwn(data.effect.after||{},key))continue;const before=data.effect.before?.[key],after=data.effect.after?.[key];if(data.effect.operation==='update'&&before===after)continue;line(label+'：'+(data.effect.operation==='update'?String(before??'')+' → ':'')+String(after??''));}
      if(['add','update'].includes(data.effect.operation))line('保存配置后不会自动启动或重启。','muted');
    } else if (data.effect.kind === 'run') {
      $('title').textContent = data.danger ? '危险命令，请确认' : 'AI 请求执行命令'; $('accept').textContent = data.danger ? '仍然执行' : '运行一次';
      $('note').textContent = data.danger ? '这条命令可能是破坏性的，必须逐次批准。' : '在上方项目目录执行。';
      line(data.effect.command);
      if (!data.danger) { $('always').hidden = false; $('always').textContent = '总是允许「' + data.call.args.command.trim().split(/\s+/)[0] + '」'; $('always').onclick = () => answer(true, 'command'); }
    } else {
      $('title').textContent = data.effect.wipe ? '确认清空文件' : 'AI 请求修改文件'; $('accept').textContent = data.effect.wipe ? '确认清空' : '应用修改';
      $('note').textContent = data.effect.wipe ? '已有内容将被清空，这一步不提供永久授权。' : '批准仅对应本次正文与原文件版本。';
      const old = data.effect.oldText.split('\n'), next = data.effect.content.split('\n'); let start = 0, end = 0;
      while (start < old.length && start < next.length && old[start] === next[start]) start++;
      while (end < old.length - start && end < next.length - start && old[old.length - end - 1] === next[next.length - end - 1]) end++;
      $('summary').hidden = false; $('summary').textContent = '+' + (next.length - start - end) + ' −' + (old.length - start - end);
      if (start) line('⋯ ' + start + ' 行未改动 ⋯', 'muted');
      const rows = [...old.slice(start, old.length - end).map(s => ['− ' + s, 'del']), ...next.slice(start, next.length - end).map(s => ['+ ' + s, 'add'])];
      let bytes = 0, count = 0;
      for (const [text, cls] of rows) { if (++count > 1200 || (bytes += text.length) > 120000) { line('预览过长，显示部分差异；实际修改仍为本次完整正文。', 'muted'); break; } line(text, cls); }
      if (end) line('⋯ ' + end + ' 行未改动 ⋯', 'muted');
      if (!data.danger) { $('always').hidden = false; $('always').textContent = '本项目内都允许'; $('always').onclick = () => answer(true, 'project'); }
      $('fold').hidden = false;
    }
    $('reject').focus();
    syncHeight();
  });
  $('accept').onclick = () => answer(true); $('reject').onclick = $('close').onclick = () => answer(false);
  $('stop').onclick=()=>{if(request&&!settled){settled=true;window.aiApproval.stop(request.id).catch(()=>{});}};
  $('fold').onclick=()=>{const hidden=$('preview').hidden=!$('preview').hidden;$('fold').textContent=hidden?'展开 diff':'收起 diff';syncHeight();};
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); answer(false); } });
})();
