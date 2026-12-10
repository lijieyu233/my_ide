'use strict';

const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const { fileURLToPath } = require('url');

const ERROR_MORE_DATA = 234;
const PROCESS_DUP_HANDLE = 0x0040;
const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
const FILE_TYPE_DISK = 1;
const DELETE_ACCESS = 0x00010000;
const OPEN_EXISTING = 3;
const FILE_FLAG_BACKUP_SEMANTICS = 0x02000000;
const INVALID_HANDLE_ADDR = BigInt('0xffffffffffffffff');
const STATUS_INFO_LENGTH_MISMATCH = 0xC0000004;
const RM_BATCH_SIZE = 120;
const DEFAULT_MAX_DIR_FILES = 1500;
const DEFAULT_MAX_PROBE_DIRS = 600;

// 禁止直接结束的 Windows 关键系统进程（小写映像名）
const PROTECTED_EXES = new Set([
  'system', 'registry', 'smss.exe', 'csrss.exe', 'wininit.exe', 'winlogon.exe',
  'services.exe', 'lsass.exe', 'svchost.exe', 'dwm.exe', 'explorer.exe',
  'fontdrvhost.exe', 'sihost.exe', 'taskhostw.exe', 'ctfmon.exe',
  'runtimebroker.exe', 'searchindexer.exe', 'spoolsv.exe', 'audiodg.exe',
  'msmpeng.exe', 'nissrv.exe', 'securityhealthservice.exe',
]);

let winApi = null;
function loadWinApi() {
  if (process.platform !== 'win32') return null;
  if (winApi) return winApi;
  const koffi = require('koffi');
  const rm = koffi.load('rstrtmgr.dll');
  const k32 = koffi.load('kernel32.dll');
  const ntdll = koffi.load('ntdll.dll');
  const FILETIME = koffi.struct('MYIDE_RM_FILETIME', {
    dwLowDateTime: 'uint32',
    dwHighDateTime: 'uint32',
  });
  const RM_UNIQUE_PROCESS = koffi.struct('MYIDE_RM_UNIQUE_PROCESS', {
    dwProcessId: 'uint32',
    ProcessStartTime: FILETIME,
  });
  const RM_PROCESS_INFO = koffi.struct('MYIDE_RM_PROCESS_INFO', {
    Process: RM_UNIQUE_PROCESS,
    strAppName: koffi.array('uint16', 256),
    strServiceShortName: koffi.array('uint16', 64),
    ApplicationType: 'uint32',
    AppStatus: 'uint32',
    TSSessionId: 'uint32',
    bRestartable: 'int32',
  });
  winApi = {
    koffi,
    RmStartSession: rm.func('uint32 __stdcall RmStartSession(_Out_ uint32 *pSessionHandle, uint32 dwSessionFlags, uint16 *strSessionKey)'),
    RmRegisterResources: rm.func('uint32 __stdcall RmRegisterResources(uint32 dwSessionHandle, uint32 nFiles, str16 *rgsFilenames, uint32 nApplications, void *rgApplications, uint32 nServices, void *rgsServiceNames)'),
    RmGetList: rm.func('uint32 __stdcall RmGetList(uint32 dwSessionHandle, _Out_ uint32 *pnProcInfoNeeded, _Inout_ uint32 *pnProcInfo, _Out_ MYIDE_RM_PROCESS_INFO *rgAffectedApps, _Inout_ uint32 *lpdwRebootReasons)'),
    RmEndSession: rm.func('uint32 __stdcall RmEndSession(uint32 dwSessionHandle)'),
    OpenProcess: k32.func('void * __stdcall OpenProcess(uint32 dwDesiredAccess, int bInheritHandle, uint32 dwProcessId)'),
    GetCurrentProcess: k32.func('void * __stdcall GetCurrentProcess()'),
    DuplicateHandle: k32.func('int __stdcall DuplicateHandle(void *hSourceProcessHandle, void *hSourceHandle, void *hTargetProcessHandle, _Out_ void **lpTargetHandle, uint32 dwDesiredAccess, int bInheritHandle, uint32 dwOptions)'),
    GetFileType: k32.func('uint32 __stdcall GetFileType(void *hFile)'),
    GetFinalPathNameByHandleW: k32.func('uint32 __stdcall GetFinalPathNameByHandleW(void *hFile, uint16 *lpszFilePath, uint32 cchFilePath, uint32 dwFlags)'),
    CreateFileW: k32.func('void * __stdcall CreateFileW(str16 lpFileName, uint32 dwDesiredAccess, uint32 dwShareMode, void *lpSecurityAttributes, uint32 dwCreationDisposition, uint32 dwFlagsAndAttributes, void *hTemplateFile)'),
    GetLastError: k32.func('uint32 __stdcall GetLastError()'),
    QueryFullProcessImageNameW: k32.func('int __stdcall QueryFullProcessImageNameW(void *hProcess, uint32 dwFlags, uint16 *lpExeName, _Inout_ uint32 *lpdwSize)'),
    CloseHandle: k32.func('int __stdcall CloseHandle(void *hObject)'),
    NtQuerySystemInformation: ntdll.func('int32 __stdcall NtQuerySystemInformation(uint32 SystemInformationClass, void *SystemInformation, uint32 SystemInformationLength, _Out_ uint32 *ReturnLength)'),
  };
  return winApi;
}

