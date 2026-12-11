const fs = require('fs');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'renderer', 'index.html'), 'utf8');
const docPathsJs = fs.readFileSync(path.join(root, 'renderer', 'document-paths.js'), 'utf8');
const dirGridJs = fs.readFileSync(path.join(root, 'renderer', 'dir-grid.js'), 'utf8');
const treeJs = fs.readFileSync(path.join(root, 'renderer', 'tree.js'), 'utf8');
const appJs = fs.readFileSync(path.join(root, 'renderer', 'app.js'), 'utf8');
const mainJs = fs.readFileSync(path.join(root, 'main.js'), 'utf8');

test('DirGrid mounts, hydrates native exe normal icons, filters, recurses, drills down and navigates via breadcrumbs', async () => {
  assert.match(mainJs, /ipcMain\.handle\('fs:fileIcon',\s*async\s*\(_e,\s*p,\s*reqSize\)/);

  const dom = new JSDOM(html, { url: 'http://localhost', runScripts: 'outside-only' });
  const w = dom.window;
  const openedFiles = [];
  const iconCalls = [];
  const syncedTabs = [];
  const fakePng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

  const fsTree = {
    'c:/proj/心理': [
      { name: '其他', path: 'C:/proj/心理/其他', type: 'dir', size: 0, mtime: 2000 },
      { name: '15_sample.mp4', path: 'C:/proj/心理/15_sample.mp4', type: 'file', size: 1024 * 1024 * 12, mtime: 3000 },
      { name: 'Phantom_win.exe', path: 'C:/proj/心理/Phantom_win.exe', type: 'file', size: 1024 * 500, mtime: 1000 },
      { name: '说明.md', path: 'C:/proj/心理/说明.md', type: 'file', size: 1200, mtime: 1500 },
    ],
    'c:/proj/心理/其他': [
      { name: '01_日常.mp4', path: 'C:/proj/心理/其他/01_日常.mp4', type: 'file', size: 1024 * 1024 * 5, mtime: 4000 },
      { name: 'cover.png', path: 'C:/proj/心理/其他/cover.png', type: 'file', size: 1024 * 200, mtime: 4100 },
    ],
  };

  w.MI = { toast() {}, copyText() {} };
  w.Modal = { stack: [] };
  w.Viewer = {
    openTabs: [],
    activeTab: null,
    openFile: (p, opts) => { openedFiles.push([p, opts]); },
    openDir: (p) => { openedFiles.push(['DIR:' + p]); },
    syncTabMeta: (tab) => { syncedTabs.push([tab.path, tab.name]); },
  };
  w.myIDE = {
    fs: {
      readDir: async (dir) => fsTree[dir.replace(/\\/g, '/').toLowerCase()] || [],
      fileIcon: async (p, size) => { iconCalls.push([p, size]); return { ok: true, data: fakePng }; },
    },
    shell: { showInFolder() {} },
  };

  try {
    w.eval(docPathsJs);
    const ftBlock = appJs.match(/const FT_SVG = \{[\s\S]*?function dirIcon\(open\) \{[\s\S]*?\}/);
    w.eval(ftBlock[0] + '\nwindow.App = { root: "C:/proj", ftIcon, dirIcon, refreshGit() {} };');
    w.eval(dirGridJs);
    w.eval(treeJs);

    // 1. Tree folder row has hover quick-grid button & right-click menu has "以网格视图打开"
    await w.Tree.setRoot('C:/proj/心理');
    await new Promise(r => setTimeout(r, 30));
    const dirRow = [...w.document.querySelectorAll('.tree-row')].find(r => r.dataset.path === 'C:/proj/心理/其他');
    assert.ok(dirRow, 'folder row rendered in tree');
    const quickGridBtn = dirRow.querySelector('.dir-grid-btn');
    assert.ok(quickGridBtn, 'folder row should have quick grid button');
    quickGridBtn.click();
    assert.deepEqual(openedFiles, [['DIR:C:/proj/心理/其他']]);

    w.Tree.__testCtx(20, 20, { name: '其他', path: 'C:/proj/心理/其他', type: 'dir' });
    const ctxLabels = [...w.document.querySelectorAll('#ctx-menu .ctx-item')].map(el => el.textContent.trim());
    assert.ok(ctxLabels.includes('以网格视图打开'), 'folder context menu must include 以网格视图打开');

    // 2. Mount DirGrid in viewer container
    const viewerEl = w.document.getElementById('viewer');
    const tab = { id: 1, path: 'C:/proj/心理', name: '心理', dir: true, mode: 'dir' };
    w.DirGrid.mount(tab, viewerEl);
    await new Promise(r => setTimeout(r, 40));

    const cards = [...viewerEl.querySelectorAll('.dg-card')];
    assert.equal(cards.length, 4, 'should render 4 items in root dir');
    assert.equal(cards[0].dataset.type, 'dir', 'directories sort first');
    // Native exe icon requested with size='normal'
    assert.ok(iconCalls.some(([p, size]) => p === 'C:/proj/心理/Phantom_win.exe' && size === 'normal'));
    const exeCard = cards.find(c => c.dataset.path === 'C:/proj/心理/Phantom_win.exe');
    assert.ok(exeCard.querySelector('img.dg-native-img'), 'exe card hydrated with native Windows icon');

    // 3. Toggle recursive ("含子目录") -> flattens subfolder files
    viewerEl.querySelector('.dg-toggle').click();
    await new Promise(r => setTimeout(r, 40));
    const flatPaths = [...viewerEl.querySelectorAll('.dg-card')].map(c => c.dataset.path);
    assert.ok(flatPaths.includes('C:/proj/心理/其他/01_日常.mp4'), 'recursive mode includes nested video');
    assert.ok(flatPaths.includes('C:/proj/心理/其他/cover.png'), 'recursive mode includes nested image');
    assert.ok(!flatPaths.includes('C:/proj/心理/其他'), 'recursive flat mode hides empty dir wrappers');

    // Turn off recursive and filter to videos only
    viewerEl.querySelector('.dg-toggle').click();
    await new Promise(r => setTimeout(r, 40));
    viewerEl.querySelector('.dg-chip[data-filter="video"]').click();
    assert.equal(viewerEl.querySelectorAll('.dg-card').length, 1);
    viewerEl.querySelector('.dg-chip[data-filter="all"]').click();

    // 4. Double-click subfolder drills down and updates tab metadata; breadcrumb navigates back
    const subCard = [...viewerEl.querySelectorAll('.dg-card')].find(c => c.dataset.path === 'C:/proj/心理/其他');
    subCard.dispatchEvent(new w.MouseEvent('dblclick', { bubbles: true }));
    await new Promise(r => setTimeout(r, 40));
    assert.equal(tab.path, 'C:/proj/心理/其他');
    assert.equal(tab.name, '其他');
    assert.equal(viewerEl.querySelectorAll('.dg-card').length, 2);
    assert.ok(syncedTabs.some(([p, n]) => p === 'C:/proj/心理/其他' && n === '其他'));

    // Double-click video opens file in Viewer
    const vidCard = [...viewerEl.querySelectorAll('.dg-card')].find(c => c.dataset.path === 'C:/proj/心理/其他/01_日常.mp4');
    vidCard.dispatchEvent(new w.MouseEvent('dblclick', { bubbles: true }));
    assert.equal(openedFiles.at(-1)[0], 'C:/proj/心理/其他/01_日常.mp4');

    // Breadcrumb back to 心理
    const parentCrumb = [...viewerEl.querySelectorAll('.dg-crumb-btn')].find(b => b.textContent === '心理');
    assert.ok(parentCrumb, 'parent breadcrumb button exists');
    parentCrumb.click();
    await new Promise(r => setTimeout(r, 40));
    assert.equal(tab.path, 'C:/proj/心理');
    assert.equal(viewerEl.querySelectorAll('.dg-card').length, 4);

    // 5. Density switch & release cleanly
    viewerEl.querySelector('.dg-seg button[data-density="list"]').click();
    assert.ok(viewerEl.querySelector('.dg-grid').classList.contains('mode-list'));
    w.DirGrid.release(tab);
  } finally {
    w.close();
  }
});
