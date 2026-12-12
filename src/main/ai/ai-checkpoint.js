'use strict';

// 磁盘级 Checkpoint 快照与安全回滚：
// 每轮修改前仅首次落盘原文件字节，重启后仍可按轮查看并安全恢复；
// 回滚前校验当前磁盘哈希，防止静默覆盖用户在 AI 修改后的手动编辑。
const fs = require('fs');
const path = require('path');
const os = require('os');
const { createHash, randomUUID } = require('crypto');

let fileWriteModule = null;
try {
  fileWriteModule = require('../files/file-write');
} catch {
  fileWriteModule = null;
}

const MANIFEST_SCHEMA = 1;

function sha256(data) {
  return createHash('sha256').update(data).digest('hex');
}

function writeFileAtomic(targetPath, data) {
  const absTarget = path.resolve(targetPath);
  const bytes = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
  fs.mkdirSync(path.dirname(absTarget), { recursive: true });

  if (fileWriteModule && typeof fileWriteModule.atomicWrite === 'function') {
    fileWriteModule.atomicWrite(absTarget, bytes);
    return;
  }

  const tmpPath = path.join(
    path.dirname(absTarget),
    '.myide-ckpt-' + randomUUID() + '.tmp'
  );
  let fd = null;
  try {
    fd = fs.openSync(tmpPath, 'wx', 0o600);
    for (let offset = 0; offset < bytes.length;) {
      const written = fs.writeSync(fd, bytes, offset, bytes.length - offset, null);
      if (written <= 0) throw new Error('原子写入未取得进展');
      offset += written;
    }
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;
    fs.renameSync(tmpPath, absTarget);
  } catch (err) {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch {}
    }
    try { fs.unlinkSync(tmpPath); } catch {}
    throw err;
  }
}

function normalizeForHash(p) {
  const resolved = path.resolve(String(p || ''));
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function hashProjectRoot(projectRoot) {
  if (!projectRoot || typeof projectRoot !== 'string') {
    throw new Error('projectRoot 必须为非空路径字符串');
  }
  return sha256(normalizeForHash(projectRoot)).slice(0, 16);
}

function sanitizeSegment(raw, fieldName) {
  const str = String(raw || '').trim();
  if (!str) throw new Error(`${fieldName} 不能为空`);
  if (/^[A-Za-z0-9._-]+$/.test(str) && str !== '.' && str !== '..') {
    return str.length <= 96 ? str : str.slice(0, 64) + '-' + sha256(str).slice(0, 16);
  }
  const safePrefix = str.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^[._]+/, '').slice(0, 48) || 'id';
  return safePrefix + '-' + sha256(str).slice(0, 16);
}

// 沿着已有祖先目录解析 realpath，避免 Windows 8.3 短路径或符号链接造成根目录误判/逃逸。
function canonicalizePath(targetPath) {
  const resolved = path.resolve(targetPath);
  try {
    return fs.realpathSync(resolved);
  } catch (err) {
    if (err.code !== 'ENOENT') return resolved;
    const parent = path.dirname(resolved);
    if (parent === resolved) return resolved;
    return path.join(canonicalizePath(parent), path.basename(resolved));
  }
}

function toPosixRelPath(rel) {
  return rel.split(path.sep).join('/');
}

function assertInsideProject(projectRoot, targetPath) {
  const rootCanon = canonicalizePath(projectRoot);
  const targetCanon = canonicalizePath(targetPath);
  const rootCmp = process.platform === 'win32' ? rootCanon.toLowerCase() : rootCanon;
  const targetCmp = process.platform === 'win32' ? targetCanon.toLowerCase() : targetCanon;

  const relCmp = path.relative(rootCmp, targetCmp);
  if (!relCmp || relCmp === '' || relCmp.startsWith('..') || path.isAbsolute(relCmp)) {
    throw Object.assign(
      new Error(`目标路径超出项目根目录范围: ${targetPath}`),
      { code: 'PATH_OUTSIDE_PROJECT' }
    );
  }
  const relDisplay = toPosixRelPath(path.relative(rootCanon, targetCanon));
  return { absPath: targetCanon, relPath: relDisplay, rootAbs: rootCanon };
}

function normalizeRelInput(relPath) {
  return String(relPath || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\/+/, '');
}