function decodeU16Array(arr) {
  if (!arr || !arr.length) return '';
  let end = arr.indexOf(0);
  if (end < 0) end = arr.length;
  if (end === 0) return '';
  const u16 = new Uint16Array(end);
  for (let i = 0; i < end; i++) u16[i] = arr[i];
  return Buffer.from(u16.buffer).toString('utf16le').trim();
}

function queryProcessExePath(api, pid) {
  if (!api || !pid || pid <= 4) return '';
  let h = null;
  try {
    h = api.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
    if (!h) return '';
    const size = [1024];
    const buf = new Uint16Array(size[0]);
    if (!api.QueryFullProcessImageNameW(h, 0, buf, size) || !size[0]) return '';
    return Buffer.from(buf.buffer, 0, size[0] * 2).toString('utf16le').trim();
  } catch {
    return '';
  } finally {
    if (h) {
      try { api.CloseHandle(h); } catch {}
    }
  }
}

function queryRestartManager(api, filePaths) {
  if (!api || !filePaths.length) return [];
  const handle = [0];
  const sessionKey = new Uint16Array(33); // CCH_RM_SESSION_KEY + 1
  const startRc = api.RmStartSession(handle, 0, sessionKey);
  if (startRc !== 0) {
    throw Object.assign(Error('无法启动 Windows Restart Manager 会话（错误码 ' + startRc + '）'), { code: 'RM_START_FAILED', win32Code: startRc });
  }
  try {
    const regRc = api.RmRegisterResources(handle[0], filePaths.length, filePaths, 0, null, 0, null);
    if (regRc !== 0) {
      throw Object.assign(Error('注册检测文件失败（错误码 ' + regRc + '）'), { code: 'RM_REGISTER_FAILED', win32Code: regRc });
    }
    const need = [0], count = [0], reason = [0];
    let rc = api.RmGetList(handle[0], need, count, null, reason);
    if (rc === 0 || need[0] === 0) return [];
    if (rc !== ERROR_MORE_DATA) {
      throw Object.assign(Error('读取占用进程列表失败（错误码 ' + rc + '）'), { code: 'RM_LIST_FAILED', win32Code: rc });
    }
    // 允许并发进程变化时最多重试两次扩容
    for (let attempt = 0; attempt < 3; attempt++) {
      const cap = Math.max(need[0], 1);
      const arr = new Array(cap);
      count[0] = cap;
      rc = api.RmGetList(handle[0], need, count, arr, reason);
      if (rc === 0) {
        const out = [];
        for (let i = 0; i < count[0]; i++) {
          const item = arr[i];
          if (!item || !item.Process) continue;
          out.push({
            pid: Number(item.Process.dwProcessId) || 0,
            appName: decodeU16Array(item.strAppName),
            serviceName: decodeU16Array(item.strServiceShortName),
            appType: Number(item.ApplicationType) || 0,
          });
        }
        return out;
      }
      if (rc !== ERROR_MORE_DATA) {
        throw Object.assign(Error('读取占用进程列表失败（错误码 ' + rc + '）'), { code: 'RM_LIST_FAILED', win32Code: rc });
      }
    }
    return [];
  } finally {
    try { api.RmEndSession(handle[0]); } catch {}
  }
}

