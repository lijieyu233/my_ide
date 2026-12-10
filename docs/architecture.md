# KiraKira 架构与扩展

KiraKira 基于 Electron 33 构建，采用「主进程系统与后台服务 + 受控 Preload IPC 桥接 + 模块化渲染层」三层结构；文件与项目状态保留在用户本地目录。

## 1. 主进程目录结构（`src/main/` 15 个子目录）

主入口为 [`main.js`](../main.js)，系统与领域能力拆分在 [`src/main/`](../src/main) 下的 15 个子目录中：

| 目录 | 核心职责 |
| --- | --- |
| `ai/` | 通用 AI 对话流（`ai-service`）、工具契约与执行校验（`ai-tool-contract` / `ai-tool-execution`）、权限策略与审批窗（`ai-permission-store` / `ai-permission-bridge` / `ai-approval-ui`）、运行账本与多宿主路由（`ai-runs` / `ai-owner-router`）、历史目录与工作台后端工具适配 |
| `antigravity/` | ACP 传输与 CLI 运行时（`acp-transport` / `agy-runtime`）、CLI 对话服务与后台监听（`ai-antigravity` / `antigravity-cli-watcher`）、共享宿主守护（`antigravity-shared-host` / `antigravity-host-daemon`）、本地回环 MCP（`antigravity-project-mcp`）与桌面端实时跟看桥接（`antigravity-desktop-reader` / `antigravity-desktop-bridge`） |
| `app/` | 单实例锁协调（`app-instance`）与主窗口显示切换（`window-toggle`） |
| `browser/` | `WebContentsView` 多标签视图管理、内置代理、B 站字幕提取（`browser-subtitles`）、页面正文与框架读取、截图/上传/深色模式/右键菜单及 HTML 隔离预览（`html-preview`） |
| `clipboard/` | 剪贴板历史存储（`clipboard-store` / `clipboard-ipc`）、外链图片拉取与腾讯云 COS 图床上传（`cos-upload`） |
| `codex/` | Codex `app-server` JSON-RPC 与运行时（`codex-rpc` / `codex-runtime` / `ai-codex`）、共享宿主与桌面状态桥接（`codex-shared-host` / `codex-desktop-state`）、账号/权限/提问与媒体处理 |
| `db/` | 数据库服务（`db-service`，支持 SQLite / MySQL / PostgreSQL）与异步查询 Worker 作业管理（`ai-query-jobs` / `ai-query-worker`） |
| `dsh/` | DeepSeek Harness 原生协议接入（`dsh-native` / `ai-dsh` / `ai-dsh-rpc`）、运行时与实时会话旁听（`dsh-session-watch`） |
| `files/` | 原子文件读写与编码检测（`file-write` / `file-read` / `text-format`）、可恢复复制/移动/创建/删除流水（`path-jobs` / `path-worker`）、天锐绿盾原地解密（`shield-decrypt`）及 Windows 文件占用/资源管理器句柄解锁（`file-locks`） |
| `git/` | 原生 Git 进程包装与并发队列（`git-native` / `git-service` / `git-queue` / `git-worker`）、Hunk 部分暂存（`git-hunks`）、行级差异与 `.gitignore` 管理 |
| `launch/` | 服务进程生命周期管理、端口/业务就绪检查与退出保留控制（`launch-service` / `launch-readiness` / `launch-exit`），以及独立的快速启动配置与启动器（`quick-launch-service` / `quick-launch-app`） |
| `reader/` | 书架多书库扫描、封面提取与导入（`reader-workspace`）、EPUB/CBZ/TXT 解析服务与 Worker（`reader-service` / `reader-worker`）及阅读笔记/摘录存储（`reader-notes`） |
| `remote/` | SSH 终端与 SFTP 传输服务（`remote-service` / `remote-fs` / `remote-ops` / `remote-local` / `remote-ipc`） |
| `search/` | 项目级全文检索服务（`search-service`） |
| `study/` | 学习工作台独立无边框置顶副屏窗口管理（`study-popout` / `study-popout-preload`） |

## 2. 渲染层核心分层（`renderer/`）

- **三大工作空间状态机（`renderer/app.js`）**：统一协调 `dev`（开发空间）、`study`（独立学习空间）与 `bookshelf`（独立书架空间）的状态隔离、项目快照切换、顶部/左侧自动收起边缘热区与视图调度。
- **AI 面板与工作台分模块适配器**：
  - `renderer/ai-panel.js` 统筹 6 种执行模式切换、对话渲染（含 Mermaid/ELK）、输入队列、会话历史与权限弹层。
  - `renderer/ai-workbench.js` 提供快照指纹校验（`AiWorkbench.observe` / `guard` / `dispatch`）与异步任务队列；各模块适配器拆分在 `ai-workbench-{ai,data,editor,reader,services,settings,study}.js` 中；设置统一走 `ai-settings-registry.js` 注册表；工具 schema 由 `ai-workbench-tools.js` 与 `ai-{project,browser,ssh,launch}-tools.js` 前后端共享。
- **编辑、学习与阅读渲染层**：
  - 编辑与预览：`code-editor.js`（CodeMirror 6）、`md-editor.js` / `md-export.js` / `md-paste-image.js` / `markdown-images.js`、`outline.js`、`editor-panes.js`、`drawio-editor.js` 与 `drawio-canvas*.js`。
  - 学习与书架：`study.js` + `study-popout.js`、`bookshelf.js` + `reader.js` + `reader-notes.js`。
  - 浏览器、视觉与陪伴：`browser.js` + `browser-tabs.js` + `translate.js`、`theme.js`、`motion.js`、`pet.js`。

## 3. 多窗口与视图模型

| 窗口 / 视图 | 载体与职责 |
| --- | --- |
| **主窗口** | 单实例 `BrowserWindow` 加载 [`renderer/index.html`](../renderer/index.html)，承载三大工作空间、编辑区与各侧栏面板 |
| **内置浏览器与 B 站小窗** | 主进程通过 `WebContentsView`（`src/main/browser/browser-tab-views.js`）托管真实网页标签，并在学习空间按边界挂载或释放 B 站小窗视图 |
| **学习置顶浮窗（`study-popout`）** | `src/main/study/study-popout.js` 创建的独立无边框播放窗口（加载 `renderer/study-popout.html`），支持将主窗 `WebContentsView` 无缝迁移至副屏并同步播放进度与主题变量 |
| **AI 独立审批窗（`ai-approval`）** | `src/main/ai/ai-approval-ui.js` 管理的独立审批窗口（加载 `renderer/ai-approval.html`），避免渲染层状态伪造审批结果 |

## 4. 插件与扩展机制

- **文件渲染器插件**：在根目录 [`plugins/`](../plugins) 放置 `.js` 文件即可通过 `api.registerRenderer(exts, fn)` 扩展文件预览格式，开发模式下支持目录变更热重载（`plugins:changed`）。详见 [插件开发指南](../plugins/README.md)。
- **AI 工具与设置扩展**：新增配置项只需在 `renderer/ai-workbench-settings.js` 调用 `SettingKeys.register(...)`；新增 AI 工具须同步更新前端/主进程工具契约、权限与归属校验、渲染适配及单元测试。

源码协作约定见 [`AGENTS.md`](../AGENTS.md)，检查与发布流程见 [开发与发布](development.md)。