function readJsonSafe(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function hashFileOnDisk(absPath) {
  try {
    const stat = fs.statSync(absPath);
    if (!stat.isFile()) return { exists: true, isFile: false, hash: null };
    const buf = fs.readFileSync(absPath);
    return { exists: true, isFile: true, hash: sha256(buf), bytes: buf };
  } catch (err) {
    if (err.code === 'ENOENT') return { exists: false, isFile: false, hash: null };
    throw err;
  }
}

function createCheckpointStore({ baseDir } = {}) {
  const rootBaseDir = path.resolve(
    baseDir || path.join(os.homedir(), '.myide', 'ai-checkpoints')
  );

  function getTurnPaths(projectRoot, sessionId, turnId) {
    const projectHash = hashProjectRoot(projectRoot);
    const safeSessionId = sanitizeSegment(sessionId, 'sessionId');
    const safeTurnId = sanitizeSegment(turnId, 'turnId');
    const sessionDir = path.join(rootBaseDir, projectHash, safeSessionId);
    const turnDir = path.join(sessionDir, safeTurnId);
    return {
      projectHash,
      safeSessionId,
      safeTurnId,
      sessionDir,
      turnDir,
      blobsDir: path.join(turnDir, 'blobs'),
      manifestPath: path.join(turnDir, 'manifest.json'),
    };
  }

  function serializeManifest(turnCtx) {
    return {
      schema: MANIFEST_SCHEMA,
      turnId: turnCtx.turnId,
      sessionId: turnCtx.sessionId,
      projectRoot: turnCtx.projectRoot,
      userMsgId: turnCtx.userMsgId,
      label: turnCtx.label,
      createdAt: turnCtx.createdAt,
      updatedAt: turnCtx.updatedAt,
      files: Array.from(turnCtx.files.values()).map((entry) => ({
        relPath: entry.relPath,
        absPath: entry.absPath,
        existedBefore: entry.existedBefore,
        beforeHash: entry.beforeHash,
        afterHash: entry.afterHash,
        blobFile: entry.blobFile,
        additions: entry.additions,
        deletions: entry.deletions,
      })),
    };
  }

  function persistManifest(turnCtx) {
    const manifest = serializeManifest(turnCtx);
    writeFileAtomic(turnCtx.manifestPath, JSON.stringify(manifest, null, 2));
    return manifest;
  }

  function beginTurn({ projectRoot, sessionId, turnId, userMsgId = null, label = '' }) {
    const resolvedRoot = path.resolve(projectRoot);
    const paths = getTurnPaths(resolvedRoot, sessionId, turnId);
    const now = Date.now();
    const existing = readJsonSafe(paths.manifestPath);
    const filesMap = new Map();

    if (existing && Array.isArray(existing.files)) {
      for (const item of existing.files) {
        if (item && typeof item.relPath === 'string') {
          filesMap.set(normalizeRelInput(item.relPath), { ...item });
        }
      }
    }

    return {
      projectRoot: resolvedRoot,
      projectHash: paths.projectHash,
      sessionId: String(sessionId),
      turnId: String(turnId),
      userMsgId: existing && existing.userMsgId !== undefined ? existing.userMsgId : userMsgId,
      label: existing && existing.label ? existing.label : String(label || ''),
      turnDir: paths.turnDir,
      blobsDir: paths.blobsDir,
      manifestPath: paths.manifestPath,
      createdAt: existing && Number.isFinite(existing.createdAt) ? existing.createdAt : now,
      updatedAt: existing && Number.isFinite(existing.updatedAt) ? existing.updatedAt : now,
      files: filesMap,
    };
  }

  function snapshotBeforeWrite(turnCtx, absPath) {
    if (!turnCtx || !turnCtx.projectRoot || !(turnCtx.files instanceof Map)) {
      throw new Error('无效的 turnCtx，请先调用 beginTurn');
    }
    const { absPath: safeAbs, relPath } = assertInsideProject(turnCtx.projectRoot, absPath);

    // 同一轮对同一文件多次修改，仅首次保留最原始的修改前内容。
    if (turnCtx.files.has(relPath)) {
      return { ...turnCtx.files.get(relPath), reused: true };
    }

    const disk = hashFileOnDisk(safeAbs);
    let entry;
    if (disk.exists) {
      if (!disk.isFile) {
        throw new Error(`目标不是普通文件，无法创建快照: ${relPath}`);
      }
      const blobFile = sha256(relPath).slice(0, 24) + '.orig';
      const blobPath = path.join(turnCtx.blobsDir, blobFile);
      writeFileAtomic(blobPath, disk.bytes);
      entry = {
        relPath,
        absPath: safeAbs,
        existedBefore: true,
        beforeHash: disk.hash,
        afterHash: null,
        blobFile,
        additions: 0,
        deletions: 0,
      };
    } else {
      entry = {
        relPath,
        absPath: safeAbs,
        existedBefore: false,
        beforeHash: null,
        afterHash: null,
        blobFile: null,
        additions: 0,
        deletions: 0,
      };
    }

    turnCtx.files.set(relPath, entry);
    return { ...entry, reused: false };
  }

  function recordAfterWrite(turnCtx, absPath, { additions = 0, deletions = 0 } = {}) {
    if (!turnCtx || !turnCtx.projectRoot || !(turnCtx.files instanceof Map)) {
      throw new Error('无效的 turnCtx，请先调用 beginTurn');
    }
    const { absPath: safeAbs, relPath } = assertInsideProject(turnCtx.projectRoot, absPath);
    let entry = turnCtx.files.get(relPath);
    if (!entry) {
      entry = {
        relPath,
        absPath: safeAbs,
        existedBefore: false,
        beforeHash: null,
        afterHash: null,
        blobFile: null,
        additions: 0,
        deletions: 0,
      };
      turnCtx.files.set(relPath, entry);
    }

    const disk = hashFileOnDisk(safeAbs);
    entry.absPath = safeAbs;
    entry.afterHash = disk.exists && disk.isFile ? disk.hash : null;
    entry.additions += Number.isFinite(Number(additions)) ? Number(additions) : 0;
    entry.deletions += Number.isFinite(Number(deletions)) ? Number(deletions) : 0;
    turnCtx.updatedAt = Date.now();

    return persistManifest(turnCtx);
  }

  function getCheckpoint({ projectRoot, sessionId, turnId }) {
    const paths = getTurnPaths(projectRoot, sessionId, turnId);
    return readJsonSafe(paths.manifestPath);
  }

  function listCheckpoints({ projectRoot, sessionId } = {}) {
    const projectHash = hashProjectRoot(projectRoot);
    const projectDir = path.join(rootBaseDir, projectHash);
    if (!fs.existsSync(projectDir)) return [];

    const sessionDirs = [];
    if (sessionId) {
      const safeSid = sanitizeSegment(sessionId, 'sessionId');
      const dir = path.join(projectDir, safeSid);
      if (fs.existsSync(dir)) sessionDirs.push(dir);
    } else {
      for (const entry of fs.readdirSync(projectDir, { withFileTypes: true })) {
        if (entry.isDirectory()) sessionDirs.push(path.join(projectDir, entry.name));
      }
    }

    const results = [];
    for (const sDir of sessionDirs) {
      let turnEntries;
      try {
        turnEntries = fs.readdirSync(sDir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const tEntry of turnEntries) {
        if (!tEntry.isDirectory()) continue;
        const manifest = readJsonSafe(path.join(sDir, tEntry.name, 'manifest.json'));
        if (manifest && manifest.turnId && Array.isArray(manifest.files)) {
          results.push(manifest);
        }
      }
    }

    results.sort((a, b) => {
      const diff = (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0);
      if (diff !== 0) return diff;
      const upd = (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0);
      if (upd !== 0) return upd;
      return String(b.turnId).localeCompare(String(a.turnId));
    });
    return results;
  }

  function inspectFileForRollback(projectRoot, turnDir, entry, force) {
    const relNormalized = normalizeRelInput(entry.relPath);
    if (!relNormalized) {
      return { ok: false, reason: '快照文件相对路径无效', relPath: entry.relPath };
    }
    const resolvedTarget = path.resolve(projectRoot, relNormalized);
    let checked;
    try {
      checked = assertInsideProject(projectRoot, resolvedTarget);
    } catch (err) {
      return {
        ok: false,
        reason: err.message || '目标路径超出项目根目录，拒绝回滚',
        relPath: relNormalized,
      };
    }

    let blobPath = null;
    if (entry.existedBefore) {
      if (!entry.blobFile || /[\\/]/.test(entry.blobFile)) {
        return { ok: false, reason: '原始快照索引损坏', relPath: relNormalized };
      }
      blobPath = path.join(turnDir, 'blobs', entry.blobFile);
      if (!fs.existsSync(blobPath)) {
        return { ok: false, reason: '原始快照文件缺失，无法恢复', relPath: relNormalized };
      }
    }

    const disk = hashFileOnDisk(checked.absPath);
    const currentHash = disk.exists && disk.isFile ? disk.hash : null;
    if (!force && currentHash !== entry.afterHash) {
      return {
        ok: false,
        conflict: true,
        reason: '文件在 AI 修改后已被手动改动，确认覆盖请开启强制回滚',
        relPath: relNormalized,
        expectedHash: entry.afterHash,
        actualHash: currentHash,
      };
    }

    return {
      ok: true,
      relPath: relNormalized,
      absPath: checked.absPath,
      blobPath,
      existedBefore: Boolean(entry.existedBefore),
    };
  }

  function applySingleRollback(plan) {
    if (plan.existedBefore) {
      const originalBytes = fs.readFileSync(plan.blobPath);
      writeFileAtomic(plan.absPath, originalBytes);
      return { ok: true, action: 'restored', relPath: plan.relPath, absPath: plan.absPath };
    }
    try {
      fs.unlinkSync(plan.absPath);
      return { ok: true, action: 'deleted', relPath: plan.relPath, absPath: plan.absPath };
    } catch (err) {
      if (err.code === 'ENOENT') {
        return { ok: true, action: 'already_absent', relPath: plan.relPath, absPath: plan.absPath };
      }
      return {
        ok: false,
        reason: `删除新建文件失败: ${err.message}`,
        relPath: plan.relPath,
        absPath: plan.absPath,
      };
    }
  }

  function rollbackFile({ projectRoot, sessionId, turnId, relPath, force = false }) {
    const resolvedRoot = path.resolve(projectRoot);
    const paths = getTurnPaths(resolvedRoot, sessionId, turnId);
    const manifest = readJsonSafe(paths.manifestPath);
    if (!manifest || !Array.isArray(manifest.files)) {
      return { ok: false, reason: '未找到指定轮次的快照记录', relPath: normalizeRelInput(relPath) };
    }

    const wantedRel = normalizeRelInput(relPath);
    // 先拦截显式路径逃逸请求（例如 ../outside.txt）
    try {
      assertInsideProject(resolvedRoot, path.resolve(resolvedRoot, wantedRel));
    } catch (err) {
      return { ok: false, reason: err.message, relPath: wantedRel };
    }

    const entry = manifest.files.find((f) => {
      const candidate = normalizeRelInput(f.relPath);
      return process.platform === 'win32'
        ? candidate.toLowerCase() === wantedRel.toLowerCase()
        : candidate === wantedRel;
    });
    if (!entry) {
      return { ok: false, reason: '快照中未记录该文件', relPath: wantedRel };
    }

    const plan = inspectFileForRollback(resolvedRoot, paths.turnDir, entry, force);
    if (!plan.ok) return plan;
    return applySingleRollback(plan);
  }

  function rollbackTurn({ projectRoot, sessionId, turnId, force = false }) {
    const resolvedRoot = path.resolve(projectRoot);
    const paths = getTurnPaths(resolvedRoot, sessionId, turnId);
    const manifest = readJsonSafe(paths.manifestPath);
    if (!manifest || !Array.isArray(manifest.files)) {
      return { ok: false, reason: '未找到指定轮次的快照记录', turnId, sessionId };
    }

    // 两阶段检查：若任一文件存在冲突或不可恢复错误，先中止，避免半截回滚。
    const plans = [];
    const conflicts = [];
    const errors = [];
    for (const entry of manifest.files) {
      const plan = inspectFileForRollback(resolvedRoot, paths.turnDir, entry, force);
      if (plan.ok) {
        plans.push(plan);
      } else if (plan.conflict) {
        conflicts.push(plan);
      } else {
        errors.push(plan);
      }
    }

    if (!force && conflicts.length > 0) {
      return {
        ok: false,
        conflict: true,
        conflicts,
        reason: '部分文件在 AI 修改后已被手动改动，确认覆盖请开启强制回滚',
        turnId,
        sessionId,
      };
    }

    if (errors.length > 0) {
      return {
        ok: false,
        errors,
        reason: errors.map((e) => `${e.relPath}: ${e.reason}`).join('；'),
        turnId,
        sessionId,
      };
    }

    const results = plans.map((plan) => applySingleRollback(plan));
    const restoredCount = results.filter((r) => r.ok && r.action === 'restored').length;
    const deletedCount = results.filter((r) => r.ok && (r.action === 'deleted' || r.action === 'already_absent')).length;
    return {
      ok: results.every((r) => r.ok),
      turnId,
      sessionId,
      restoredCount,
      deletedCount,
      results,
    };
  }

  return {
    baseDir: rootBaseDir,
    beginTurn,
    snapshotBeforeWrite,
    recordAfterWrite,
    getCheckpoint,
    listCheckpoints,
    rollbackFile,
    rollbackTurn,
  };
}

module.exports = {
  createCheckpointStore,
  writeFileAtomic,
  sha256,
  hashProjectRoot,
};
