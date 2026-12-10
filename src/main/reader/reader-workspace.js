// 扫描只读目录项，不批量解包书籍；阅读记录用相对路径，整个工作区迁移后仍可续读。
const fs = require('fs');
const p = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { pathToFileURL } = require('url');
const yauzl = require('yauzl');
const { DOMParser } = require('@xmldom/xmldom');
const FileWrite = require('../files/file-write');

const CORE_EXT_RE = /\.(txt|epub|cbz|zip)$/i;
const ALL_EXT_RE = /\.(txt|epub|cbz|zip|pdf|md|markdown)$/i;
const COVER_IMG_RE = /\.(png|jpe?g|webp|gif|bmp)$/i;
const COVER_TONE_SET = new Set(['teal', 'indigo', 'sage', 'terra', 'plum', 'amber']);
const CODE_LIKE_TXT_RE = /\.(?:vue|ts|tsx|js|jsx|mjs|cjs|py|java|go|rs|cpp|c|h|cs|php|rb|css|scss|less|html|htm|json|yaml|yml|toml|xml|sql|sh|bat|ps1|log|lock|map|d\.ts)\.txt$/i;
const TEMP_TXT_NAME_RE = /^(?:temp|tmp|test|debug|log|stdout|stderr|requirements|package-lock|yarn\.lock|license|copying|readme|changelog|todo|scratch|untitled|新建文本文档)\.txt$/i;
const DEFAULT_SKIP = new Set(['node_modules', '.git', '.myide', '.ui-check-trash', 'dist', 'build', '.obsidian', '__pycache__', '.venv', 'venv']);
const MAX_COVER_BYTES = 6 * 1024 * 1024;
const COVER_EXTS = ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp'];

function supported(file, opts = null) {
  if (typeof file !== 'string') return false;
  if (!opts) return CORE_EXT_RE.test(file);
  if (CORE_EXT_RE.test(file)) return true;
  if (opts.includePdf && /\.pdf$/i.test(file)) return true;
  if (opts.includeMd && /\.(md|markdown)$/i.test(file)) return true;
  return false;
}

function inferKind(file) {
  if (/\.(cbz|zip)$/i.test(file)) return 'comic';
  if (/\.epub$/i.test(file)) return 'epub';
  if (/\.pdf$/i.test(file)) return 'pdf';
  if (/\.(md|markdown)$/i.test(file)) return 'markdown';
  return 'text';
}

function relative(root, file) {
  const rel = path.relative(root, path.resolve(file));
  if (!rel || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) {
    throw Error('书籍必须位于当前工作区');
  }
  return rel.split(path.sep).join('/');
}

function validateRelative(file) {
  if (typeof file !== 'string' || !file || file.length > 4096 || file.includes('\\') ||
    file.split('/').some(s => !s || s === '.' || s === '..' || s.includes(':')) ||
    path.isAbsolute(file) || !ALL_EXT_RE.test(file)) {
    throw Error('无效的工作区书籍路径');
  }
  return file;
}

