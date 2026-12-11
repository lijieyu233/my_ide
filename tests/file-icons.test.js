const fs = require('fs');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');

const root = path.join(__dirname, '..');
const appJs = fs.readFileSync(path.join(root, 'renderer', 'app.js'), 'utf8');
const treeJs = fs.readFileSync(path.join(root, 'renderer', 'tree.js'), 'utf8');
const docPathsJs = fs.readFileSync(path.join(root, 'renderer', 'document-paths.js'), 'utf8');
const mainJs = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
const preloadJs = fs.readFileSync(path.join(root, 'preload.js'), 'utf8');

test('main/preload expose fs:fileIcon and Tree hydrates native exe icons while App.ftIcon covers apk/exe/docx/db/pdf', async () => {
  assert.match(mainJs, /ipcMain\.handle\('fs:fileIcon'/);
  assert.match(mainJs, /app\.getFileIcon\(p,\s*\{\s*size\s*\}\)/);
  assert.match(preloadJs, /fileIcon:\s*\(p,\s*size\)\s*=>\s*ipcRenderer\.invoke\('fs:fileIcon',\s*p,\s*size\)/);

  const dom = new JSDOM(`<!DOCTYPE html><body><div id="tree"></div><input id="tree-search"><div id="tree-search-clear"></div><div id="tree-open-count"></div></body>`, {
    url: 'http://localhost',
    runScripts: 'outside-only',
  });
  const w = dom.window;
  const iconCalls = [];
  const fakePng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

  w.MI = { toast() {}, copyText() {} };
  w.Modal = { stack: [] };
  w.Viewer = { openTabs: [], activeTab: null, openFile: async () => {} };
  w.myIDE = {
    fs: {
      readDir: async () => [
        { name: 'Phantom_win.exe', path: 'C:/Downloads/Phantom_win.exe', type: 'file', size: 1024, mtime: 1000 },
        { name: 'Phantom_v8a.apk', path: 'C:/Downloads/Phantom_v8a.apk', type: 'file', size: 2048, mtime: 1000 },
        { name: '心理平台改动.docx', path: 'C:/Downloads/心理平台改动.docx', type: 'file', size: 512, mtime: 1000 },
        { name: 'memory.db', path: 'C:/Downloads/memory.db', type: 'file', size: 512, mtime: 1000 },
        { name: 'spec.pdf', path: 'C:/Downloads/spec.pdf', type: 'file', size: 512, mtime: 1000 },
        { name: 'plain.bin', path: 'C:/Downloads/plain.bin', type: 'file', size: 512, mtime: 1000 },
      ],
      fileIcon: async (p) => {
        iconCalls.push(p);
        return { ok: true, data: fakePng };
      },
    },
  };

  try {
    w.eval(docPathsJs);
    // Extract FT_SVG + ftIcon + dirIcon via minimal eval of App
    const ftBlock = appJs.match(/const FT_SVG = \{[\s\S]*?function dirIcon\(open\) \{[\s\S]*?\}/);
    assert.ok(ftBlock, 'FT_SVG / ftIcon block should exist in renderer/app.js');
    w.eval(ftBlock[0] + '\nwindow.App = { root: "C:/Downloads", ftIcon, dirIcon, refreshGit() {} };');
    w.eval(treeJs);

    const generic = w.App.ftIcon('plain.bin');
    for (const file of ['Phantom_v8a.apk', 'Phantom_win.exe', '心理平台改动.docx', 'memory.db', 'spec.pdf', 'slides.pptx', 'novel.epub']) {
      assert.notEqual(w.App.ftIcon(file), generic, `${file} should use dedicated semantic SVG icon instead of generic file icon`);
    }
    assert.match(w.App.ftIcon('Phantom_v8a.apk'), /#7ec699/);
    assert.match(w.App.ftIcon('心理平台改动.docx'), /#5b9bd5/);
    assert.match(w.App.ftIcon('memory.db'), /#e5c07b/);

    await w.Tree.setRoot('C:/Downloads');
    await new Promise(r => setTimeout(r, 30));

    // Only the .exe should call native fileIcon IPC
    assert.deepEqual(iconCalls, ['C:/Downloads/Phantom_win.exe']);
    const exeRow = [...w.document.querySelectorAll('.tree-row')].find(r => r.dataset.path === 'C:/Downloads/Phantom_win.exe');
    assert.ok(exeRow, 'exe row should be rendered');
    const img = exeRow.querySelector('.ic-file img.ft-native-ic');
    assert.ok(img, 'exe row should hydrate to native <img class="ft-native-ic">');
    assert.equal(img.src, fakePng);

    // Re-rendering should reuse cache with zero additional IPC calls
    await w.Tree.render();
    await new Promise(r => setTimeout(r, 20));
    assert.equal(iconCalls.length, 1, 'cached native icon must not re-invoke IPC on re-render');
    const exeRow2 = [...w.document.querySelectorAll('.tree-row')].find(r => r.dataset.path === 'C:/Downloads/Phantom_win.exe');
    assert.ok(exeRow2.querySelector('.ic-file img.ft-native-ic'), 're-rendered exe row keeps native icon synchronously');
  } finally {
    w.close();
  }
});