function normalizeTargetInput(rawPath) {
  let s = String(rawPath || '').trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    s = s.slice(1, -1).trim();
  }
  return s;
}

function collectDirFiles(rootDir, maxFiles = DEFAULT_MAX_DIR_FILES, maxDirs = DEFAULT_MAX_PROBE_DIRS) {
  const files = [];
  const dirs = [rootDir];
  let truncated = false;
  const stack = [rootDir];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (ent.isSymbolicLink()) continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        stack.push(full);
        if (dirs.length < maxDirs) dirs.push(full);
      } else if (ent.isFile()) {
        files.push(full);
        if (files.length >= maxFiles) {
          truncated = true;
          return { files, dirs, truncated };
        }
      }
    }
  }
  return { files, dirs, truncated };
}

function canonicalPath(p) {
  const abs = path.resolve(String(p || ''));
  try { return (fs.realpathSync.native || fs.realpathSync)(abs); }
  catch { return abs; }
}

function normWinPath(p) {
  return canonicalPath(p).replace(/[\\/]+$/, '').toLowerCase();
}

function isSameOrDescendant(rootNorm, candidatePath) {
  const low = normWinPath(candidatePath);
  return low === rootNorm || low.startsWith(rootNorm + '\\');
}

function probeLockedSubpaths(api, resolved, kind, dirs) {
  if (!api || !api.CreateFileW || !api.GetLastError || !api.CloseHandle || !api.koffi) return [];
  const targets = kind === 'dir' ? dirs : [resolved];
  const locked = [];
  for (const p of targets) {
    try {
      const flags = kind === 'dir' ? FILE_FLAG_BACKUP_SEMANTICS : 0;
      const h = api.CreateFileW(p, DELETE_ACCESS, 0, null, OPEN_EXISTING, flags, null);
      const err = api.GetLastError();
      const addr = h ? api.koffi.address(h) : 0n;
      if (!h || addr === INVALID_HANDLE_ADDR || addr === 0n) {
        if (err === 32 || err === 33 || err === 5) {
          locked.push({
            path: p,
            relPath: kind === 'dir' ? (path.relative(resolved, p) || path.basename(resolved)) : path.basename(resolved),
            kind,
            win32Code: err,
          });
        }
      } else {
        api.CloseHandle(h);
      }
    } catch {}
  }
  return locked;
}

