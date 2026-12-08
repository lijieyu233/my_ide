<div align="center">
  <img src="build/icon.png" alt="KiraKira (MyIDE) 星芒 K 徽标" width="96" class="brand-logo" />
  <h1>✨ KiraKira（闪闪发光的工作台 / MyIDE）</h1>
  <p><strong>二次元友好 × AI 驱动的本地全能工作台 · Anime-Friendly, AI-Powered Local Workspace for Windows</strong></p>
  <p>把桌面宠物陪伴、自定义壁纸、B 站小窗学习、CBZ 漫画 / EPUB 轻小说书架，与 AI 助手、Markdown / Draw.io、代码、Git、SSH/SFTP 及数据库放进同一个本地工作现场。</p>
  <p class="brand-badges">
    <a href="https://github.com/lijieyu233/kirakira/releases"><img src="https://img.shields.io/badge/Platform-Windows%20x64-0078D6?style=flat-square&logo=windows" alt="Windows x64" /></a>
    <a href="https://github.com/lijieyu233/kirakira"><img src="https://img.shields.io/badge/Electron-33-47848F?style=flat-square&logo=electron" alt="Electron 33" /></a>
    <a href="https://github.com/lijieyu233/kirakira/blob/dev/LICENSE"><img src="https://img.shields.io/badge/License-MIT-green?style=flat-square" alt="MIT License" /></a>
    <a href="https://github.com/lijieyu233/kirakira/stargazers"><img src="https://img.shields.io/github/stars/lijieyu233/kirakira?style=flat-square&color=f59e0b" alt="GitHub Stars" /></a>
    <a href="https://github.com/lijieyu233/kirakira/releases"><img src="https://img.shields.io/github/v/release/lijieyu233/kirakira?include_prereleases&style=flat-square&color=e11d48" alt="GitHub Release" /></a>
  </p>
</div>