async function location(root, create = false) {
  if (typeof root !== 'string' || !path.isAbsolute(root)) throw Error('请先打开工作区');
  root = await p.realpath(root);
  if (!(await p.stat(root)).isDirectory()) throw Error('工作区目录不可用');
  let dir = root;
  for (const name of ['.myide', 'reader']) {
    dir = path.join(dir, name);
    if (create) await p.mkdir(dir).catch(e => { if (e.code !== 'EEXIST') throw e; });
    try {
      const st = await p.lstat(dir);
      if (st.isSymbolicLink() || !st.isDirectory()) throw Error('阅读数据目录不能是链接或普通文件');
    } catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
  const file = path.join(dir, 'library.json');
  try {
    if ((await p.lstat(file)).isSymbolicLink()) throw Error('阅读记录不能是符号链接');
  } catch (e) { if (e.code !== 'ENOENT') throw e; }
  return { root, dir, file };
}

function read(loc) {
  const snapshot = FileWrite.readSnapshot(loc.file, fs, 16 * 1024 * 1024);
  if (snapshot.tooLarge) throw Error('阅读记录超过16MB，未覆盖原记录');
  if (snapshot.absent) return { data: { schema: 1, books: [], preferences: {} }, version: snapshot.version };
  let data;
  try { data = JSON.parse(snapshot.bytes.toString('utf8')); }
  catch { throw Error('阅读记录无法解析，未覆盖原记录'); }
  if (data.schema !== 1 || !Array.isArray(data.books)) throw Error('阅读记录格式不兼容，未覆盖原记录');
  for (const book of data.books) {
    if (!book || typeof book.id !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(book.id)) {
      throw Error('阅读记录的书籍标识无效，未覆盖原记录');
    }
    validateRelative(book.path);
  }
  return { data, version: snapshot.version };
}

function findCachedCoverUrl(readerDir, bookId) {
  const coversDir = path.join(readerDir, 'covers');
  for (const ext of ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp']) {
    const candidate = path.join(coversDir, bookId + ext);
    try {
      if (fs.statSync(candidate).isFile()) return pathToFileURL(candidate).href;
    } catch {}
  }
  return null;
}

function readBookNoteCount(readerDir, bookId) {
  const notesFile = path.join(readerDir, 'books', bookId, 'notes.json');
  try {
    const st = fs.statSync(notesFile);
    if (!st.isFile() || st.size > 4 * 1024 * 1024) return 0;
    const parsed = JSON.parse(fs.readFileSync(notesFile, 'utf8'));
    return Array.isArray(parsed?.notes) ? parsed.notes.length : 0;
  } catch {
    return 0;
  }
}

function sanitizeShelves(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  const seen = new Set();
  for (const item of list) {
    const name = String(item || '').trim().slice(0, 40);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    out.push(name);
    if (out.length >= 20) break;
  }
  return out;
}

function sanitizeTags(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  const seen = new Set();
  for (const item of list) {
    const tag = String(item || '').trim().slice(0, 24);
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    out.push(tag);
    if (out.length >= 12) break;
  }
  return out;
}

function sanitizeAuthor(value) {
  return typeof value === 'string' ? value.trim().slice(0, 120) : '';
}

function sanitizeTitle(value) {
  return typeof value === 'string' ? value.trim().slice(0, 300) : '';
}

function sanitizeCoverTone(value) {
  const clean = typeof value === 'string' ? value.trim() : '';
  return COVER_TONE_SET.has(clean) ? clean : '';
}

function output(loc, data, version, extra = {}) {
  return {
    root: loc.root,
    directory: loc.dir,
    version,
    preferences: data.preferences || {},
    books: data.books.map(b => {
      const item = {
        ...b,
        relativePath: b.path,
        path: path.join(loc.root, b.path),
        dataDirectory: path.join(loc.dir, 'books', b.id),
        coverUrl: findCachedCoverUrl(loc.dir, b.id),
        noteCount: readBookNoteCount(loc.dir, b.id),
      };
      if (b.title !== undefined) {
        const cleanTitle = sanitizeTitle(b.title);
        if (cleanTitle) item.title = cleanTitle;
      }
      if (b.author !== undefined) item.author = sanitizeAuthor(b.author);
      if (b.tags !== undefined) item.tags = sanitizeTags(b.tags);
      if (b.customCoverTone !== undefined) {
        const tone = sanitizeCoverTone(b.customCoverTone);
        if (tone) item.customCoverTone = tone;
        else delete item.customCoverTone;
      }
      return item;
    }),
    ...extra,
  };
}

function normalized(books, root, requestedRoot = root) {
  if (!Array.isArray(books) || books.length > 2000) throw Error('工作区最多保存2000本书籍');
  const ids = new Set(), paths = new Set();
  return books.map(b => {
    if (!b || typeof b.id !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(b.id)) throw Error('无效的书籍标识');
    let rel;
    try { rel = relative(root, b.path); }
    catch { rel = relative(path.resolve(requestedRoot), b.path); }
    rel = validateRelative(rel);
    const k = process.platform === 'win32' ? rel.toLowerCase() : rel;
    if (ids.has(b.id) || paths.has(k)) throw Error('书籍标识或路径重复');
    ids.add(b.id);
    paths.add(k);
    const copy = { ...b, path: rel };
    if (copy.shelves !== undefined) copy.shelves = sanitizeShelves(copy.shelves);
    if (copy.pinned !== undefined) copy.pinned = Boolean(copy.pinned);
    if (copy.completed !== undefined) copy.completed = Boolean(copy.completed);
    if (copy.title !== undefined) {
      const cleanTitle = sanitizeTitle(copy.title);
      if (cleanTitle) copy.title = cleanTitle;
      else delete copy.title;
    }
    if (copy.author !== undefined) {
      const cleanAuthor = sanitizeAuthor(copy.author);
      if (cleanAuthor) copy.author = cleanAuthor;
      else delete copy.author;
    }
    if (copy.tags !== undefined) {
      const cleanTags = sanitizeTags(copy.tags);
      if (cleanTags.length) copy.tags = cleanTags;
      else delete copy.tags;
    }
    if (copy.customCoverTone !== undefined) {
      const cleanTone = sanitizeCoverTone(copy.customCoverTone);
      if (cleanTone) copy.customCoverTone = cleanTone;
      else delete copy.customCoverTone;
    }
    delete copy.relativePath;
    delete copy.dataDirectory;
    delete copy.present;
    delete copy.coverUrl;
    delete copy.noteCount;
    return copy;
  });
}

function normalizeScanOpts(rawOpts) {
  if (!rawOpts || typeof rawOpts !== 'object') {
    return { includePdf: false, includeMd: false, filterNoiseTxt: false, minTxtBytes: 0, ignoreDirs: new Set() };
  }
  const ignoreDirs = new Set(
    (Array.isArray(rawOpts.ignoreDirs) ? rawOpts.ignoreDirs : String(rawOpts.ignoreDirs || '').split(/[,，;\n]+/))
      .map(s => String(s || '').trim().toLowerCase())
      .filter(Boolean)
  );
  return {
    includePdf: rawOpts.includePdf === true,
    includeMd: rawOpts.includeMd === true,
    filterNoiseTxt: rawOpts.filterNoiseTxt === true,
    minTxtBytes: Number.isFinite(Number(rawOpts.minTxtBytes)) && Number(rawOpts.minTxtBytes) > 0 ? Number(rawOpts.minTxtBytes) : 0,
    ignoreDirs,
  };
}

async function scan(root, legacy = [], scanOpts = null) {
  const loc = await location(root);
  const { data, version } = read(loc);
  const effectiveOpts = scanOpts ? normalizeScanOpts(scanOpts) : null;
  const old = new Map(data.books.map(b => [process.platform === 'win32' ? b.path.toLowerCase() : b.path, b]));
  const found = new Map();
  const sizes = new Map();
  const warnings = [];
  let visited = 0, truncated = false, filteredCount = 0;

  const stack = [loc.root];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try { entries = await p.readdir(dir, { withFileTypes: true }); }
    catch (e) { warnings.push(path.relative(loc.root, dir) + ': ' + e.message); continue; }
    for (const entry of entries) {
      if (++visited > 100000) { truncated = true; stack.length = 0; break; }
      if (entry.isSymbolicLink()) continue;
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        const lowerDir = entry.name.toLowerCase();
        if (!DEFAULT_SKIP.has(entry.name) && !entry.name.startsWith('.') && !(effectiveOpts?.ignoreDirs.has(lowerDir))) {
          stack.push(file);
        }
      } else if (entry.isFile() && supported(file, effectiveOpts)) {
        const rel = relative(loc.root, file);
        const k = process.platform === 'win32' ? rel.toLowerCase() : rel;
        const existing = old.get(k);
        const isTxt = /\.txt$/i.test(entry.name);
        let fileSize = 0;
        if (effectiveOpts && isTxt && !existing?.manual && !(existing?.updated > 0)) {
          if (effectiveOpts.filterNoiseTxt && (CODE_LIKE_TXT_RE.test(entry.name) || TEMP_TXT_NAME_RE.test(entry.name))) {
            filteredCount++;
            continue;
          }
          if (effectiveOpts.minTxtBytes > 0) {
            try { fileSize = (await p.stat(file)).size; } catch {}
            if (fileSize < effectiveOpts.minTxtBytes) {
              filteredCount++;
              continue;
            }
          }
        }
        if (!fileSize) {
          try { fileSize = (await p.stat(file)).size; } catch {}
        }
        if (/\.zip$/i.test(entry.name)) {
          if (fileSize > 512 * 1024 * 1024 || !(await hasComicImagesInZip(file))) {
            continue;
          }
        }
        found.set(k, rel);
        sizes.set(k, fileSize);
        if (found.size >= 2000) { truncated = true; stack.length = 0; break; }
      }
    }
  }

  for (const b of Array.isArray(legacy) ? legacy : []) {
    try {
      const rel = validateRelative(relative(loc.root, await p.realpath(b.path)));
      const k = process.platform === 'win32' ? rel.toLowerCase() : rel;
      if (found.has(k) && !old.has(k)) old.set(k, { ...b, path: rel });
    } catch {}
  }

  const books = [];
  for (const [k, rel] of found) {
    const b = old.get(k);
    books.push({
      ...b,
      id: b?.id || crypto.randomUUID(),
      path: rel,
      title: b?.title || path.basename(rel, path.extname(rel)),
      kind: b?.kind || inferKind(rel),
      fileSize: sizes.get(k) || b?.fileSize || 0,
      inShelf: b?.inShelf !== false,
      pinned: Boolean(b?.pinned),
      completed: Boolean(b?.completed),
      shelves: sanitizeShelves(b?.shelves),
      addedAt: b?.addedAt || Date.now(),
      bookmarks: b?.bookmarks || [],
      present: true,
    });
    old.delete(k);
  }
  for (const b of old.values()) {
    // 若旧条目仅因新过滤规则被排除（文件本身还在）且无阅读记录，不标缺失污染清单；有阅读/书签记录的保留
    books.push({ ...b, present: false });
  }
  if (books.length > 2000) throw Error('发现书籍与保留记录超过2000本，请分工作区管理');
  return output(loc, { ...data, books }, version, { warnings, truncated, visited, filteredCount });
}

