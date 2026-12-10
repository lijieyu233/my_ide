// rename会丢原DACL和ADS；ReplaceFileW合并这些元数据，且必须提供backup才能保全1176/1177失败。
const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
let native;
function getNative() {
  if (!native) {
    const dll = require('koffi').load('kernel32.dll');
    const security = require('koffi').load('advapi32.dll');
    native = {
      replace: dll.func('__stdcall', 'ReplaceFileW', 'int', ['str16', 'str16', 'str16', 'uint32', 'void *', 'void *']),
      lastError: dll.func('__stdcall', 'GetLastError', 'uint32', []),
      getAttributes: dll.func('__stdcall', 'GetFileAttributesW', 'uint32', ['str16']),
      setAttributes: dll.func('__stdcall', 'SetFileAttributesW', 'int', ['str16', 'uint32']),
      move: dll.func('__stdcall', 'MoveFileExW', 'int', ['str16', 'str16', 'uint32']),
      free: dll.func('__stdcall', 'LocalFree', 'void *', ['void *']),
      getSecurity: security.func('uint32_t __stdcall GetNamedSecurityInfoW(str16 name, uint32_t object, uint32_t info, void *owner, void *group, _Out_ void **dacl, void *sacl, _Out_ void **descriptor)'),
      getControl: security.func('int __stdcall GetSecurityDescriptorControl(void *descriptor, _Out_ uint16_t *control, _Out_ uint32_t *revision)'),
      setSecurity: security.func('__stdcall', 'SetNamedSecurityInfoW', 'uint32', ['str16', 'uint32', 'uint32', 'void *', 'void *', 'void *', 'void *']),
    };
  }
  return native;
}

/**
 * 占用类错误的重试封装（2026-11-04 用户「进行下文件操作老是失败 烦死了」）。
 *
 * 背景：这台机器装了绿盾透明加密（TFsdframe / TFsfltdrv / TsdEncrypt / TsdEncryptMF
 * 四个过滤驱动在跑）。它会在文件创建/改名/写入的瞬间短暂持有句柄做加密转换，
 * 与 MoveFileExW / ReplaceFileW 撞上就是 ERROR_SHARING_VIOLATION(32)。
 *
 * 这不是权限问题（ACL 正常）、也不是代码写错 —— 是纯粹的**时序竞争**：
 * 同一操作隔几十毫秒重试往往就成功了。原来是一次性尝试，撞上就报错，
 * 于是「老是失败」。
 *
 * 所以对 32（共享冲突）/ 33（锁冲突）做有限退避重试：5 次、约 15+35+75+150+300ms。
 * ⚠ 只重试这两种瞬时错误。EACCES(5)、EEXIST(183/80) 等**不重试** ——
 * 那些是确定性失败，重试只是把错误延迟暴露，还会让用户多等一秒。
 * 竞态窗口通常几十毫秒，重到 300ms 足够；再长就不如直接报错让用户重试。
 */
const TRANSIENT = new Set([32, 33]);
const RETRY_DELAYS = [15, 35, 75, 150, 300];
const ACCESS_RETRY_DELAYS = [15, 35, 75, 150];
const sleepSync = ms => { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch { const end = Date.now() + ms; while (Date.now() < end) {} } };
/** 执行 attempt()，若返回的 win32 码是瞬时占用错误则退避重试。返回最后一次的 {ok, code}。 */
function withRetry(attempt, retryable = TRANSIENT, delays = RETRY_DELAYS) {
  let result = attempt();
  for (const delay of delays) {
    if (result.ok || !retryable.has(result.code)) return result;
    sleepSync(delay);
    result = attempt();
  }
  return result;
}
function withFsRetry(fn, delays = ACCESS_RETRY_DELAYS) {
  let last;
  for (let i = 0; i <= delays.length; i++) {
    try { return fn(); }
    catch (e) {
      last = e;
      if (!['EBUSY', 'EPERM', 'EACCES'].includes(e?.code) || i === delays.length) throw e;
      sleepSync(delays[i]);
    }
  }
  throw last;
}
function formatWin32MoveError(actionLabel, code) {
  if (code === 5) return { code: 'EACCES', message: '目录或内部文件正被其他程序占用，或权限不足（Win32 5）' };
  if (code === 17) return { code: 'EXDEV', message: '不支持跨磁盘分区直接移动（Win32 17）' };
  if (code === 32 || code === 33) return { code: 'EBUSY', message: '文件或目录正被其他程序占用（Win32 ' + code + '）' };
  if (code === 80 || code === 183) return { code: 'EEXIST', message: '目标已存在（Win32 ' + code + '）' };
  if (code === 206) return { code: 'ENAMETOOLONG', message: '路径长度超出 Windows 限制（Win32 206）' };
  return { code: actionLabel.includes('移动') ? 'MOVE_FAILED' : 'CREATE_FAILED', message: actionLabel + '（' + code + '）' };
}

function createFile(source, target) {
  const api = getNative();
  // 不带REPLACE_EXISTING，既有目标必失败；FAT/exFAT没有硬链接，不能用linkSync创建发行版文件。
  const from = path.toNamespacedPath(source), to = path.toNamespacedPath(target);
  const result = withRetry(() => api.move(from, to, 0) ? { ok: true, code: 0 } : { ok: false, code: api.lastError() });
  if (!result.ok) {
    const code = result.code;
    const formatted = formatWin32MoveError('Windows文件创建失败', code);
    throw Object.assign(Error(formatted.message), { code: formatted.code, win32Code: code });
  }
  return { temporaryMoved: true };
}

