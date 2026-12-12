// tests/md-export-outline.test.js —— Markdown 导出 HTML 大纲侧栏单测（零 Electron 依赖）
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const mdExportSrc = fs.readFileSync(path.join(__dirname, '../renderer/md-export.js'), 'utf8');
let passed = 0;

function createHost() {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'https://mdexport.test/',
    runScripts: 'outside-only',
  });
  const w = dom.window;
  const d = w.document;

  w.MI = {
    toast() {},
    renderFor() {
      return ({ content }) => {
        const div = d.createElement('div');
        div.className = 'md-view';
        for (const line of String(content || '').split('\n')) {
          const m = /^(#{1,6})\s+(.+)$/.exec(line.trim());
          if (m) {
            const h = d.createElement('h' + m[1].length);
            const sp = d.createElement('span');
            sp.textContent = m[2].trim();
            h.appendChild(sp);
            div.appendChild(h);
          } else if (line.trim()) {
            const p = d.createElement('p');
            p.textContent = line.trim();
            div.appendChild(p);
          }
        }
        return div;
      };
    },
  };
  w.eval(mdExportSrc);
  return { w, close: () => w.close() };
}

async function runTest(name, fn) {
  const h = createHost();
  try {
    await fn(h.w);
    passed++;
    console.log('PASS ' + name);
  } finally {
    h.close();
  }
}

(async () => {
  await runTest('多级标题生成完整树形大纲、唯一锚点且样式不含 CSS 变量', async (w) => {
    const md = [
      '# 校园门禁调研方案',
      '## 全局选型路线图',
      '### 设备原生接口开放现状表',
      '### 内网 vs 公网对比',
      '## 形态一实现',
      '### 形态一实现',
      '正文内容',
    ].join('\n');
    const r = await w.MdExport.build({ name: 'plan.md', path: 'D:/docs/plan.md', content: md });
    assert.equal(r.outlineStats.count, 6);
    const head = r.html.split('<body')[0];
    assert(!/var\(--/.test(head), '导出样式不得残留 var(--)');
    assert(r.html.includes('id="md-outline"'), '导出 HTML 含大纲容器');
    assert(r.html.includes('class="md-export-layout"'), '含侧栏 + 正文双栏布局');

    // 在独立 JSDOM 中真实执行导出的脚本，验证大纲交互
    const exportedDom = new JSDOM(r.html, { url: 'https://offline.test/', runScripts: 'dangerously' });
    const ew = exportedDom.window;
    const ed = ew.document;
    try {
      const headings = [...ed.querySelectorAll('.md-view h1, .md-view h2, .md-view h3')];
      const ids = headings.map((el) => el.id);
      assert.equal(new Set(ids).size, 6, '同名标题也生成唯一锚点 ID');
      assert.equal(ed.getElementById('md-outline-count').textContent, '6');

      // 层级嵌套：H1 下有 2 个直接 H2 子节点，每个 H2 下有对应 H3
      const h1Node = ed.querySelector('#md-outline-tree > .ol-node');
      assert.equal(h1Node.querySelectorAll(':scope > .ol-children > .ol-node').length, 2);

      // 折叠/展开单个节点
      const firstH2 = h1Node.querySelector(':scope > .ol-children > .ol-node');
      const tog = firstH2.querySelector(':scope > .ol-row > .ol-tog');
      assert(!tog.classList.contains('leaf'), '有子标题的节点显示折叠箭头');
      tog.click();
      assert(firstH2.classList.contains('collapsed'), '点击箭头折叠子节点');
      tog.click();
      assert(!firstH2.classList.contains('collapsed'), '再次点击展开');

      // 过滤标题：命中子标题时保留祖先链并自动展开
      const filter = ed.getElementById('md-outline-filter');
      tog.click(); // 先折叠 H2
      filter.value = '公网';
      filter.dispatchEvent(new ew.Event('input', { bubbles: true }));
      assert.equal(ed.getElementById('md-outline-count').textContent, '1');
      assert(!firstH2.classList.contains('ol-hidden'), '命中子节点时祖先节点保持可见');
      assert(!firstH2.classList.contains('collapsed'), '命中子节点时自动展开折叠的祖先');

      filter.value = '不存在的词';
      filter.dispatchEvent(new ew.Event('input', { bubbles: true }));
      assert.equal(ed.getElementById('md-outline-count').textContent, '0');
      assert.equal(ed.getElementById('md-outline-empty').style.display, '');

      // 收起与重新打开大纲侧栏
      ed.getElementById('md-outline-close').click();
      assert(ed.body.classList.contains('outline-collapsed'));
      ed.getElementById('md-outline-open').click();
      assert(!ed.body.classList.contains('outline-collapsed'));
    } finally {
      ew.close();
    }
  });

  await runTest('无标题的 Markdown 导出时不渲染空大纲侧栏', async (w) => {
    const r = await w.MdExport.build({ name: 'plain.md', path: 'D:/docs/plain.md', content: '只有普通段落文本，没有任何标题。' });
    assert.equal(r.outlineStats.count, 0);
    assert(!r.html.includes('id="md-outline"'), '无标题文档不渲染多余大纲侧栏');
    assert(!r.html.includes('has-outline'));
  });

  console.log('Markdown 导出大纲 ' + passed + ' 通过 / 0 失败');
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
