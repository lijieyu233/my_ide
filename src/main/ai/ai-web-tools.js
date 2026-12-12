'use strict';

// 零外部依赖联网检索与网页抓取工具（含 SSRF 拦截、HTML->Markdown 清洗、DuckDuckGo 解析）。
const dns = require('dns');
const net = require('net');

const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const MAX_REDIRECTS = 5;

const HTML_ENTITY_MAP = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  copy: '©',
  reg: '®',
  laquo: '«',
  raquo: '»',
};

function decodeHtmlEntities(input) {
  return String(input || '').replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[A-Za-z]+);/g, (full, entity) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const code = parseInt(entity.slice(2), 16);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : full;
    }
    if (entity.startsWith('#')) {
      const code = parseInt(entity.slice(1), 10);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : full;
    }
    const lower = entity.toLowerCase();
    return Object.prototype.hasOwnProperty.call(HTML_ENTITY_MAP, lower)
      ? HTML_ENTITY_MAP[lower]
      : full;
  });
}

function parseIpv4Octets(ip) {
  const parts = String(ip || '').split('.');
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => {
    if (!/^\d+$/.test(p)) return NaN;
    return Number(p);
  });
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return nums;
}

function isPrivateIpv4Octets(octets) {
  if (!octets) return false;
  const [a, b] = octets;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a >= 224) return true; // multicast / reserved / broadcast
  return false;
}

function isPrivateOrReservedIp(rawIp) {
  const ip = String(rawIp || '').trim().replace(/^\[|\]$/g, '').split('%')[0].toLowerCase();
  if (!ip) return true;

  const ipType = net.isIP(ip);
  if (ipType === 4) {
    return isPrivateIpv4Octets(parseIpv4Octets(ip));
  }
  if (ipType === 6) {
    if (ip === '::' || ip === '::1') return true;
    // ::ffff:127.0.0.1 或 WHATWG URL 规范化后的 ::ffff:7f00:1
    const v4Dotted = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (v4Dotted) return isPrivateIpv4Octets(parseIpv4Octets(v4Dotted[1]));
    const v4Hex = ip.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (v4Hex) {
      const hi = parseInt(v4Hex[1], 16);
      const lo = parseInt(v4Hex[2], 16);
      return isPrivateIpv4Octets([(hi >> 8) & 255, hi & 255, (lo >> 8) & 255, lo & 255]);
    }
    const firstGroup = ip.split(':')[0] || '0';
    const firstVal = parseInt(firstGroup, 16);
    if (!Number.isNaN(firstVal)) {
      if ((firstVal & 0xfe00) === 0xfc00) return true; // fc00::/7 唯一本地地址
      if ((firstVal & 0xffc0) === 0xfe80) return true; // fe80::/10 链路本地地址
      if ((firstVal & 0xff00) === 0xff00) return true; // ff00::/8 组播地址
    }
    return false;
  }
  return false;
}

function validatePublicUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    return { ok: false, reason: `URL 格式无效: ${rawUrl}` };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, reason: `仅允许 http/https 协议，已拦截: ${parsed.protocol}` };
  }

  const host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  const unwrapped = host.replace(/^\[|\]$/g, '');
  if (!unwrapped) {
    return { ok: false, reason: 'URL 缺少有效主机名' };
  }

  if (
    unwrapped === 'localhost' ||
    unwrapped.endsWith('.localhost') ||
    unwrapped.endsWith('.local') ||
    unwrapped === 'metadata.google.internal'
  ) {
    return { ok: false, reason: `禁止访问本地或内网域名: ${unwrapped}` };
  }

  if (net.isIP(unwrapped) && isPrivateOrReservedIp(unwrapped)) {
    return { ok: false, reason: `禁止访问环回、内网或保留 IP 地址: ${unwrapped}` };
  }

  return { ok: true, url: parsed.toString(), hostname: unwrapped };
}

async function validateDnsPublic(hostname, dnsLookup = dns.promises.lookup) {
  if (net.isIP(hostname)) {
    if (isPrivateOrReservedIp(hostname)) {
      return { ok: false, reason: `禁止访问内网或保留 IP: ${hostname}` };
    }
    return { ok: true };
  }
  let records;
  try {
    records = await dnsLookup(hostname, { all: true });
  } catch (err) {
    return { ok: false, reason: `DNS 解析失败 (${hostname}): ${err.message}` };
  }
  const list = Array.isArray(records) ? records : [records];
  if (!list.length) {
    return { ok: false, reason: `DNS 未返回有效地址: ${hostname}` };
  }
  for (const rec of list) {
    const addr = rec && rec.address;
    if (!addr || isPrivateOrReservedIp(addr)) {
      return { ok: false, reason: `域名 ${hostname} 解析到内网或保留地址 (${addr || 'unknown'})，已拦截` };
    }
  }
  return { ok: true };
}

function stripInlineTags(html) {
  return decodeHtmlEntities(String(html || '').replace(/<[^>]+>/g, ''))
    .replace(/\s+/g, ' ')
    .trim();
}