function scanDirectoryHandles(api, resolved, recordHit) {
  if (!api || !api.NtQuerySystemInformation || !api.DuplicateHandle || !api.GetFileType || !api.GetFinalPathNameByHandleW || !api.GetCurrentProcess) return;
  if (process.arch !== 'x64') return;
  const rootNorm = normWinPath(resolved);
  let probeFd = null;
  try {
    probeFd = fs.openSync(process.execPath, 'r');
    let size = 16 * 1024 * 1024;
    let buf = null;
    const retLen = [0];
    let ok = false;
    for (let i = 0; i < 6; i++) {
      buf = Buffer.allocUnsafe(size);
      const st = api.NtQuerySystemInformation(64, buf, size, retLen);
      if (st === 0) { ok = true; break; }
      if ((st >>> 0) === STATUS_INFO_LENGTH_MISMATCH) {
        size = Math.max(size * 2, retLen[0] + 1024 * 1024);
        continue;
      }
      return;
    }
    if (!ok || !buf) return;

    const count = Number(buf.readBigUInt64LE(0));
    let fileTypeIdx = -1;
    for (let i = 0; i < count; i++) {
      const off = 16 + i * 40;
      if (off + 40 > buf.length) break;
      const pid = Number(buf.readBigUInt64LE(off + 8));
      if (pid !== process.pid) continue;
      const hVal = Number(buf.readBigUInt64LE(off + 16));
      if (api.GetFileType(hVal) === FILE_TYPE_DISK) {
        fileTypeIdx = buf.readUInt16LE(off + 30);
        break;
      }
    }
    if (fileTypeIdx < 0) return;

    const byPid = new Map();
    for (let i = 0; i < count; i++) {
      const off = 16 + i * 40;
      if (off + 40 > buf.length) break;
      if (buf.readUInt16LE(off + 30) !== fileTypeIdx) continue;
      const pid = Number(buf.readBigUInt64LE(off + 8));
      if (pid <= 4 || pid === process.pid) continue;
      const hVal = Number(buf.readBigUInt64LE(off + 16));
      let arr = byPid.get(pid);
      if (!arr) { arr = []; byPid.set(pid, arr); }
      arr.push(hVal);
    }

    const me = api.GetCurrentProcess();
    const pathBuf = new Uint16Array(1024);
    for (const [pid, handles] of byPid) {
      const hProc = api.OpenProcess(PROCESS_DUP_HANDLE | PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
      if (!hProc) continue;
      try {
        let exeName = '';
        for (const hVal of handles) {
          const dup = [null];
          if (!api.DuplicateHandle(hProc, hVal, me, dup, 0, 0, 0) || !dup[0]) continue;
          try {
            if (api.GetFileType(dup[0]) !== FILE_TYPE_DISK) continue;
            const n = api.GetFinalPathNameByHandleW(dup[0], pathBuf, 1024, 0);
            if (n > 0 && n < 1024) {
              let p = Buffer.from(pathBuf.buffer, 0, n * 2).toString('utf16le');
              if (p.startsWith('\\\\?\\')) p = p.slice(4);
              if (isSameOrDescendant(rootNorm, p)) {
                if (!exeName) {
                  const fullExe = queryProcessExePath(api, pid);
                  exeName = fullExe ? path.basename(fullExe) : ('PID ' + pid);
                }
                recordHit({ pid, appName: exeName, serviceName: '', appType: 0 }, p);
              }
            }
          } finally {
            try { api.CloseHandle(dup[0]); } catch {}
          }
        }
      } finally {
        try { api.CloseHandle(hProc); } catch {}
      }
    }
  } catch {
    // 系统句柄扫描失败时静默降级，不影响 Restart Manager 结果
  } finally {
    if (probeFd !== null) {
      try { fs.closeSync(probeFd); } catch {}
    }
  }
}

function queryExplorerWindows(resolved) {
  if (process.platform !== 'win32') return Promise.resolve([]);
  const rootNorm = normWinPath(resolved);
  const ps = [
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8;',
    '$shell = New-Object -ComObject Shell.Application;',
    '$list = @();',
    'foreach ($w in $shell.Windows()) {',
    '  try {',
    '    $url = [string]$w.LocationURL;',
    '    if ($url -like "file://*") {',
    '      $list += [pscustomobject]@{ hwnd = [int64]$w.HWND; name = [string]$w.LocationName; url = $url };',
    '    }',
    '  } catch {}',
    '}',
    'ConvertTo-Json -InputObject $list -Compress',
  ].join(' ');
  return new Promise((resolve) => {
    cp.execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
      windowsHide: true,
      timeout: 3500,
      encoding: 'utf8',
    }, (err, stdout) => {
      if (err || !stdout || !stdout.trim()) return resolve([]);
      try {
        const parsed = JSON.parse(stdout.trim());
        const rows = Array.isArray(parsed) ? parsed : (parsed && typeof parsed === 'object' ? [parsed] : []);
        const matched = [];
        for (const row of rows) {
          const url = typeof row?.url === 'string' ? row.url.trim() : '';
          if (!url) continue;
          let localPath = '';
          try { localPath = fileURLToPath(url); } catch { continue; }
          if (!isSameOrDescendant(rootNorm, localPath)) continue;
          matched.push({
            hwnd: Number(row.hwnd) || 0,
            name: String(row.name || path.basename(localPath) || localPath),
            url,
            path: localPath,
            relPath: path.relative(canonicalPath(resolved), canonicalPath(localPath)) || path.basename(resolved),
          });
        }
        resolve(matched);
      } catch {
        resolve([]);
      }
    });
  });
}

