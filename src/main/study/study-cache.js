// src/main/study/study-cache.js —— 学习工作台元数据存储路径解析与旧版缓存无感迁移
const STUDY_CACHE_DIR = 'study-cache';

function hasAnyEntry(fs, dirPath) {
  try {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const ent of entries) {
      if (/\.myide-write-.*\.tmp$/i.test(ent.name)) continue;
      const full = dirPath + '/' + ent.name;
      if (ent.isDirectory()) {
        if (hasAnyEntry(fs, full)) return true;
      } else {
        return true;
      }
    }
  } catch {}
  return false;
}

function createService({ fs, path, crypto, getUserDataDir } = {}) {
  const migratedScopeDirs = new Set();

  function computeScopeId(projectRoot) {
    const raw = typeof projectRoot === 'string' ? projectRoot.trim() : '';
    if (!raw) return 'global';
    const resolved = path.resolve(raw).replace(/[\\/]+$/, '');
    const norm = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
    return crypto.createHash('sha256').update(norm).digest('hex').slice(0, 16);
  }

  function isExistingDir(dirPath) {
    if (!dirPath) return false;
    try {
      return fs.existsSync(dirPath) && fs.statSync(dirPath).isDirectory();
    } catch {
      return false;
    }
  }

  function getStudyCacheInfo(projectRoot) {
    const legacyBase = path.join(getUserDataDir(), STUDY_CACHE_DIR);
    const raw = typeof projectRoot === 'string' ? projectRoot.trim() : '';
    if (!raw) {
      const scopeDir = path.join(legacyBase, 'global');
      return {
        cacheBase: legacyBase,
        scopeId: 'global',
        scopeDir,
        legacyScopeDir: scopeDir,
        projectRoot: '',
        isProjectScoped: false,
      };
    }
    const resolved = path.resolve(raw).replace(/[\\/]+$/, '');
    const scopeId = computeScopeId(resolved);
    const legacyScopeDir = path.join(legacyBase, scopeId);
    if (isExistingDir(resolved)) {
      const cacheBase = path.join(resolved, '.myide');
      const scopeDir = path.join(cacheBase, 'study');
      return {
        cacheBase,
        scopeId,
        scopeDir,
        legacyScopeDir,
        projectRoot: resolved,
        isProjectScoped: true,
      };
    }
    return {
      cacheBase: legacyBase,
      scopeId,
      scopeDir: legacyScopeDir,
      legacyScopeDir,
      projectRoot: raw,
      isProjectScoped: false,
    };
  }

  function resolveStudyCacheFile(projectRoot, relPath) {
    const info = getStudyCacheInfo(projectRoot);
    const cleanRel = String(relPath || '').replace(/\\/g, '/').replace(/^\/+/, '').trim();
    if (!cleanRel || cleanRel.includes('\0') || path.isAbsolute(cleanRel)) {
      throw Error('无效的缓存相对路径');
    }
    const segs = cleanRel.split('/');
    if (segs.some((s) => !s || s === '.' || s === '..')) {
      throw Error('缓存路径不允许越界');
    }
    const absPath = path.resolve(info.scopeDir, ...segs);
    const basePrefix = info.scopeDir.endsWith(path.sep) ? info.scopeDir : info.scopeDir + path.sep;
    const cmpAbs = process.platform === 'win32' ? absPath.toLowerCase() : absPath;
    const cmpBase = process.platform === 'win32' ? basePrefix.toLowerCase() : basePrefix;
    if (!cmpAbs.startsWith(cmpBase)) {
      throw Error('缓存路径超出作用域目录');
    }
    return { ...info, relPath: cleanRel, absPath };
  }

  function copyMissingRecursive(srcDir, dstDir) {
    let copied = 0;
    let entries = [];
    try {
      entries = fs.readdirSync(srcDir, { withFileTypes: true });
    } catch {
      return 0;
    }
    for (const ent of entries) {
      if (!ent?.name || /\.myide-write-.*\.tmp$/i.test(ent.name)) continue;
      const srcPath = path.join(srcDir, ent.name);
      const dstPath = path.join(dstDir, ent.name);
      if (ent.isDirectory()) {
        copied += copyMissingRecursive(srcPath, dstPath);
      } else if (ent.isFile()) {
        if (!fs.existsSync(dstPath)) {
          fs.mkdirSync(dstDir, { recursive: true });
          fs.copyFileSync(srcPath, dstPath);
          copied++;
        }
      }
    }
    return copied;
  }

  function migrateLegacyStudyCache(projectRoot, { forceCheck = false } = {}) {
    const info = getStudyCacheInfo(projectRoot);
    if (!info.isProjectScoped || !info.legacyScopeDir || info.legacyScopeDir === info.scopeDir) {
      return { migrated: false, copied: 0, info };
    }
    if (!isExistingDir(info.legacyScopeDir)) {
      return { migrated: false, copied: 0, info };
    }
    const key = process.platform === 'win32' ? info.scopeDir.toLowerCase() : info.scopeDir;
    if (!forceCheck && migratedScopeDirs.has(key) && fs.existsSync(info.scopeDir)) {
      return { migrated: false, copied: 0, info };
    }
    if (!hasAnyEntry(fs, info.legacyScopeDir)) {
      migratedScopeDirs.add(key);
      return { migrated: false, copied: 0, info };
    }
    const copied = copyMissingRecursive(info.legacyScopeDir, info.scopeDir);
    migratedScopeDirs.add(key);
    return { migrated: copied > 0, copied, info };
  }

  return {
    STUDY_CACHE_DIR,
    computeScopeId,
    getStudyCacheInfo,
    resolveStudyCacheFile,
    migrateLegacyStudyCache,
  };
}

module.exports = { createService, STUDY_CACHE_DIR };