async function save(root, books, preferences, expectedVersion) {
  const loc = await location(root, true);
  const clean = normalized(books, loc.root, root);
  const data = { schema: 1, books: clean, preferences: preferences || {} };
  const bytes = Buffer.from(JSON.stringify(data, null, 2) + '\n');
  if (bytes.length > 16 * 1024 * 1024) throw Error('阅读记录超过16MB');
  const observed = FileWrite.readSnapshot(loc.file, fs, 16 * 1024 * 1024);
  let baseline = expectedVersion;
  if (expectedVersion?.hash && observed.version?.hash === expectedVersion.hash &&
    String(observed.version.target).toLowerCase() === String(expectedVersion.target).toLowerCase()) {
    baseline = observed.version;
  }
  if (FileWrite.sameVersion(baseline, observed.version) && observed.bytes?.equals(bytes)) {
    return { version: observed.version, directory: loc.dir };
  }
  const result = FileWrite.atomicWrite(loc.file, bytes, { expectedVersion: baseline, requireVersion: true });
  return { version: result.version, directory: loc.dir };
}

// 资料只能写入清单中已有书籍的固定目录，不接受来自书内或AI的任意路径。
async function bookLocation(root, id, create = false) {
  if (typeof id !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(id)) throw Error('无效的书籍标识');
  const loc = await location(root, create);
  const book = read(loc).data.books.find(b => b.id === id);
  if (!book) throw Error('书籍不属于此工作区');
  let dir = loc.dir;
  for (const name of ['books', id]) {
    dir = path.join(dir, name);
    if (create) await p.mkdir(dir).catch(e => { if (e.code !== 'EEXIST') throw e; });
    try {
      const stat = await p.lstat(dir);
      if (stat.isSymbolicLink() || !stat.isDirectory()) throw Error('笔记资料目录不能是链接或普通文件');
    } catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
  return { root: loc.root, dir, book };
}

// ---------- EPUB / CBZ / ZIP 真实封面按需提取与本地缓存 ----------
async function hasComicImagesInZip(filePath) {
  let zip;
  try {
    const st = await p.stat(filePath);
    if (!st.isFile() || st.size <= 0 || st.size > 512 * 1024 * 1024) return false;
    zip = await new Promise((resolve, reject) => {
      yauzl.open(filePath, { lazyEntries: true, autoClose: false, validateEntrySizes: true }, (err, z) => (err ? reject(err) : resolve(z)));
    });
    return await new Promise((resolve) => {
      let count = 0;
      let total = 0;
      let hasImg = false;
      let settled = false;
      const finish = (val) => {
        if (settled) return;
        settled = true;
        try { zip.close(); } catch {}
        resolve(val);
      };
      zip.on('error', () => finish(false));
      zip.on('end', () => finish(hasImg));
      zip.on('entry', (entry) => {
        const name = entry.fileName;
        if (!name || name.includes('\\') || name.startsWith('/') || /[\x00-\x1f:]/.test(name) || name.split('/').includes('..')) {
          return finish(false);
        }
        if (++count > 10000 || (total += entry.uncompressedSize) > 1024 * 1024 * 1024) return finish(false);
        if (entry.generalPurposeBitFlag & 1) return finish(false);
        if (COVER_IMG_RE.test(name) && !name.startsWith('__MACOSX/')) hasImg = true;
        zip.readEntry();
      });
      zip.readEntry();
    });
  } catch {
    try { zip?.close(); } catch {}
    return false;
  }
}

function openZipEntries(filePath) {
  return new Promise((resolve, reject) => {
    yauzl.open(filePath, { lazyEntries: true, autoClose: false, validateEntrySizes: true }, (err, zip) => {
      if (err) return reject(err);
      const map = new Map();
      let count = 0;
      zip.on('error', e => { try { zip.close(); } catch {} reject(e); });
      zip.on('end', () => resolve({ zip, entries: map }));
      zip.on('entry', entry => {
        if (++count > 10000) { try { zip.close(); } catch {} return reject(Error('书籍条目过多')); }
        if (!(entry.generalPurposeBitFlag & 1) && !entry.fileName.includes('..')) {
          map.set(entry.fileName, entry);
        }
        zip.readEntry();
      });
      zip.readEntry();
    });
  });
}

function readZipEntry(zip, entry, maxBytes = MAX_COVER_BYTES) {
  if (!entry || entry.uncompressedSize > maxBytes) return Promise.resolve(null);
  return new Promise((resolve, reject) => {
    zip.openReadStream(entry, (err, stream) => {
      if (err) return reject(err);
      const chunks = [];
      let size = 0;
      stream.on('data', chunk => {
        size += chunk.length;
        if (size > maxBytes) stream.destroy(Error('封面体积超限'));
        else chunks.push(chunk);
      });
      stream.on('error', reject);
      stream.on('end', () => resolve(Buffer.concat(chunks)));
    });
  });
}

function xmlNodes(doc, localName) {
  return Array.from(doc.getElementsByTagName('*')).filter(n => n.localName === localName);
}

function safeParseXml(bytes) {
  const txt = bytes.toString('utf8');
  if (/<!ENTITY|<!DOCTYPE[\s\S]*?\[/i.test(txt)) return null;
  let broken = false;
  const doc = new DOMParser({ errorHandler: { warning() {}, error() { broken = true; }, fatalError() { broken = true; } } }).parseFromString(txt, 'application/xml');
  return broken ? null : doc;
}

function resolveOpfHref(opfPath, href) {
  if (!href) return '';
  let raw = '';
  try { raw = decodeURIComponent(String(href).split('#')[0]); } catch { raw = String(href).split('#')[0]; }
  if (/^[a-z][a-z\d+.-]*:/i.test(raw) || raw.startsWith('//')) return '';
  return path.posix.normalize(path.posix.join(path.posix.dirname(opfPath), raw));
}

async function extractCover(root, bookId) {
  if (typeof bookId !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(bookId)) throw Error('无效的书籍标识');
  const loc = await location(root, true);
  const book = read(loc).data.books.find(b => b.id === bookId);
  if (!book) throw Error('书籍不属于此工作区');
  const fullPath = path.join(loc.root, book.path);
  const ext = path.extname(fullPath).toLowerCase();
  if (ext !== '.epub' && ext !== '.cbz' && ext !== '.zip') return { url: null };

  let bookStat;
  try { bookStat = await p.stat(fullPath); } catch { return { url: null }; }
  const coversDir = path.join(loc.dir, 'covers');
  await p.mkdir(coversDir, { recursive: true }).catch(() => {});

  for (const imgExt of ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp']) {
    const cached = path.join(coversDir, bookId + imgExt);
    try {
      const cst = await p.stat(cached);
      if (cst.isFile() && cst.mtimeMs >= bookStat.mtimeMs) {
        return { url: pathToFileURL(cached).href, cached: true };
      }
    } catch {}
  }

  let opened;
  try { opened = await openZipEntries(fullPath); } catch { return { url: null }; }
  const { zip, entries } = opened;
  try {
    let coverName = '';
    if (ext === '.cbz' || ext === '.zip') {
      const imgs = [...entries.keys()]
        .filter(n => COVER_IMG_RE.test(n) && !n.startsWith('__MACOSX/'))
        .sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }));
      coverName = imgs[0] || '';
    } else if (ext === '.epub') {
      const containerEntry = entries.get('META-INF/container.xml');
      if (containerEntry) {
        const containerBytes = await readZipEntry(zip, containerEntry, 512 * 1024);
        const containerDoc = containerBytes && safeParseXml(containerBytes);
        const opfPath = containerDoc && xmlNodes(containerDoc, 'rootfile')[0]?.getAttribute('full-path');
        const opfEntry = opfPath && entries.get(opfPath);
        if (opfEntry) {
          const opfBytes = await readZipEntry(zip, opfEntry, 2 * 1024 * 1024);
          const opfDoc = opfBytes && safeParseXml(opfBytes);
          if (opfDoc) {
            const items = xmlNodes(opfDoc, 'item').map(n => ({
              id: n.getAttribute('id') || '',
              href: resolveOpfHref(opfPath, n.getAttribute('href')),
              type: (n.getAttribute('media-type') || '').toLowerCase(),
              props: (n.getAttribute('properties') || '').split(/\s+/),
            }));
            const imageItems = items.filter(it => it.href && (it.type.startsWith('image/') || COVER_IMG_RE.test(it.href)));
            // 1. EPUB 3 properties="cover-image"
            let picked = imageItems.find(it => it.props.includes('cover-image'));
            // 2. EPUB 2 <meta name="cover" content="id">
            if (!picked) {
              const metaCover = xmlNodes(opfDoc, 'meta').find(m => (m.getAttribute('name') || '').toLowerCase() === 'cover');
              const coverId = metaCover?.getAttribute('content') || '';
              if (coverId) picked = imageItems.find(it => it.id === coverId) || imageItems.find(it => it.href === resolveOpfHref(opfPath, coverId));
            }
            // 3. Heuristic: id or filename contains "cover"
            if (!picked) picked = imageItems.find(it => /cover/i.test(it.id) || /cover/i.test(path.posix.basename(it.href)));
            // 4. Fallback: first image in manifest
            if (!picked) picked = imageItems[0];
            if (picked && entries.has(picked.href)) coverName = picked.href;
          }
        }
      }
    }
    if (!coverName || !entries.has(coverName)) return { url: null };
    const imgBytes = await readZipEntry(zip, entries.get(coverName), MAX_COVER_BYTES);
    if (!imgBytes || !imgBytes.length) return { url: null };
    const imgExt = (path.extname(coverName).toLowerCase() || '.jpg').replace(/[^.a-z0-9]/g, '') || '.jpg';
    const dest = path.join(coversDir, bookId + (COVER_IMG_RE.test('a' + imgExt) ? imgExt : '.jpg'));
    await p.writeFile(dest, imgBytes);
    return { url: pathToFileURL(dest).href, cached: false };
  } catch {
    return { url: null };
  } finally {
    try { zip.close(); } catch {}
  }
}