async function closeExplorerWindow(rawHwnd, targetUrl, opts = {}) {
  const hwnd = Number(rawHwnd);
  const url = String(targetUrl || '').trim();
  if (!Number.isSafeInteger(hwnd) || hwnd <= 0 || !/^file:\/\//i.test(url)) {
    return { ok: false, errorCode: 'INVALID_WINDOW', error: '资源管理器窗口标识无效' };
  }
  if (typeof opts._closeWindow === 'function') {
    return await opts._closeWindow(hwnd, url);
  }
  if (process.platform !== 'win32') {
    return { ok: false, errorCode: 'UNSUPPORTED_PLATFORM', error: '当前平台不支持关闭资源管理器窗口' };
  }
  const ps = [
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8;',
    '$targetHwnd = [int64]$env:MYIDE_EXP_HWND;',
    '$targetUrl = [string]$env:MYIDE_EXP_URL;',
    '$shell = New-Object -ComObject Shell.Application;',
    '$closed = 0;',
    'foreach ($w in @($shell.Windows())) {',
    '  try {',
    '    if ([int64]$w.HWND -eq $targetHwnd -and [string]$w.LocationURL -ieq $targetUrl) {',
    '      $w.Quit();',
    '      $closed++;',
    '    }',
    '  } catch {}',
    '}',
    'Write-Output $closed',
  ].join(' ');
  const closed = await new Promise((resolve) => {
    cp.execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
      windowsHide: true,
      timeout: 4000,
      encoding: 'utf8',
      env: { ...process.env, MYIDE_EXP_HWND: String(hwnd), MYIDE_EXP_URL: url },
    }, (err, stdout) => {
      if (err) return resolve(-1);
      resolve(Number.parseInt(String(stdout || '').trim(), 10) || 0);
    });
  });
  if (closed < 0) {
    return { ok: false, errorCode: 'CLOSE_EXPLORER_FAILED', error: '未能关闭该资源管理器窗口，请手动关闭后重试' };
  }
  await new Promise((r) => setTimeout(r, opts.settleMs ?? 220));
  return { ok: true, hwnd, closed };
}

function classifyRole(proc, exeName, selfPids) {
  const pid = Number(proc.pid) || 0;
  if (pid === process.pid || (selfPids && selfPids.has(pid))) return 'self';
  const lower = String(exeName || '').toLowerCase();
  if (
    pid <= 4 ||
    proc.appType === 3 || // RmService
    proc.appType === 4 || // RmExplorer
    proc.appType === 1000 || // RmCritical
    PROTECTED_EXES.has(lower) ||
    !!proc.serviceName
  ) {
    return 'system';
  }
  return 'normal';
}

function sortProcesses(list) {
  const rank = { normal: 0, self: 1, system: 2 };
  return list.sort((a, b) => (rank[a.role] - rank[b.role]) || (a.pid - b.pid));
}