[下载与启动](docs/getting-started.md) · [典型工作流](docs/workflows.md) · [完整能力](docs/features.md) · [AI 使用指南](docs/ai-guide.md) · [文档导航](docs/README.md) · [在线文档站](https://lijieyu233.github.io/kirakira/)

![KiraKira (MyIDE) 项目工作台：项目目录、文档编辑、AI 助手与右下角奶油星喵桌面宠物](docs/images/workspace.png)

*真实应用的隔离演示项目实机截图（使用虚构资料）；右下角可见桌面宠物陪伴状态，不展示伪造的 AI 执行结果。*

## 为什么做 KiraKira（MyIDE）

平时做开发、写笔记或学技术，往往要同时打开编辑器、网页/B 站视频、终端、Git、数据库与资料阅读器——不仅窗口切来切去，把问题交给 AI 时还得反复复制文件、贴报错、解释当前上下文；长时间面对冷冰冰的工具界面也容易疲惫。

**KiraKira（MyIDE）** 是一个 **Local-First（本地优先）的桌面工作台**：文件留在你的本机目录中，既保留二次元桌宠陪伴、自定义背景壁纸与 ACG 阅读/追课体验，又把 AI 助手直接接入工作台上下文，在授权边界内协助读写文档、查图、跑服务与排查问题。

---

## ✨ 二次元 & 沉浸陪伴体验 / Anime & Cozy Companionship

> 不只是冰冷的 IDE，也是一个能放本命壁纸、养桌面宠物、边看 B 站边记笔记、还能用书架看漫画和轻小说的温暖工作空间。

### 1. 桌面宠物陪伴（Desktop Pet / Calm UI）

- **4 套内置角色**：**星音**（Pico 吉他少女，6 态透明 WebP）、**奶油星喵**（橘猫萌宠，6 态透明 WebP）、**阿比盖尔**（《饥荒》幽灵妹妹，6 态透明 WebP）、**灵格**（极简代码幽灵 SVG）。
- **7 槽位自定义角色包**：支持单图 / GIF 导入，或一次拖入多张 PNG / JPG / WebP / GIF / SVG，按文件名自动归入 `idle / happy / think / approval / error / sleep / blink` 槽位；静态图支持自动去纯白底（GIF 保留动画）。
- **自由缩放与异常护身提醒**：支持 **36–160px 无级缩放**（设置页滑块、右键菜单及 `Ctrl + 滚轮` 实时调节）、40%–100% 透明度调节、自由拖拽与贴边半隐、连点摸头、25 分钟番茄钟，以及工作台联动（AI 思考中、权限审批警戒、Git 提交庆祝、**报错委屈护身提醒**与空闲自动打盹），并支持 Calm UI 三档低打扰动效。

### 2. 自定义二次元壁纸与 22 套主题外观

- **窗口背景图与氛围渐变**：编辑区支持导入本地二次元壁纸或插画，提供 `铺满 / 完整 / 平铺` 三种显示方式与九宫格对齐，并在状态栏右下角提供 **5%–50% 透明度实时滑条**；另有 6 套内置渐变背景（暮色 / 深海 / 墨绿 / 暖霞 / 星空 / 粉黛）。
- **22 套视觉主题 + 自定义调色**：内置 Codex、反重力深色，以及软弹果冻、构成主义、印象派、复古像素、波普艺术、原子朋克、赛博朋克 7 大风格共 20 套子主题；支持新建、保存**用户自定义主题**并实时调节 19 项界面配色变量。

### 3. B 站小窗学习与追番笔记（Bilibili Study Workbench）

- **左上角小窗停靠 + 剧场放大**：内置浏览器原生联动 B 站视频（支持输入 BV 号或链接同步），可停靠在左上角小窗（Mini-Dock），双击或按 `F` 进入应用内**剧场放大播放**（`Esc` 缩回小窗），边看视频边写笔记不切窗。
- **字幕大纲 & 画面问答**：支持提取 B 站 CC / AI 字幕或导入 `.srt / .vtt / JSON` 字幕（本地视频可配合 AI 调用本机 Whisper 转写），提供**字幕流 / 章节大纲视图**、关键词搜索与「问这一段」（携带当前画面与前后 45 秒字幕直接向右侧 AI 提问）。
- **单/多视频 Frontmatter 自动绑定**：支持在 Markdown 笔记的 YAML Frontmatter 中绑定单个或多个视频（`study.videos`），打开笔记自动关联视频进度并支持跨视频时间戳跳播，配套管理课程目录中的 `.drawio` 知识结构图与交互演示 HTML。

### 4. CBZ 漫画 & EPUB / TXT 轻小说书架阅读器

- **工作区书架（Bookshelf）**：独立书架入口自动扫描当前项目目录中的 **CBZ 漫画**、**EPUB** 与 **TXT 轻小说**，按工作区隔离保存进度、书签、选文摘录、想法与章节总结，无需为每本书单独建立工程。
- **漫画 & 轻小说专项体验**：**CBZ 漫画阅读器**按页自然排序读取 ZIP 内 PNG/JPEG/WebP/GIF/BMP，支持**从右向左翻页**（日漫阅读习惯）与方向键/点按两侧翻屏；**EPUB / TXT 阅读器**支持启发式章节识别、5 种系统字体与字号/行距/列宽调节、纸张/深色/跟随主题背景及 AI 辅助整理章节总结。

---

## 🛠️ 核心 AI 协作与开发工作流 / AI Workbench & Dev Tools

### 1. 多引擎 AI 助手与工作台工具（AI Agent & Workbench）

- **多引擎接入**：支持 **OpenAI 兼容模型服务**（普通助手）、**Antigravity**（ACP 原生连接与项目树 MCP）、**Codex**（`app-server` 原生连接与桌面端联动）以及 **DeepSeek Harness（DSH）**；AI 回复支持 **Mermaid 图表自动渲染**（支持布局切换、源码切换与全屏查看）。
- **上下文直达与权限可控**：通过 `@` 引用文件、当前选区、标签页、Git 变更、剪贴板历史，或直接拖入文件进上下文；应用内 AI 工具覆盖文件读写、编辑器、大纲、浏览器、翻译、Git、启动面板、SSH/SFTP、数据库、任务、阅读器、学习工作台与统一设置，修改与执行均受权限分级及状态快照校验约束。

[AI 使用指南](docs/ai-guide.md) · [工具接口与范围](docs/ai-api.md) · [Antigravity 原生连接](docs/guides/Antigravity原生连接与验收.md) · [Codex 原生连接](docs/guides/Codex原生连接与权限边界.md)

### 2. 本地文档、Draw.io 图表与网页浏览

- **Markdown 与代码编辑**：基于 CodeMirror 6，支持 Markdown 实时预览、源码对照、只读预览与源码模式，带标题大纲、表格/图片复制缩放与多视图编辑组；支持 JSON 结构大纲分级折叠及常见代码语法高亮。
- **本地 Draw.io 图表 & 多格式预览**：内置 **draw.io 本地画布**（`Ctrl+V` 粘贴多图、文字标注、颜色收藏、导出 PNG/SVG、读写标准 `.drawio` XML）并支持内置在线 draw.io；同工作台支持 HTML、图片、PDF、DOCX、XLSX、PPTX 预览。
- **内置浏览器与选区翻译**：支持多标签、历史、收藏、标签组保存与独立配置的选区翻译。

[功能指南](docs/features.md) · [阅读器与书架说明](docs/guides/小说与漫画阅读器.md)

### 3. 开发、运维与本地运行工具

- **Git 客户端**：工作区变更树、逐行/块差异查看、暂存与提交（支持 Amend / Sign-off）、历史分支图与拉取/推送同步。
- **启动面板 & 快速启动**：统一管理项目服务配置、启停、批量操作、端口与就绪检查、沉浸式高亮日志；快速启动直达常用应用、目录与网页。
- **SSH/SFTP & 数据库**：内置远程服务器 SSH 终端与 SFTP 文件上传下载；数据库面板支持连接管理、表结构浏览、SQL 查询与 AI 查询任务。
- **任务看板 & 剪贴板历史**：项目级任务清单与依赖管理、全局剪贴板文字与图片历史回溯。

[典型工作流](docs/workflows.md) · [能力与边界](docs/features.md)

---

## 🚀 开始使用 / Getting Started

### 方式一：下载 Windows x64 便携版（推荐）

- 前往 [GitHub Releases](https://github.com/lijieyu233/kirakira/releases) 下载 [MyIDE-0.8.5-preview.1-win-x64.zip](https://github.com/lijieyu233/kirakira/releases/download/v0.8.5-preview.1/MyIDE-0.8.5-preview.1-win-x64.zip)，完整解压后运行目录中的 `MyIDE.exe`（无需安装 Node.js；预发布版验收与已知问题见 [预发布验收记录](docs/release-preview.md)）。

### 方式二：从源码运行

需要 Windows、Git 和 Node.js 24：

~~~powershell
git clone --branch dev https://github.com/lijieyu233/kirakira.git
cd kirakira
npm ci
npm start
~~~

- 也可双击根目录 `MyIDE.bat` 一键启动；详细指引与常见问题见 [下载与首次使用](docs/getting-started.md)。
- **本地编辑、桌宠、壁纸与书架阅读均无需配置 AI**；模型服务、翻译、SSH 和数据库连接按需配置。

## 📌 当前定位与边界

KiraKira（MyIDE）基于 **Electron**、JavaScript 与 **CodeMirror 6** 构建，当前持续在 `dev` 分支开发，主要验证平台为 **Windows**。它定位为融合二次元沉浸陪伴与工程效率的本地工作台，尚未提供完整语言服务（LSP）、调试器或成熟 IDE 的第三方扩展生态。

工作台 AI 工具仅供应用内助手调用，目前未发布独立公共 HTTP API 或 MCP 服务；启用远程模型、翻译、在线网页、SSH 或数据库服务时相关请求会联网。版本验证范围和已知问题见 [预发布验收记录](docs/release-preview.md)。

## 🤝 参与项目

[用户文档](docs/README.md) · [在线文档站](https://lijieyu233.github.io/kirakira/) · [反馈问题](https://github.com/lijieyu233/kirakira/issues) · [架构与扩展](docs/architecture.md)

项目代码采用 [MIT License](LICENSE)。第三方依赖及随包资源遵循各自许可证。
