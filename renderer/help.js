// help.js —— F1 帮助页：快捷键速查（动态反映自定义）
const Help = (() => {
  function esc(s) {
    const d = document.createElement('div');
    d.textContent = s == null ? '' : String(s);
    return d.innerHTML;
  }

  function open() {
    const box = document.createElement('div');
    box.id = 'help-box';
    Modal.show(box);
    const rows = Shortcuts.bindings()
      .map((b) => `<tr><td>${esc(b.desc)}</td><td class="help-keys">${esc(b.effectiveCombos.join(' / ').replace(/\+/g, ' + ') || '未绑定')}</td></tr>`)
      .join('');
    box.innerHTML = `
      <div class="m-head">帮助与快捷键<button type="button" class="x" id="help-x" aria-label="关闭"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg></button></div>
      <div class="help-body">
        <div class="help-ver" id="help-ver">加载中…</div>
        <input id="help-filter" type="text" placeholder="过滤快捷键…" spellcheck="false">
        <table class="help-table">
          <tr><th>动作</th><th>快捷键</th></tr>
          ${rows}
        </table>
        <div class="help-hint">
          技巧：单击文件打开 · Ctrl+Shift+C 复制路径 · 中键关闭标签 · 标签可拖拽排序 · Ctrl+Alt+S 自定义快捷键 · Ctrl+P 快速打开
        </div>
      </div>`;
    document.getElementById('help-x').onclick = () => Modal.hide();
    // 过滤：隐藏不匹配行
    document.getElementById('help-filter').addEventListener('input', (e) => {
      const q = e.target.value.trim().toLowerCase();
      box.querySelectorAll('.help-table tr:not(:first-child)').forEach((tr) => {
        tr.style.display = !q || tr.textContent.toLowerCase().includes(q) ? '' : 'none';
      });
    });
    // 版本信息
    window.myIDE.appInfo().then((info) => {
      const el = document.getElementById('help-ver');
      if (el && info) el.textContent = 'My IDE v' + info.version + (info.commit ? ' (' + info.commit + ')' : '');
    }).catch(() => {});
  }

  return { open };
})();
window.Help = Help;