function inspectFileLocks(rawPath, opts = {}) {
  const t0 = Date.now();
  const cleaned = normalizeTargetInput(rawPath);
  if (!cleaned) {
    return { ok: false, errorCode: 'EMPTY_PATH', error: '请输入需要检测的本地文件或文件夹路径' };
  }
  if (/^remote:\/\//i.test(cleaned)) {
    return { ok: false, errorCode: 'REMOTE_UNSUPPORTED', error: '远程路径不支持本地占用检测' };
  }
  if (process.platform !== 'win32' && !opts._winApi) {
    return { ok: false, errorCode: 'UNSUPPORTED_PLATFORM', error: '文件占用检测当前仅支持 Windows 平台' };
  }
  const resolved = path.resolve(cleaned);
  let stat;
  try {
    stat = fs.lstatSync(resolved);
  } catch (e) {
    return {
      ok: false,
      targetPath: resolved,
      errorCode: e && e.code === 'ENOENT' ? 'ENOENT' : 'STAT_FAILED',
      error: e && e.code === 'ENOENT' ? '路径不存在，请核对后重试' : ('无法访问路径：' + String(e.message || e)),
    };
  }
  if (!stat.isFile() && !stat.isDirectory()) {
    return { ok: false, targetPath: resolved, errorCode: 'UNSUPPORTED_TARGET', error: '仅支持检测普通本地文件或文件夹' };
  }

  const api = opts._winApi || loadWinApi();
  const selfPids = new Set([process.pid, ...((opts.selfPids || []).map((n) => Number(n)).filter(Boolean))]);
  const kind = stat.isDirectory() ? 'dir' : 'file';

  let fileList = [resolved];
  let dirList = [];
  let truncated = false;
  if (kind === 'dir') {
    const collected = collectDirFiles(resolved, opts.maxFiles || DEFAULT_MAX_DIR_FILES, opts.maxDirs || DEFAULT_MAX_PROBE_DIRS);
    fileList = collected.files;
    dirList = collected.dirs;
    truncated = collected.truncated;
  }

  // pid -> { proc, files: Set<string> }
  const map = new Map();
  const canonicalResolved = canonicalPath(resolved);
  const recordHit = (proc, filePath) => {
    if (!proc || !proc.pid) return;
    let entry = map.get(proc.pid);
    if (!entry) {
      entry = { proc, files: new Set() };
      map.set(proc.pid, entry);
    }
    const canonFile = canonicalPath(filePath);
    const label = kind === 'dir' ? (path.relative(canonicalResolved, canonFile) || path.basename(canonicalResolved)) : path.basename(canonicalResolved);
    entry.files.add(label);
  };

  try {
    if (kind === 'file') {
      const hits = queryRestartManager(api, fileList);
      for (const h of hits) recordHit(h, resolved);
    } else {
      // 目录：按批快速筛查；仅对命中占用的批次做二分精准归属子文件，兼顾速度与准确度
      const bisect = (subset) => {
        if (!subset.length) return;
        const hits = queryRestartManager(api, subset);
        if (!hits.length) return;
        if (subset.length === 1) {
          for (const h of hits) recordHit(h, subset[0]);
          return;
        }
        const mid = Math.ceil(subset.length / 2);
        bisect(subset.slice(0, mid));
        bisect(subset.slice(mid));
      };
      for (let i = 0; i < fileList.length; i += RM_BATCH_SIZE) {
        bisect(fileList.slice(i, i + RM_BATCH_SIZE));
      }
      // 补充扫描目录句柄（Restart Manager 天生检测不到终端 CWD / 目录监听等目录句柄）
      if (!opts.skipHandleScan) {
        scanDirectoryHandles(api, resolved, recordHit);
      }
    }
  } catch (e) {
    return {
      ok: false,
      targetPath: resolved,
      kind,
      errorCode: e.code || 'INSPECT_FAILED',
      error: String(e.message || e),
    };
  }

  const lockedPaths = opts.skipProbe ? [] : probeLockedSubpaths(api, resolved, kind, dirList);

  const processes = [];
  for (const { proc, files } of map.values()) {
    const exePath = queryProcessExePath(api, proc.pid);
    const exeName = exePath ? path.basename(exePath) : (proc.serviceName || '');
    const role = classifyRole(proc, exeName, selfPids);
    const appName = role === 'self'
      ? (proc.appName ? proc.appName + '（当前 KiraKira）' : 'KiraKira（当前窗口）')
      : (proc.appName || exeName || ('PID ' + proc.pid));
    processes.push({
      pid: proc.pid,
      appName,
      exeName: exeName || appName,
      exePath,
      serviceName: proc.serviceName || '',
      appType: proc.appType,
      role,
      killable: role === 'normal',
      files: [...files].sort(),
    });
  }

  sortProcesses(processes);
  return {
    ok: true,
    targetPath: resolved,
    kind,
    scannedFiles: fileList.length,
    scannedDirs: dirList.length,
    truncated,
    durationMs: Date.now() - t0,
    processes,
    explorerWindows: [],
    lockedPaths,
  };
}

