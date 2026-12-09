'use strict';

const assert = require('assert');
const { createService, sniffImageMime, buildCandidates } = require('../src/main/browser/browser-favicon');

const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
const ICO_BYTES = Buffer.from([0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x10, 0x10]);
const SVG_BYTES = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6"/></svg>', 'utf8');
const HTML_BYTES = Buffer.from('<!DOCTYPE html><html><body>Just a moment...</body></html>', 'utf8');

function mkRes({ ok = true, contentType = 'image/png', body = PNG_BYTES, contentLength } = {}) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(body);
  return {
    ok,
    headers: {
      get(name) {
        const k = String(name || '').toLowerCase();
        if (k === 'content-type') return contentType;
        if (k === 'content-length') return contentLength != null ? String(contentLength) : String(buf.length);
        return null;
      },
    },
    async arrayBuffer() {
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    },
  };
}

async function run() {
  let passed = 0;
  async function test(name, fn) {
    await fn();
    passed++;
    console.log('  ok ' + name);
  }

  await test('sniffImageMime 识别 PNG/ICO/SVG 并拒绝 HTML 挑战页', async () => {
    assert.equal(sniffImageMime(PNG_BYTES, 'image/png'), 'image/png');
    assert.equal(sniffImageMime(ICO_BYTES, 'application/octet-stream'), 'image/x-icon');
    assert.equal(sniffImageMime(SVG_BYTES, 'image/svg+xml; charset=utf-8'), 'image/svg+xml');
    assert.equal(sniffImageMime(HTML_BYTES, 'text/html'), '');
    assert.equal(sniffImageMime(HTML_BYTES, 'image/x-icon'), '');
  });

  await test('buildCandidates 去重并追加 origin/favicon.ico 兜底', async () => {
    const list = buildCandidates(
      ['https://site.test/a.png', 'https://site.test/a.png', 'javascript:alert(1)', 'https://site.test/favicon.ico'],
      'https://site.test/docs/page'
    );
    assert.deepEqual(list, ['https://site.test/a.png', 'https://site.test/favicon.ico']);
    const withFallback = buildCandidates([], 'https://app.test:8080/home');
    assert.deepEqual(withFallback, ['https://app.test:8080/favicon.ico']);
  });

  await test('首候选返回 403/HTML 时自动回退到次候选并转为 data URL 且命中缓存', async () => {
    const calls = [];
    const svc = createService();
    const fetchImpl = async url => {
      calls.push(url);
      if (url.endsWith('/cf-blocked.ico')) return mkRes({ ok: true, contentType: 'text/html', body: HTML_BYTES });
      if (url.endsWith('/real.png')) return mkRes({ ok: true, contentType: 'image/png', body: PNG_BYTES });
      return mkRes({ ok: false, body: Buffer.alloc(0) });
    };
    const r1 = await svc.resolve({
      urls: ['https://a.test/cf-blocked.ico', 'https://a.test/real.png'],
      pageUrl: 'https://a.test/x',
      fetchImpl,
    });
    assert(r1.startsWith('data:image/png;base64,'), '成功转换为 data URL');
    assert.deepEqual(calls, ['https://a.test/cf-blocked.ico', 'https://a.test/real.png']);

    // 第二次命中缓存（失败项与成功项都不重复请求）
    const r2 = await svc.resolve({
      urls: ['https://a.test/cf-blocked.ico', 'https://a.test/real.png'],
      pageUrl: 'https://a.test/x',
      fetchImpl,
    });
    assert.equal(r2, r1);
    assert.equal(calls.length, 2, '命中缓存不再发网络请求');
  });

  await test('无 page-favicon-updated 时自动尝试 origin/favicon.ico 并通过 session.fetch 拉取', async () => {
    const seen = [];
    const session = {
      async fetch(url) {
        seen.push(url);
        return mkRes({ ok: true, contentType: 'application/octet-stream', body: ICO_BYTES });
      },
    };
    const svc = createService();
    const r = await svc.resolve({ session, urls: [], pageUrl: 'http://192.168.1.157:11905/admin' });
    assert.deepEqual(seen, ['http://192.168.1.157:11905/favicon.ico']);
    assert(r.startsWith('data:image/x-icon;base64,'), '无 MIME 头时按魔数识别 ICO');
  });

  await test('超大图标被拦截并尝试后续小图标', async () => {
    const svc = createService({ maxBytes: 1024 });
    const fetchImpl = async url => {
      if (url.endsWith('/huge.png')) return mkRes({ ok: true, contentType: 'image/png', body: Buffer.alloc(2048), contentLength: 2048 });
      return mkRes({ ok: true, contentType: 'image/svg+xml', body: SVG_BYTES });
    };
    const r = await svc.resolve({
      urls: ['https://b.test/huge.png', 'https://b.test/small.svg'],
      fetchImpl,
    });
    assert(r.startsWith('data:image/svg+xml;base64,'));
  });

  console.log('browser-favicon: ' + passed + ' passed');
}

run().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
