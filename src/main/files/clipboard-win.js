// 原生 Win32 剪贴板文件列表读写（CF_HDROP + Preferred DropEffect + MyIDE_CopyMark）
//
// 为什么不用 PowerShell System.Windows.Forms：
// 1. 每次启动 powershell.exe -STA + Add-Type System.Windows.Forms 冷加载耗时 1200~2000ms；
// 2. 以前 clip:copyFiles 同步写完 MyIDE_CopyMark 后再异步起 PowerShell 覆盖写 CF_HDROP，
//    导致 PowerShell 的 SetDataObject 清空了 MyIDE_CopyMark，紧接着 Ctrl+V 时 clip:getFiles
//    误以为是外部剪贴板又再起一次 PowerShell 读 CF_HDROP —— 仅读写剪贴板就白白卡掉 1.6 秒。
// 直接走 user32/kernel32/shell32 原生 API：一次 OpenClipboard 原子写齐全部格式，读写均 < 1ms。

const path = require('path');

const CF_UNICODETEXT = 13;
const CF_HDROP = 15;
const GMEM_MOVEABLE = 0x0002;
const GMEM_ZEROINIT = 0x0040;
const GHND = GMEM_MOVEABLE | GMEM_ZEROINIT;

let native = null;
const sleepBuf = new Int32Array(new SharedArrayBuffer(4));
function sleepSync(ms) {
  try { Atomics.wait(sleepBuf, 0, 0, ms); } catch {}
}

function api() {
  if (process.platform !== 'win32') return null;
  if (!native) {
    const koffi = require('koffi');
    const user32 = koffi.load('user32.dll');
    const kernel32 = koffi.load('kernel32.dll');
    const shell32 = koffi.load('shell32.dll');
    native = {
      openClipboard: user32.func('__stdcall', 'OpenClipboard', 'int', ['void *']),
      closeClipboard: user32.func('__stdcall', 'CloseClipboard', 'int', []),
      emptyClipboard: user32.func('__stdcall', 'EmptyClipboard', 'int', []),
      isFormatAvailable: user32.func('__stdcall', 'IsClipboardFormatAvailable', 'int', ['uint32']),
      registerFormat: user32.func('__stdcall', 'RegisterClipboardFormatW', 'uint32', ['str16']),
      getClipboardData: user32.func('__stdcall', 'GetClipboardData', 'void *', ['uint32']),
      setClipboardData: user32.func('__stdcall', 'SetClipboardData', 'void *', ['uint32', 'void *']),
      globalAlloc: kernel32.func('__stdcall', 'GlobalAlloc', 'void *', ['uint32', 'uintptr_t']),
      globalLock: kernel32.func('__stdcall', 'GlobalLock', 'void *', ['void *']),
      globalUnlock: kernel32.func('__stdcall', 'GlobalUnlock', 'int', ['void *']),
      globalFree: kernel32.func('__stdcall', 'GlobalFree', 'void *', ['void *']),
      globalSize: kernel32.func('__stdcall', 'GlobalSize', 'uintptr_t', ['void *']),
      rtlMoveMemoryToPtr: kernel32.func('__stdcall', 'RtlMoveMemory', 'void', ['void *', 'const void *', 'uintptr_t']),
      rtlMoveMemoryFromPtr: kernel32.func('__stdcall', 'RtlMoveMemory', 'void', ['void *', 'void *', 'uintptr_t']),
      dragQueryFile: shell32.func('__stdcall', 'DragQueryFileW', 'uint32', ['void *', 'uint32', 'void *', 'uint32']),
    };
  }
  return native;
}

function withOpenClipboard(fn) {
  let a;
  try { a = api(); } catch { return { ok: false, unsupported: true }; }
  if (!a) return { ok: false, unsupported: true };
  let opened = false;
  for (const delay of [0, 10, 20, 40, 80, 120, 180]) {
    if (delay) sleepSync(delay);
    try {
      if (a.openClipboard(null) !== 0) {
        opened = true;
        break;
      }
    } catch {}
  }
  if (!opened) return { ok: false, busy: true };
  try {
    return { ok: true, value: fn(a) };
  } finally {
    try { a.closeClipboard(); } catch {}
  }
}

function allocAndSet(a, formatId, buf) {
  if (!formatId || !buf || !buf.length) return false;
  const hMem = a.globalAlloc(GHND, buf.length);
  if (!hMem) return false;
  const ptr = a.globalLock(hMem);
  if (!ptr) {
    a.globalFree(hMem);
    return false;
  }
  try {
    a.rtlMoveMemoryToPtr(ptr, buf, buf.length);
  } finally {
    a.globalUnlock(hMem);
  }
  const placed = a.setClipboardData(formatId, hMem);
  if (!placed) {
    a.globalFree(hMem);
    return false;
  }
  // SetClipboardData 成功后内存所有权归系统剪贴板，严禁再 GlobalFree。
  return true;
}