async function inspectFileLocksFull(rawPath, opts = {}) {
  const t0 = Date.now();
  const res = inspectFileLocks(rawPath, opts);
  if (!res.ok) return res;
  // 仅在目录探测到句柄占用（或显式要求）时再查资源管理器窗口，避免无占用时平白多开 PowerShell
  if (res.kind === 'dir' && (res.lockedPaths.length > 0 || opts.alwaysCheckExplorer)) {
    const queryFn = opts._queryExplorerWindows || queryExplorerWindows;
    try {
      const wins = await queryFn(res.targetPath);
      if (Array.isArray(wins) && wins.length) res.explorerWindows = wins;
    } catch {}
    res.durationMs = Date.now() - t0;
  }
  return res;
}

async function terminateLockProcess(rawPid, targetPath, opts = {}) {
  const pid = Number(rawPid);
  if (!Number.isInteger(pid) || pid <= 4) {
    return { ok: false, errorCode: 'PROTECTED_PROCESS', error: '系统关键进程受保护，禁止结束' };
  }
  const selfPids = new Set([process.pid, ...((opts.selfPids || []).map((n) => Number(n)).filter(Boolean))]);
  if (selfPids.has(pid)) {
    return { ok: false, errorCode: 'SELF_PROCESS', error: '不能结束当前 KiraKira 进程，请先关闭对应标签页' };
  }
  const api = opts._winApi || loadWinApi();
  if (process.platform === 'win32' || opts._winApi) {
    const exePath = queryProcessExePath(api, pid);
    const exeName = exePath ? path.basename(exePath).toLowerCase() : '';
    if (PROTECTED_EXES.has(exeName)) {
      return { ok: false, errorCode: 'PROTECTED_PROCESS', error: `${exeName} 为系统关键进程，禁止直接结束` };
    }
  }
  const killFn = opts._kill || ((p) => process.kill(p));
  try {
    killFn(pid);
  } catch (e) {
    if (e && e.code === 'ESRCH') {
      return { ok: true, pid, alreadyExited: true };
    }
    if (e && e.code === 'EPERM') {
      return { ok: false, pid, errorCode: 'EPERM', error: '权限不足，无法结束该进程（可能为高权限或系统进程）' };
    }
    return { ok: false, pid, errorCode: (e && e.code) || 'KILL_FAILED', error: '结束进程失败：' + String(e.message || e) };
  }
  // 等待进程真实退出、内核完成句柄回收后再返回，避免前端立即重检时短暂看到残留句柄
  const maxWaitMs = opts.settleMs ?? 600;
  const deadline = Date.now() + maxWaitMs;
  if (!opts._kill) {
    while (Date.now() < deadline) {
      try {
        process.kill(pid, 0);
      } catch (e) {
        if (e && e.code === 'ESRCH') break;
        break;
      }
      await new Promise((r) => setTimeout(r, 40));
    }
  }
  await new Promise((r) => setTimeout(r, Math.min(opts.settleMs ?? 80, 150)));
  return { ok: true, pid };
}

module.exports = {
  inspectFileLocks,
  inspectFileLocksFull,
  terminateLockProcess,
  closeExplorerWindow,
  queryExplorerWindows,
  normalizeTargetInput,
  PROTECTED_EXES,
};