// Windows 移动目录时，若内部文件/子目录被占用往往返回 ERROR_ACCESS_DENIED(5) 而非 32；
// 对 32/33 走完整退避、对 5 走短退避以消解绿盾/索引瞬态句柄并给出明确占用提示。
function movePath(source, target) {
  const api = getNative();
  const from = path.toNamespacedPath(source), to = path.toNamespacedPath(target);
  let accessTries = 0;
  let result = api.move(from, to, 0) ? { ok: true, code: 0 } : { ok: false, code: api.lastError() };
  for (const delay of RETRY_DELAYS) {
    if (result.ok) break;
    const isBusy = TRANSIENT.has(result.code);
    const isAccess = result.code === 5 && accessTries < ACCESS_RETRY_DELAYS.length;
    if (!isBusy && !isAccess) break;
    if (result.code === 5) accessTries++;
    sleepSync(delay);
    result = api.move(from, to, 0) ? { ok: true, code: 0 } : { ok: false, code: api.lastError() };
  }
  if (!result.ok) {
    const code = result.code;
    const formatted = formatWin32MoveError('Windows路径移动失败', code);
    throw Object.assign(Error(formatted.message), { code: formatted.code, win32Code: code });
  }
  return { temporaryMoved: true };
}

function prepareTemporary(source, target) {
  const api = getNative(), dacl = [null], descriptor = [null], control = [0], revision = [0];
  try {
    const secGet = withRetry(() => {
      const code = api.getSecurity(path.toNamespacedPath(target), 1, 4, null, null, dacl, null, descriptor);
      if (code === 0) return { ok: true, code: 0 };
      if (descriptor[0]) { api.free(descriptor[0]); descriptor[0] = null; }
      return { ok: false, code };
    });
    if (!secGet.ok) throw Object.assign(Error('无法读取原文件权限（' + secGet.code + '），未写入临时正文'), { code: 'EACCES', win32Code: secGet.code });
    if (!api.getControl(descriptor[0], control, revision)) throw Object.assign(Error('无法读取原文件权限继承状态'), { code: 'EACCES' });
    // 临时文件继承目录权限可能比原文件宽；必须在写入正文前复制DACL及继承标记。
    const flags = (4 | ((control[0] & 0x1000) ? 0x80000000 : 0x20000000)) >>> 0;
    const secSet = withRetry(() => {
      const result = api.setSecurity(path.toNamespacedPath(source), 1, flags, null, null, dacl[0], null);
      return result === 0 ? { ok: true, code: 0 } : { ok: false, code: result };
    });
    if (!secSet.ok) throw Object.assign(Error('无法保全临时文件权限（' + secSet.code + '），未写入临时正文'), { code: 'EACCES', win32Code: secSet.code });
  } finally { if (descriptor[0]) api.free(descriptor[0]); }
}

function createReplacer(api, io = fs) {
  return (source, target) => {
    const backup = path.join(path.dirname(target), '.myide-recover-' + randomUUID() + '.tmp');
    const windowsPath = (name) => path.toNamespacedPath(name);
    const bridge = api || getNative();
    if (bridge.getAttributes) {
      const attrRes = withRetry(() => {
        const attributes = bridge.getAttributes(windowsPath(target));
        // ReplaceFile只保证文档列出的元数据；隐藏/系统/索引等普通属性从原文件显式保留。
        const ordinary = (attributes & (1 | 2 | 4 | 32 | 256 | 4096 | 8192)) || 128;
        if (attributes === 0xffffffff || !bridge.setAttributes(windowsPath(source), ordinary)) {
          return { ok: false, code: bridge.lastError() };
        }
        return { ok: true, code: 0 };
      });
      if (!attrRes.ok) {
        throw Object.assign(Error('无法保全Windows文件属性（' + attrRes.code + '）'), { code: 'EACCES', win32Code: attrRes.code });
      }
    }
    // flags=0：不能为了“保存成功”而忽略ACL或元数据合并失败。
    // 占用类错误（32/33）重试：绿盾加密驱动会在替换瞬间持句柄（见 withRetry 注释）。
    const outcome = withRetry(() => bridge.replace(windowsPath(target), windowsPath(source), windowsPath(backup), 0, null, null)
      ? { ok: true, code: 0 }
      : { ok: false, code: bridge.lastError() });
    if (!outcome.ok) {
      const win32Code = outcome.code;
      const recoveryPath = io.existsSync(backup) ? backup : null;
      const preserveTemporary = win32Code === 1176 || win32Code === 1177;
      throw Object.assign(Error('Windows文件替换失败（' + win32Code + '），修改仍未保存'
        + (recoveryPath ? '；原文件恢复副本：' + recoveryPath : '')), {
        code: win32Code === 5 ? 'EACCES' : [32, 33].includes(win32Code) ? 'EBUSY' : 'REPLACE_FAILED',
        win32Code, recoveryPath, preserveTemporary, pendingPath: preserveTemporary ? source : null,
      });
    }
    try { withFsRetry(() => io.unlinkSync(backup)); }
    catch (e) {
      if (e.code !== 'ENOENT') return { recoveryPath: backup, cleanupError: String(e.message || e), committed: true };
    }
    return {};
  };
}
module.exports = { createReplacer, createFile, movePath, prepareTemporary, replaceFile: createReplacer(), withRetry, sleepSync, TRANSIENT };
