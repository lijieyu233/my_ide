// 只发布明确列出的用户指南；历史开发记录和工作区产物不进入公开站点。
const fs = require('fs');
const path = require('path');
const { Marked } = require('marked');
const root = path.resolve(__dirname, '..');
const base = 'https://lijieyu233.github.io/kirakira/';
const repo = 'https://github.com/lijieyu233/kirakira';
const pages = [
  ['README.md', 'index.html', '✨ KiraKira — 二次元友好 × AI 驱动的本地全能工作台', 'KiraKira（闪闪发光的工作台）是面向 Windows 的二次元友好 AI 本地全能工作台：开发 / 学习 / 书架三大独立工作空间、6 种 AI 执行模式、桌面宠物陪伴、22 套主题、Edge 纵向浏览器、Markdown/Draw.io、Git、SSH/SFTP 与数据库。', 'zh-CN'],
  ['docs/README.md', 'docs.html', 'KiraKira 用户文档', '按工作流和模块查阅 KiraKira 用户指南、AI 配置与开发资料。'],
  ['docs/getting-started.md', 'getting-started.html', '下载与开始使用 KiraKira', 'Windows 便携版、源码运行、三大工作空间、首次使用与常见问题。'],
  ['docs/workflows.md', 'workflows.html', 'KiraKira 典型工作流', '资料写作、代码与 Git、远程运维、视频学习工作台与书架阅读的完整流程。'],
  ['docs/features.md', 'features.html', 'KiraKira 功能与边界', '三大工作空间、6 种 AI 模式、Antigravity 回环 MCP、浏览器、阅读器、Git、SSH/SFTP 与数据库的实际范围。'],
  ['docs/ai-guide.md', 'ai-guide.html', 'KiraKira AI 使用指南', '6 种 AI 执行模式对比、权限分级、上下文引用、学习工作台联动与 Antigravity 本地 MCP 边界。'],
  ['docs/ai-api.md', 'ai-api.html', 'KiraKira AI 工具接口', '应用内工作台工具分类、Antigravity 本地回环 MCP、统一设置键与状态快照接口边界。'],
  ['docs/architecture.md', 'architecture.html', 'KiraKira 架构与扩展', 'Electron 主进程 15 个模块目录、渲染层三大空间状态机、多窗口视图模型与插件热重载。'],
  ['docs/development.md', 'development.html', 'KiraKira 开发与发布', '分支职责、全套检查与测试脚本、Windows 便携包构建与文档站维护。'],
];
const escape = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const mapped = new Map(pages.map(p => [p[0], p[1]]));
function linkFor(source, href) {
  if (/^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i.test(href)) return href;
  const split = href.indexOf('#');
  const target = split < 0 ? href : href.slice(0, split);
  const fragment = split < 0 ? '' : href.slice(split);
  const file = path.posix.normalize(path.posix.join(path.posix.dirname(source), decodeURIComponent(target)));
  if (mapped.has(file)) return mapped.get(file) + fragment;
  if (file === 'build/icon.png') return 'images/icon.png' + fragment;
  if (file.startsWith('docs/images/')) return 'images/' + file.slice('docs/images/'.length) + fragment;
  return repo + '/blob/dev/' + file.split('/').map(encodeURIComponent).join('/') + fragment;
}
function build(out = path.join(root, 'build/docs-site')) {
  out = path.resolve(out);
  // 输出目录固定在仓库build下，避免错误参数把清理扩散到源码或用户目录。
  if (path.dirname(out) !== path.join(root, 'build') || path.basename(out) !== 'docs-site') throw Error('文档输出目录必须为 build/docs-site');
  fs.mkdirSync(out, {recursive: true});
  const nav = [['index.html','项目介绍'],['getting-started.html','下载与启动'],['workflows.html','典型工作流'],['ai-guide.html','AI 使用'],['features.html','完整能力'],['ai-api.html','AI 工具接口'],['architecture.html','架构与扩展']];
  for (const [source, file, title, description, language = 'zh-CN'] of pages) {
    const parser = new Marked({gfm: true, walkTokens(token) { if (token.type === 'link') token.href = linkFor(source, token.href); if (token.type === 'image') token.href = linkFor(source, token.href); }});
    const parsed = parser.parse(fs.readFileSync(path.join(root, source), 'utf8'));
    const content = parsed.replace(/(<img\b[^>]*\bsrc=["'])build\/icon\.png(["'])/gi, '$1images/icon.png$2');
    const canonical = base + file;
    const schema = {'@context':'https://schema.org','@type':'SoftwareApplication',name:'KiraKira',alternateName:'MyIDE',applicationCategory:'DeveloperApplication',operatingSystem:'Windows',url:base,license:repo+'/blob/dev/LICENSE',description:pages[0][3]};
    const json = file === 'index.html' ? '<script type="application/ld+json">'+JSON.stringify(schema).replace(/</g,'\\u003c')+'</script>' : '';
    fs.writeFileSync(path.join(out, file), '<!doctype html>\n<html lang="'+language+'"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+escape(title)+'</title><meta name="description" content="'+escape(description)+'"><link rel="canonical" href="'+canonical+'"><meta property="og:type" content="website"><meta property="og:title" content="'+escape(title)+'"><meta property="og:description" content="'+escape(description)+'"><meta property="og:url" content="'+canonical+'"><meta property="og:image" content="'+base+'images/icon.png"><link rel="stylesheet" href="style.css">'+json+'</head><body><a class="skip" href="#content">跳到正文 / Skip to content</a><header><a class="brand" href="index.html">KiraKira<span>文档与开发 · AI 工作台</span></a><nav aria-label="快捷入口"><a href="getting-started.html">开始使用</a><a href="'+repo+'">GitHub ↗</a></nav></header><div class="layout"><aside><nav aria-label="文档导航">'+nav.map(([url,label])=>'<a href="'+url+'"'+(url===file?' aria-current="page"':'')+'>'+label+'</a>').join('')+'<a href="'+repo+'/releases">下载版本 ↗</a></nav></aside><main id="content"><article>'+content+'</article><footer><a href="'+repo+'/blob/dev/'+source+'">编辑本页</a> · <a href="'+repo+'/issues">反馈问题</a> · <a href="'+repo+'/blob/dev/LICENSE">MIT License</a></footer></main></div></body></html>\n');
  }
  fs.mkdirSync(path.join(out, 'images'), {recursive: true});
  const docsImagesDir = path.join(root, 'docs/images');
  if (fs.existsSync(docsImagesDir)) {
    for (const entry of fs.readdirSync(docsImagesDir, {withFileTypes: true})) {
      if (entry.isFile() && /\.(png|jpe?g|webp|gif|svg)$/i.test(entry.name)) {
        fs.copyFileSync(path.join(docsImagesDir, entry.name), path.join(out, 'images', entry.name));
      }
    }
  }
  fs.copyFileSync(path.join(root, 'build/icon.png'), path.join(out, 'images', 'icon.png'));
  fs.copyFileSync(path.join(root, 'docs/site.css'), path.join(out, 'style.css'));
  fs.writeFileSync(path.join(out, '.nojekyll'), '');
  fs.writeFileSync(path.join(out, 'robots.txt'), 'User-agent: *\nAllow: /\nSitemap: '+base+'sitemap.xml\n');
  fs.writeFileSync(path.join(out, 'sitemap.xml'), '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+pages.map(p=>'<url><loc>'+base+p[1]+'</loc></url>').join('')+'</urlset>\n');
  return {out, pages: pages.length};
}
module.exports = {build, pages, base, linkFor};
if (require.main === module) console.log(JSON.stringify(build()));