async function clearCoversForBook(coversDir, bookId) {
  for (const ext of COVER_EXTS) {
    const target = path.join(coversDir, bookId + ext);
    try {
      const st = await p.lstat(target);
      if (st.isSymbolicLink() || st.isFile()) await p.unlink(target);
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
  }
}

async function setCover(root, bookId, imagePath) {
  if (typeof bookId !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(bookId)) throw Error('无效的书籍标识');
  const loc = await location(root, true);
  const book = read(loc).data.books.find(b => b.id === bookId);
  if (!book) throw Error('书籍不属于此工作区');
  const coversDir = path.join(loc.dir, 'covers');
  await p.mkdir(coversDir, { recursive: true }).catch(e => { if (e.code !== 'EEXIST') throw e; });
  const dirStat = await p.lstat(coversDir);
  if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) throw Error('封面目录不能是链接或普通文件');

  if (!imagePath) {
    await clearCoversForBook(coversDir, bookId);
    return { coverUrl: null };
  }
  if (typeof imagePath !== 'string' || !path.isAbsolute(imagePath)) throw Error('无效的封面图片路径');
  const realSrc = await p.realpath(imagePath);
  const st = await p.stat(realSrc);
  if (!st.isFile()) throw Error('请选择本地图片文件');
  if (st.size <= 0 || st.size > MAX_COVER_BYTES) throw Error('封面图片大小需在 6MB 以内');
  const ext = path.extname(realSrc).toLowerCase();
  if (!COVER_EXTS.includes(ext)) throw Error('仅支持 png、jpg、webp、gif、bmp 格式图片');
  await clearCoversForBook(coversDir, bookId);
  const dest = path.join(coversDir, bookId + ext);
  await p.copyFile(realSrc, dest);
  return { coverUrl: pathToFileURL(dest).href };
}

