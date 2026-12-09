'use strict';

const DEFAULT_TIMEOUT_MS = 6000;
const DEFAULT_MAX_BYTES = 256 * 1024;
const DEFAULT_MAX_ENTRIES = 200;
const OK_TTL_MS = 30 * 60 * 1000;
const FAIL_TTL_MS = 5 * 60 * 1000;

const VALID_DATA_IMAGE = /^data:image\/(?:png|x-icon|vnd\.microsoft\.icon|svg\+xml|jpeg|jpg|gif|webp|bmp|avif)(?:;[^,]*)?,/i;

function sniffImageMime(buf, contentType) {
  const ct = String(contentType || '').split(';')[0].trim().toLowerCase();
  if (ct && !ct.startsWith('image/') && ct !== 'application/octet-stream' && ct !== 'binary/octet-stream') {
    return '';
  }
  if (!buf || buf.length < 4) return '';
  // PNG
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  // GIF
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return 'image/gif';
  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  // ICO / CUR
  if (buf[0] === 0x00 && buf[1] === 0x00 && (buf[2] === 0x01 || buf[2] === 0x02) && buf[3] === 0x00) return 'image/x-icon';
  // WEBP
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  // BMP
  if (buf[0] === 0x42 && buf[1] === 0x4d) return 'image/bmp';
  // SVG (UTF-8 XML/SVG text)
  const head = buf.slice(0, Math.min(buf.length, 512)).toString('utf8').replace(/^\uFEFF/, '').trimStart();
  if (/^<(?:svg[\s>]|!doctype\s+svg|\?xml[\s\S]*?<svg[\s>])/i.test(head)) return 'image/svg+xml';
  // 信任明确 image/* 头（如 avif / 其他标准图片类型），但排除明显 HTML 报错页
  if (ct.startsWith('image/') && !/^<(?:!doctype\s+html|html[\s>])/i.test(head)) {
    return ct === 'image/jpg' ? 'image/jpeg' : ct;
  }
  return '';
}

function buildCandidates(urls, pageUrl) {
  const seen = new Set();
  const list = [];
  const push = raw => {
    const u = String(raw || '').trim();
    if (!u || seen.has(u)) return;
    if (/^https?:\/\//i.test(u) || VALID_DATA_IMAGE.test(u)) {
      seen.add(u);
      list.push(u);
    }
  };
  if (Array.isArray(urls)) {
    for (const u of urls) push(u);
  } else if (typeof urls === 'string') {
    push(urls);
  }
  if (pageUrl && /^https?:\/\//i.test(pageUrl)) {
    try {
      const origin = new URL(pageUrl).origin;
      if (origin && origin !== 'null') push(origin + '/favicon.ico');
    } catch {}
  }
  return list;
}

function createService(opts = {}) {
  const timeoutMs = opts.timeoutMs || DEFAULT_TIMEOUT_MS;
  const maxBytes = opts.maxBytes || DEFAULT_MAX_BYTES;
  const maxEntries = opts.maxEntries || DEFAULT_MAX_ENTRIES;
  const nowFn = opts.now || (() => Date.now());
  const cache = new Map();

  function getCached(url) {
    const entry = cache.get(url);
    if (!entry) return undefined;
    if (entry.expiresAt <= nowFn()) {
      cache.delete(url);
      return undefined;
    }
    // LRU 刷新
    cache.delete(url);
    cache.set(url, entry);
    return entry.value;
  }

  function setCached(url, value) {
    if (cache.has(url)) cache.delete(url);
    cache.set(url, { value, expiresAt: nowFn() + (value ? OK_TTL_MS : FAIL_TTL_MS) });
    while (cache.size > maxEntries) {
      const oldest = cache.keys().next().value;
      cache.delete(oldest);
    }
  }

  async function fetchOne(url, fetchFn) {
    if (VALID_DATA_IMAGE.test(url)) {
      return url.length <= maxBytes * 1.4 ? url : '';
    }
    const cached = getCached(url);
    if (cached !== undefined) return cached;

    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => { try { controller.abort(); } catch {} }, timeoutMs) : null;
    try {
      const res = await fetchFn(url, {
        method: 'GET',
        redirect: 'follow',
        ...(controller ? { signal: controller.signal } : {}),
      });
      if (!res || !res.ok) {
        setCached(url, '');
        return '';
      }
      const lenHeader = Number(res.headers?.get?.('content-length') || 0);
      if (lenHeader > maxBytes) {
        setCached(url, '');
        return '';
      }
      const ab = await res.arrayBuffer();
      const buf = Buffer.from(ab);
      if (!buf.length || buf.length > maxBytes) {
        setCached(url, '');
        return '';
      }
      const mime = sniffImageMime(buf, res.headers?.get?.('content-type'));
      if (!mime) {
        setCached(url, '');
        return '';
      }
      const dataUrl = `data:${mime};base64,${buf.toString('base64')}`;
      setCached(url, dataUrl);
      return dataUrl;
    } catch {
      setCached(url, '');
      return '';
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function resolve({ session, urls, pageUrl, fetchImpl } = {}) {
    const candidates = buildCandidates(urls, pageUrl);
    if (!candidates.length) return '';
    const fetchFn = fetchImpl || (session && typeof session.fetch === 'function' ? (u, init) => session.fetch(u, init) : null);
    if (!fetchFn) {
      const inline = candidates.find(u => VALID_DATA_IMAGE.test(u));
      return inline || '';
    }
    for (const url of candidates) {
      const dataUrl = await fetchOne(url, fetchFn);
      if (dataUrl) return dataUrl;
    }
    return '';
  }

  return {
    resolve,
    clearCache: () => cache.clear(),
  };
}

module.exports = { createService, sniffImageMime, buildCandidates };