function buildDropFilesBuffer(paths) {
  const normalized = paths.map((p) => path.resolve(String(p)));
  const payload = Buffer.from(normalized.join('\0') + '\0\0', 'utf16le');
  const header = Buffer.alloc(20, 0);
  header.writeUInt32LE(20, 0); // DROPFILES.pFiles
  header.writeUInt32LE(1, 16); // DROPFILES.fWide = TRUE (UTF-16LE)
  return Buffer.concat([header, payload]);
}

function hasFileDrop() {
  try {
    const a = api();
    return a ? a.isFormatAvailable(CF_HDROP) !== 0 : false;
  } catch {
    return false;
  }
}

function writeFileDropList(paths, options = {}) {
  const list = (Array.isArray(paths) ? paths : [paths]).map((p) => String(p || '').trim()).filter(Boolean);
  if (!list.length) return false;
  const move = !!options.move;
  const mark = options.mark != null ? String(options.mark) : '';
  const text = options.text != null ? String(options.text) : list.join('\n');

  const dropBuf = buildDropFilesBuffer(list);
  const textBuf = Buffer.from(text + '\0', 'utf16le');
  const fileNameWBuf = Buffer.from(path.resolve(list[0]) + '\0', 'utf16le');
  const markBuf = mark ? Buffer.from(mark, 'utf8') : null;
  const dropEffectBuf = Buffer.from([move ? 2 : 1, 0, 0, 0]); // DROPEFFECT_COPY = 1, DROPEFFECT_MOVE = 2

  try {
    const res = withOpenClipboard((a) => {
      if (a.emptyClipboard() === 0) return false;
      const ok = allocAndSet(a, CF_HDROP, dropBuf);
      if (!ok) return false;
      allocAndSet(a, CF_UNICODETEXT, textBuf);
      const fmtFileNameW = a.registerFormat('FileNameW');
      if (fmtFileNameW) allocAndSet(a, fmtFileNameW, fileNameWBuf);
      const fmtDropEffect = a.registerFormat('Preferred DropEffect');
      if (fmtDropEffect) allocAndSet(a, fmtDropEffect, dropEffectBuf);
      if (markBuf) {
        const fmtMark = a.registerFormat('MyIDE_CopyMark');
        if (fmtMark) allocAndSet(a, fmtMark, markBuf);
      }
      return true;
    });
    return !!(res.ok && res.value);
  } catch {
    return false;
  }
}

function readFileDropList() {
  if (!hasFileDrop()) return [];
  const res = withOpenClipboard((a) => {
    const hDrop = a.getClipboardData(CF_HDROP);
    if (!hDrop) return [];
    const count = a.dragQueryFile(hDrop, 0xFFFFFFFF, null, 0);
    if (!count || count === 0xFFFFFFFF) return [];
    const out = [];
    for (let i = 0; i < count; i++) {
      const len = a.dragQueryFile(hDrop, i, null, 0);
      if (!len) continue;
      const buf = Buffer.alloc((len + 1) * 2);
      const copied = a.dragQueryFile(hDrop, i, buf, len + 1);
      if (copied > 0) {
        const s = buf.toString('utf16le', 0, copied * 2).trim();
        if (s) out.push(s);
      }
    }
    return out;
  });
  return res.ok && Array.isArray(res.value) ? res.value : [];
}

function readRegisteredBuffer(formatName) {
  if (!formatName) return null;
  const res = withOpenClipboard((a) => {
    const fmt = a.registerFormat(String(formatName));
    if (!fmt || a.isFormatAvailable(fmt) === 0) return null;
    const hMem = a.getClipboardData(fmt);
    if (!hMem) return null;
    const size = Number(a.globalSize(hMem));
    if (!Number.isFinite(size) || size <= 0 || size > 4 * 1024 * 1024) return null;
    const ptr = a.globalLock(hMem);
    if (!ptr) return null;
    try {
      const out = Buffer.alloc(size);
      a.rtlMoveMemoryFromPtr(out, ptr, size);
      return out;
    } finally {
      a.globalUnlock(hMem);
    }
  });
  return res.ok ? res.value : null;
}

module.exports = {
  hasFileDrop,
  writeFileDropList,
  readFileDropList,
  readRegisteredBuffer,
  buildDropFilesBuffer,
};
