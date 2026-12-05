'use strict';

const fs = require('fs');
const path = require('path');

const ERROR_MORE_DATA = 234;
const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
const RM_BATCH_SIZE = 120;
const DEFAULT_MAX_DIR_FILES = 1500;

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
    RmStartSession: rm.func('uint32 __stdcall RmStartSession(_Out_ uint32 *pSessionHandle, uint32 dwSessionFlags, uint16 *strSessionKey)'),
    RmRegisterResources: rm.func('uint32 __stdcall RmRegisterResources(uint32 dwSessionHandle, uint32 nFiles, str16 *rgsFilenames, uint32 nApplications, void *rgApplications, uint32 nServices, void *rgsServiceNames)'),
    RmGetList: rm.func('uint32 __stdcall RmGetList(uint32 dwSessionHandle, _Out_ uint32 *pnProcInfoNeeded, _Inout_ uint32 *pnProcInfo, _Out_ MYIDE_RM_PROCESS_INFO *rgAffectedApps, _Inout_ uint32 *lpdwRebootReasons)'),
    RmEndSession: rm.func('uint32 __stdcall RmEndSession(uint32 dwSessionHandle)'),
    OpenProcess: k32.func('void * __stdcall OpenProcess(uint32 dwDesiredAccess, int bInheritHandle, uint32 dwProcessId)'),
    QueryFullProcessImageNameW: k32.func('int __stdcall QueryFullProcessImageNameW(void *hProcess, uint32 dwFlags, uint16 *lpExeName, _Inout_ uint32 *lpdwSize)'),
    CloseHandle: k32.func('int __stdcall CloseHandle(void *hObject)'),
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

function collectDirFiles(rootDir, maxFiles = DEFAULT_MAX_DIR_FILES) {
  const files = [];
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
      } else if (ent.isFile()) {
        files.push(full);
        if (files.length >= maxFiles) {
          truncated = true;
          return { files, truncated };
        }
      }
    }
  }
  return { files, truncated };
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
  let truncated = false;
  if (kind === 'dir') {
    const collected = collectDirFiles(resolved, opts.maxFiles || DEFAULT_MAX_DIR_FILES);
    fileList = collected.files;
    truncated = collected.truncated;
  }

  // pid -> { proc, files: Set<string> }
  const map = new Map();
  const recordHit = (proc, filePath) => {
    if (!proc || !proc.pid) return;
    let entry = map.get(proc.pid);
    if (!entry) {
      entry = { proc, files: new Set() };
      map.set(proc.pid, entry);
    }
    const label = kind === 'dir' ? (path.relative(resolved, filePath) || path.basename(filePath)) : path.basename(filePath);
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

  const processes = [];
  for (const { proc, files } of map.values()) {
    const exePath = queryProcessExePath(api, proc.pid);
    const exeName = exePath ? path.basename(exePath) : (proc.serviceName || '');
    const role = classifyRole(proc, exeName, selfPids);
    const appName = role === 'self'
      ? (proc.appName ? proc.appName + '（当前 MyIDE）' : 'MyIDE（当前窗口）')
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
    truncated,
    durationMs: Date.now() - t0,
    processes,
  };
}

async function terminateLockProcess(rawPid, targetPath, opts = {}) {
  const pid = Number(rawPid);
  if (!Number.isInteger(pid) || pid <= 4) {
    return { ok: false, errorCode: 'PROTECTED_PROCESS', error: '系统关键进程受保护，禁止结束' };
  }
  const selfPids = new Set([process.pid, ...((opts.selfPids || []).map((n) => Number(n)).filter(Boolean))]);
  if (selfPids.has(pid)) {
    return { ok: false, errorCode: 'SELF_PROCESS', error: '不能结束当前 MyIDE 进程，请先关闭对应标签页' };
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
  // 给操作系统短暂回收句柄的时间，随后前端会自动重检
  await new Promise((r) => setTimeout(r, opts.settleMs ?? 150));
  return { ok: true, pid };
}

module.exports = {
  inspectFileLocks,
  terminateLockProcess,
  normalizeTargetInput,
  PROTECTED_EXES,
};