function htmlToMarkdown(html) {
  const source = String(html || '');
  const titleMatch = source.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? stripInlineTags(titleMatch[1]) : '';

  let text = source
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|noscript|svg|nav|footer)\b[^>]*>[\s\S]*?<\/\1>/gi, '');

  // 先提取代码块，避免后续空白压缩破坏缩进和换行。
  const codeBlocks = [];
  text = text.replace(/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi, (_, inner) => {
    const code = decodeHtmlEntities(inner.replace(/<\/?code\b[^>]*>/gi, '').replace(/<[^>]+>/g, ''))
      .replace(/^\n+|\n+$/g, '');
    const token = `__MYIDE_CODEBLOCK_${codeBlocks.length}__`;
    codeBlocks.push('\n```\n' + code + '\n```\n');
    return token;
  });

  text = text.replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, (_, inner) => {
    const inline = decodeHtmlEntities(inner.replace(/<[^>]+>/g, '')).trim();
    return inline ? '`' + inline.replace(/`/g, '\\`') + '`' : '';
  });

  text = text.replace(/<a\b[^>]*href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a>/gi, (_, d1, d2, d3, inner) => {
    const href = decodeHtmlEntities(d1 || d2 || d3 || '').trim();
    const label = stripInlineTags(inner);
    if (!label && !href) return '';
    if (!href || /^(javascript|data|vbscript):/i.test(href)) return label;
    if (!label || label === href) return href;
    return `[${label}](${href})`;
  });

  for (let level = 1; level <= 6; level++) {
    const re = new RegExp(`<h${level}\\b[^>]*>([\\s\\S]*?)<\\/h${level}>`, 'gi');
    text = text.replace(re, (_, inner) => {
      const heading = stripInlineTags(inner);
      return heading ? `\n\n${'#'.repeat(level)} ${heading}\n\n` : '\n';
    });
  }

  text = text
    .replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (_, inner) => {
      const item = stripInlineTags(inner);
      return item ? `\n- ${item}` : '';
    })
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|section|article|header|main|blockquote|tr|ul|ol|table|dl|dt|dd)>/gi, '\n\n')
    .replace(/<(td|th)\b[^>]*>/gi, ' | ')
    .replace(/<[^>]+>/g, '');

  text = decodeHtmlEntities(text);

  const lines = text.split(/\r?\n/).map((line) => line.replace(/[ \t]+/g, ' ').trim());
  let markdown = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();

  for (let i = 0; i < codeBlocks.length; i++) {
    markdown = markdown.replace(`__MYIDE_CODEBLOCK_${i}__`, codeBlocks[i]);
  }
  markdown = markdown.replace(/\n{3,}/g, '\n\n').trim();

  return { title, markdown };
}

async function webFetch({
  url,
  maxChars = 16000,
  timeoutMs = 15000,
  fetcher,
  skipDnsCheck = false,
  dnsLookup,
} = {}) {
  const fetchFn = fetcher || globalThis.fetch;
  if (typeof fetchFn !== 'function') {
    return { ok: false, url, error: '当前运行环境缺少 fetch 实现' };
  }

  const limit = Math.max(200, Number(maxChars) || 16000);
  const timeout = Math.max(500, Number(timeoutMs) || 15000);
  let currentUrl = String(url || '').trim();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  if (typeof timer.unref === 'function') timer.unref();

  try {
    let res = null;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const urlCheck = validatePublicUrl(currentUrl);
      if (!urlCheck.ok) {
        return { ok: false, url: currentUrl, blocked: true, error: urlCheck.reason };
      }
      currentUrl = urlCheck.url;

      if (!skipDnsCheck) {
        const dnsCheck = await validateDnsPublic(urlCheck.hostname, dnsLookup);
        if (!dnsCheck.ok) {
          return { ok: false, url: currentUrl, blocked: true, error: dnsCheck.reason };
        }
      }

      res = await fetchFn(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        headers: {
          'User-Agent': DEFAULT_USER_AGENT,
          Accept: 'text/html,application/xhtml+xml,application/json,text/plain;q=0.9,*/*;q=0.8',
        },
        signal: controller.signal,
      });

      const isRedirect = res.status >= 300 && res.status < 400;
      const location = res.headers && typeof res.headers.get === 'function'
        ? res.headers.get('location')
        : null;
      if (isRedirect && location) {
        if (hop === MAX_REDIRECTS) {
          return { ok: false, url: currentUrl, error: '重定向次数过多' };
        }
        currentUrl = new URL(location, currentUrl).toString();
        continue;
      }
      break;
    }

    if (!res.ok) {
      return {
        ok: false,
        url: currentUrl,
        status: res.status,
        error: `HTTP 请求失败，状态码 ${res.status}`,
      };
    }

    const contentType = (
      res.headers && typeof res.headers.get === 'function'
        ? res.headers.get('content-type') || ''
        : ''
    ).toLowerCase();
    const rawBody = await res.text();

    let title = '';
    let content = rawBody;
    if (contentType.includes('application/json') || contentType.includes('+json')) {
      try {
        content = JSON.stringify(JSON.parse(rawBody), null, 2);
      } catch {
        content = rawBody;
      }
    } else if (
      contentType.includes('text/html') ||
      contentType.includes('application/xhtml+xml') ||
      (!contentType && /<(html|head|body|title|div|p|h1)\b/i.test(rawBody))
    ) {
      const parsed = htmlToMarkdown(rawBody);
      title = parsed.title;
      content = parsed.markdown;
    }

    let truncated = false;
    if (content.length > limit) {
      content = content.slice(0, limit) + `\n\n[... 内容超过 ${limit} 字符上限，已截断 ...]`;
      truncated = true;
    }

    return {
      ok: true,
      url: currentUrl,
      status: res.status,
      contentType,
      title,
      content,
      truncated,
    };
  } catch (err) {
    if (err && err.name === 'AbortError') {
      return { ok: false, url: currentUrl, error: `抓取网页超时 (${timeout}ms)` };
    }
    return { ok: false, url: currentUrl, error: err && err.message ? err.message : String(err) };
  } finally {
    clearTimeout(timer);
  }
}

function unwrapDuckDuckGoUrl(rawHref) {
  let href = decodeHtmlEntities(String(rawHref || '').trim());
  if (!href) return '';
  if (href.startsWith('//')) href = 'https:' + href;
  else if (href.startsWith('/')) href = 'https://duckduckgo.com' + href;

  try {
    const parsed = new URL(href);
    const uddg = parsed.searchParams.get('uddg');
    if (uddg) return uddg;
    return parsed.toString();
  } catch {
    return href;
  }
}

function parseDuckDuckGoHtml(html, maxResults = 5) {
  const source = String(html || '');
  const limit = Math.max(1, Number(maxResults) || 5);
  const results = [];
  const seen = new Set();

  // 按结果链接定位，向后截取到下一条结果前以提取对应 snippet，兼容属性顺序变化。
  const linkRe = /<a\b([^>]*\bclass\s*=\s*["'][^"']*\bresult__a\b[^"']*["'][^>]*)>([\s\S]*?)<\/a>/gi;
  const matches = [];
  let m;
  while ((m = linkRe.exec(source)) !== null) {
    matches.push({
      attrs: m[1],
      innerHtml: m[2],
      index: m.index,
      endIndex: linkRe.lastIndex,
    });
  }

  for (let i = 0; i < matches.length && results.length < limit; i++) {
    const cur = matches[i];
    const hrefMatch = cur.attrs.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const rawHref = hrefMatch ? (hrefMatch[1] || hrefMatch[2] || hrefMatch[3] || '') : '';
    const realUrl = unwrapDuckDuckGoUrl(rawHref);
    const title = stripInlineTags(cur.innerHtml);
    if (!realUrl || !title || seen.has(realUrl)) continue;

    const nextStart = i + 1 < matches.length ? matches[i + 1].index : Math.min(source.length, cur.endIndex + 2000);
    const slice = source.slice(cur.endIndex, nextStart);
    const snippetMatch = slice.match(
      /<(?:a|div|span)\b[^>]*\bclass\s*=\s*["'][^"']*\bresult__snippet\b[^"']*["'][^>]*>([\s\S]*?)<\/(?:a|div|span)>/i
    );
    const snippet = snippetMatch ? stripInlineTags(snippetMatch[1]) : '';

    seen.add(realUrl);
    results.push({ title, url: realUrl, snippet });
  }

  return results;
}

async function webSearch({
  query,
  maxResults = 5,
  timeoutMs = 12000,
  fetcher,
} = {}) {
  const cleanQuery = String(query || '').trim();
  if (!cleanQuery) {
    return { ok: false, query: '', results: [], error: '搜索关键词不能为空' };
  }
  const fetchFn = fetcher || globalThis.fetch;
  if (typeof fetchFn !== 'function') {
    return { ok: false, query: cleanQuery, results: [], error: '当前运行环境缺少 fetch 实现' };
  }

  const endpoint = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(cleanQuery)}`;
  const timeout = Math.max(500, Number(timeoutMs) || 12000);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  if (typeof timer.unref === 'function') timer.unref();

  try {
    const res = await fetchFn(endpoint, {
      method: 'GET',
      headers: {
        'User-Agent': DEFAULT_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      return {
        ok: false,
        query: cleanQuery,
        results: [],
        error: `搜索引擎返回异常状态码: ${res.status}`,
      };
    }
    const html = await res.text();
    const results = parseDuckDuckGoHtml(html, maxResults);
    return { ok: true, query: cleanQuery, results };
  } catch (err) {
    if (err && err.name === 'AbortError') {
      return { ok: false, query: cleanQuery, results: [], error: `联网搜索超时 (${timeout}ms)` };
    }
    return {
      ok: false,
      query: cleanQuery,
      results: [],
      error: err && err.message ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = {
  validatePublicUrl,
  isPrivateOrReservedIp,
  htmlToMarkdown,
  webFetch,
  webSearch,
  parseDuckDuckGoHtml,
  unwrapDuckDuckGoUrl,
};
