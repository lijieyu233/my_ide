<div align="center">
  <img src="build/icon.png" alt="KiraKira 星芒 K 徽标" width="96" class="brand-logo" />
  <h1>✨ KiraKira（闪闪发光的工作台）</h1>
  <p><strong>二次元友好 × AI 驱动的本地全能工作台 · Anime-Friendly, AI-Powered Local Workspace for Windows</strong></p>
  <p>把开发空间、独立学习空间、独立书架空间与 6 种 AI 执行模式、桌面宠物陪伴、22 套视觉主题、内置浏览器、Markdown / Draw.io、Git、SSH/SFTP 及数据库放进同一个本地工作现场。</p>
  <p class="brand-badges">
    <a href="https://github.com/lijieyu233/kirakira/releases"><img src="https://img.shields.io/badge/Platform-Windows%20x64-0078D6?style=flat-square&logo=windows" alt="Windows x64" /></a>
    <a href="https://github.com/lijieyu233/kirakira"><img src="https://img.shields.io/badge/Electron-33-47848F?style=flat-square&logo=electron" alt="Electron 33" /></a>
    <a href="https://github.com/lijieyu233/kirakira/blob/dev/LICENSE"><img src="https://img.shields.io/badge/License-MIT-green?style=flat-square" alt="MIT License" /></a>
    <a href="https://github.com/lijieyu233/kirakira/stargazers"><img src="https://img.shields.io/github/stars/lijieyu233/kirakira?style=flat-square&color=f59e0b" alt="GitHub Stars" /></a>
    <a href="https://github.com/lijieyu233/kirakira/releases"><img src="https://img.shields.io/github/v/release/lijieyu233/kirakira?include_prereleases&style=flat-square&color=e11d48" alt="GitHub Release" /></a>
  </p>
</div>