async function importFile(root, sourcePath) {
  if (typeof sourcePath !== 'string' || !path.isAbsolute(sourcePath)) throw Error('无效的书籍文件路径');
  const loc = await location(root, true);
  const realSource = await p.realpath(sourcePath);
  const st = await p.stat(realSource);
  if (!st.isFile()) throw Error('请选择书籍文件');
  if (!ALL_EXT_RE.test(realSource)) throw Error('仅支持导入 TXT、EPUB、CBZ、ZIP、PDF、MD 格式');
  if (/\.zip$/i.test(realSource) && !(await hasComicImagesInZip(realSource))) {
    throw Error('该 ZIP 压缩包中不包含可阅读的漫画图片');
  }
  try {
    relative(loc.root, realSource);
    return { path: realSource, copied: false };
  } catch {}
  const ext = path.extname(realSource);
  const base = path.basename(realSource, ext);
  let dest = path.join(loc.root, base + ext);
  for (let i = 1; i < 1000; i++) {
    try { await p.access(dest); dest = path.join(loc.root, `${base} (${i})${ext}`); }
    catch { break; }
  }
  await p.copyFile(realSource, dest);
  return { path: dest, copied: true };
}

module.exports = { scan, save, supported, inferKind, location, read, bookLocation, extractCover, setCover, importFile, hasComicImagesInZip };