[下载与启动](docs/getting-started.md) · [典型工作流](docs/workflows.md) · [完整能力](docs/features.md) · [AI 使用指南](docs/ai-guide.md) · [文档导航](docs/README.md) · [在线文档站](https://lijieyu233.github.io/kirakira/)

## 为什么做 KiraKira

日常做开发、整理资料或追技术课，往往要在编辑器、浏览器/B 站视频、Git、终端、数据库和文档阅读器之间来回切换——既打断心流，又要在向 AI 提问时反复复制片段和报错。

**KiraKira（闪闪发光的工作台）** 是一个 **Local-First（本地优先）的 Windows 桌面工作台**：文件留在你的本机目录中，既提供三大隔离的工作空间、桌面宠物陪伴、22 套视觉主题与 ACG 友好的学习/阅读体验，又把多引擎 AI 助手直接接入工作台上下文，在清晰的权限边界内协助编辑、查图、看视频、调试与运维。

> **兼容性标识说明**：本工程对外品牌统一为 **KiraKira**；为保留既有用户配置与脚本兼容，内部仍沿用部分历史标识，包括 `package.json` 中的 `"name": "my-ide"`、本机数据目录 `%APPDATA%\my-ide` 与 `~/.myide/`、预加载桥接对象 `window.myIDE` 及快捷启动脚本 [`MyIDE.bat`](MyIDE.bat)。

---

## ✨ 三大独立工作空间与沉浸陪伴

### 1. 开发空间（项目工作台）

- 面向代码仓库与项目文档的常规工作区，保留多项目切换与各自打开标签、侧栏状态与后台运行归属。
- 搭配 CodeMirror 6 代码编辑、结构大纲、Git 提交与日志、服务进程启动面板、SSH/SFTP、数据库与内置浏览器完成完整开发闭环。

### 2. 独立学习空间（视频、字幕大纲与 AI 笔记）

- 拥有与开发空间隔离的项目清单与上下文状态，顶部标注「学习空间」徽章，支持随时一键返回开发空间。
- 左侧采用 **`[视频 | 字幕 | 大纲 | 文件]` 4 Tab** 结构，支持 **B 站视频联动**（BV 号/链接同步、内置浏览器登录态复用、CC/AI 字幕提取）与本地视频播放（可导入 `.srt / .vtt / JSON` 字幕）。
- 提供**小窗停靠、中栏分屏与独立置顶浮窗**三种播放形态（`F` 放大、`Esc` 缩回），支持时间戳速记、截图落盘（`assets/` / `.study/frames/`）、前置绑定（`study.videos`）及「问这一段 / AI 产出」（生成总结、大纲 JSON、`.drawio` 知识图或交互演示 HTML）。

### 3. 独立书架空间（多格式阅读与摘录）

- 独立管理本地书库与多库切换，支持 **TXT、EPUB、CBZ 漫画、PDF、MD** 五种格式，支持拖入导入与杂项 TXT 自动过滤。
- 提供**真实封面懒加载**、网格/列表双视图、**自定义书单**、置顶、阅读进度状态筛选与书签；支持按书保存独立**阅读笔记与原文摘录**（含摘录附属想法与章节总结，不修改原书文件）。

### 4. 桌面宠物陪伴、22 套主题与专注边框

- **4 套内置桌宠 + 7 槽位自定义**：内置**星音**（Pico 吉他少女）、**奶油星喵**、**阿比盖尔**（各 6 态透明 WebP）与**灵格**（线性 SVG）；支持单图/GIF 或多图按文件名自动归入 `idle / happy / think / approval / error / sleep / blink` 7 槽位，支持 36–160px 缩放、贴边半隐、25 分钟番茄钟及 AI 思考/审批/报错/Git 庆祝联动。
- **22 套主题 + 壁纸 + 三档动效**：内置 Codex、反重力深色，以及软弹果冻、构成主义、印象派、复古像素、波普艺术、原子朋克、赛博朋克 7 大视觉风格家族共 22 套明暗双系主题，支持自定义 19 项配色变量与窗口背景壁纸（含 6 套内置渐变）；支持**标准 / 精简 / 关闭**三档动效。
- **顶栏/左栏图钉自动收起**：顶部栏与左侧工具条支持图钉切换自动收起，鼠标悬停窗口边缘呼出，释放更大内容画布。

---

## 🛠️ 核心 AI 协作与开发运维全套工具

### 1. 六种 AI 执行模式与本地上下文联动

| 执行模式 | 接入方式 | 核心特点 |
| --- | --- | --- |
| 普通助手 | OpenAI 兼容 API | 自定义 Base URL、模型与 API Key，直连应用内工作台工具 |
| DeepSeek Harness（DSH） | 本机 DSH 原生连接 | 保留宿主原生会话、队列插队与后台旁听预览 |
| Codex（原生连接） | 本机 `app-server` 桌面联动 | 复用本机 Codex 登录态、线程归档与原生审批流 |
| Codex（CLI） | 后台常驻 Codex CLI | 独立 CLI 会话与进程生命周期管理 |
| Antigravity（CLI） | 本机 Antigravity CLI 双向会话 | 接入项目树与学习工作台本地回环 MCP，支持后台续跑 |
| Antigravity（桌面端） | 本地桌面端实时跟看 | 实时读取桌面端对话流、产物文档与操作事件 |

- AI 面板支持 `@` 引用文件、选区、标签页、Git 变更与剪贴板历史，支持 Mermaid/ELK 图表自动渲染与通用四档工具权限控制。详阅 [AI 使用指南](docs/ai-guide.md) 与 [AI 工具接口](docs/ai-api.md)。

### 2. 文档、图表与内置浏览器

- **CodeMirror 6 与 Markdown 四模式**：支持源码、实时预览、只读预览、源码对照四种模式（`liveTheme` 与阅读排版同源），集成 Mermaid/ELK 渲染、JSON 结构大纲分级折叠与多格式预览（HTML 隔离预览、PDF、DOCX、XLSX、PPTX、图片）。
- **本地 + 在线 Draw.io**：内置本地图文画布（`Ctrl+V` 贴图、标注、颜色收藏、导出 PNG/SVG）与在线 Draw.io 模式，直接读写标准 `.drawio` XML。
- **Edge 式纵向图标栏内置浏览器**：支持多标签管理、纵向标签栏、**播放标签页喇叭指示与一键静音**、历史、收藏、标签组保存、独立代理配置与选区翻译。

### 3. 开发、运维与 Windows 效率工具

- **Git 提交与历史**：PyCharm 式左栏变更树、逐行/块（Hunk）差异预览、Amend / Sign-off 提交、分支管理、日志分支图与推拉同步。
- **SSH/SFTP 与数据库**：内置 SSH 终端与 SFTP 文件浏览/传输；数据库面板支持 **MySQL、PostgreSQL 与 SQLite** 连接、表结构浏览、SQL 查询与异步导出。
- **启动面板、快捷入口与 Windows 工具**：服务进程启动面板（批量启停、端口与就绪检查、后台保留、日志高亮）；独立快速启动面板（应用/目录/网页分组）；全局文字/图片剪贴板历史；**Windows 天锐绿盾透明加密原地解密**与**文件占用检测/资源管理器窗口句柄解锁**；渲染器插件支持热重载。

[典型工作流](docs/workflows.md) · [完整能力与边界](docs/features.md)

---

## 🚀 开始使用

### 方式一：下载 Windows x64 便携版

前往 [GitHub Releases](https://github.com/lijieyu233/kirakira/releases) 下载 `KiraKira-0.8.5-preview.1.exe`（Windows x64 便携单文件），放入可写目录直接运行（无需安装 Node.js）。项目所需的 Git、语言运行时及远程服务需自行准备。

### 方式二：从源码运行

需要 Windows、Git 与 Node.js（建议 Node.js 24）：

~~~powershell
git clone --branch dev https://github.com/lijieyu233/kirakira.git
cd kirakira
npm ci
npm start
~~~

也可直接双击根目录的 [`MyIDE.bat`](MyIDE.bat)（会在缺少 Electron 时使用国内镜像自动安装依赖，并清除 `ELECTRON_RUN_AS_NODE` 后启动）。详细指引与本机目录说明见 [下载与首次使用](docs/getting-started.md)。

## 📌 当前定位与边界

KiraKira 基于 **Electron 33**、JavaScript 与 **CodeMirror 6** 构建，持续在 `dev` 分支迭代，主要验证平台为 **Windows**。它聚焦本地项目协作、文档图表、学习阅读与开发运维效率，目前未内置完整的语言服务器（LSP）、断点调试器或第三方完整 IDE 扩展市场。

应用内工作台工具由内置 AI 助手在授权与快照校验下调用；其中 **Antigravity（CLI）** 会按单次会话开启受 Bearer Token 保护的本地回环 MCP（`127.0.0.1`），用于暴露受限的项目目录与学习工作台工具，并未对外开放公共无鉴权服务。

## 🤝 参与与延伸资料

[文档导航](docs/README.md) · [开发与测试](docs/development.md) · [架构与扩展](docs/architecture.md) · [插件指南](plugins/README.md) · [在线文档站](https://lijieyu233.github.io/kirakira/) · [问题反馈](https://github.com/lijieyu233/kirakira/issues)

项目代码采用 [MIT License](LICENSE) 开源。第三方依赖及随包资源遵循各自许可证。
