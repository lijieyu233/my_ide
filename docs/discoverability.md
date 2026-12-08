# GitHub 可发现性维护

目标是让读者、搜索引擎和检索型 AI 准确识别 KiraKira（MyIDE）用途，找到功能证据与运行方法。索引、排名和 AI 引用不由项目控制，不保证本轮修改立即带来结果。

## 本轮升级记录（2026-12-08：二次元/动漫方向可发现性）

- [x] 将 GitHub 仓库重命名为 `lijieyu233/kirakira`（`https://github.com/lijieyu233/kirakira`），并同步更新文档站主页 `https://lijieyu233.github.io/kirakira/`、仓库引用与 `origin` 远端地址。
- [x] 更新 GitHub About：`✨ KiraKira (MyIDE) — 二次元友好 × AI 驱动的本地全能工作台 | 桌面宠物陪伴 · B站小窗学习/字幕大纲 · CBZ漫画/EPUB轻小说书架 · Markdown/Draw.io/代码/Git/SSH/DB | Anime-friendly AI local workspace for Windows`。
- [x] 精确更新 20 个 GitHub Topics：`anime`, `acg`, `otaku`, `desktop-pet`, `bilibili`, `manga-reader`, `comic-reader`, `cbz-reader`, `kirakira`, `ai-agent`, `ai-assistant`, `ai-workbench`, `markdown-editor`, `code-editor`, `electron`, `windows`, `desktop-app`, `epub-reader`, `git-client`, `local-first`（全部对应已落地能力，不使用未实现功能或隐藏关键词）。
- [x] 升级 [README](../README.md)：顶部增加星芒 K 徽标（`build/icon.png`）、**✨ KiraKira（闪闪发光的工作台 / MyIDE）** 标题与 Shields.io 徽章，新增独立的「二次元 & 沉浸陪伴体验」板块（桌面宠物陪伴、自定义壁纸与 22 套主题外观、B 站小窗学习/剧场放大/字幕大纲/多视频笔记绑定、CBZ 漫画与 EPUB/TXT 轻小说书架），并更新多引擎 AI 协作（OpenAI 兼容 / Antigravity / Codex / DSH）、Draw.io/Mermaid 与开发工具能力说明。
- [x] 更新 [package.json](../package.json) 的 `description` 与 `keywords`（保留 `name`、`productName`、`appId` 不变，避免影响用户数据目录及既有测试）。
- [x] 更新 [docs 构建脚本](../scripts/build-docs.js) 与 [站点样式](site.css)：为首页补充 KiraKira 副名称（保留 `schema.name === 'MyIDE'`）与 `build/icon.png` 静态站点映射，确保 GitHub Pages 与 `test:docs` 一致通过。

## 先前交付检查表（2026-10-22）

- [x] 中英文 README 以 AI 协作、本地项目资料和开发工具的完整工作流介绍产品。
- [x] 首页提供隔离项目实机截图、源码启动、开发版状态、功能范围和问题入口。
- [x] 增加文档导航、快速开始、功能说明、AI 工具指南与发布流程。
- [x] 删除首页旧 v0.3.0 功能标题与未经本轮复核的固定内存倍数宣传。
- [x] 区分应用内 AI 工具与公共 HTTP/MCP 服务。
- [x] 更新 About、Topics、主页和默认展示分支，并回读确认。
- [x] 验证新增文档链接、工具示例及图片在默认分支可访问。
- [x] 维护者确定 MIT 许可，LICENSE、npm 元数据与发行包保留声明。
- [x] Windows x64 预发布包已上传；v0.8.5-preview.1 标签对应 72df138，明确已知问题，不伪装稳定版。
- [x] 新增 AI 配置、工作流、架构、贡献、安全报告与问题模板。
- [x] 从用户指南生成 13 页静态文档站，含 canonical、双语入口、结构化信息和 sitemap。
- [x] GitHub Pages 部署成功并核对线上页面，主页改为实际站点。

## 当前 GitHub 配置（2026-12-08 更新）

- 仓库：`lijieyu233/kirakira`（原 `lijieyu233/my_ide`）；默认分支：`dev`；`main` 保留在 `fa044b96029c943299ef5e125dd987a158bd5ea2`，未强推或合并历史分叉。
- About：`✨ KiraKira (MyIDE) — 二次元友好 × AI 驱动的本地全能工作台 | 桌面宠物陪伴 · B站小窗学习/字幕大纲 · CBZ漫画/EPUB轻小说书架 · Markdown/Draw.io/代码/Git/SSH/DB | Anime-friendly AI local workspace for Windows`
- 主页：[公开文档站](https://lijieyu233.github.io/kirakira/)
- Topics（20 个）：`anime`、`acg`、`otaku`、`desktop-pet`、`bilibili`、`manga-reader`、`comic-reader`、`cbz-reader`、`kirakira`、`ai-agent`、`ai-assistant`、`ai-workbench`、`markdown-editor`、`code-editor`、`electron`、`windows`、`desktop-app`、`epub-reader`、`git-client`、`local-first`

### 历史 GitHub 配置基线（2026-10-22）

- About：AI-powered local workspace for Windows: AI assistants, Markdown and code, Git, browser, SSH/SFTP and databases. AI 驱动的本地工作台。
- 主页：[公开文档站](https://lijieyu233.github.io/my_ide/)，中英文首页、文档导航、sitemap 和实机主图已通过 HTTP 200 核对。
- Topics：markdown-editor、ai-assistant、code-editor、electron、windows、codemirror、git-client、desktop-app、epub-reader、ssh-client、database-client。
- 已回读 GitHub 配置；默认分支中该轮 10 个文档、图片与元数据文件的 Git blob SHA 与本地提交 d1f9166 一致。

## 2026-10-22 内容重构

首页按产品定位与核心工作流组织：AI 协作、本地文档和项目管理、开发与运行工具。SSH/SFTP、数据库、任务、启动与 Git 的用途放回核心介绍；同文档分屏、图片尺寸等归入编辑模块的操作细节，不再与核心方向并列。主图改为项目目录、编辑区与 AI 助手的整体工作台实机画面。

文档站直接读取同一份 Markdown，只发布明确白名单的用户指南；历史开发资料链接到源码，避免公开另一套重复和过期文本。

已启用 GitHub 私密漏洞报告，问题和贡献模板不要求上传秘密。文档站部署记录：[GitHub Actions](https://github.com/lijieyu233/kirakira/actions/workflows/docs.yml)。本轮产物验证与局限见[预发布记录](release-preview.md)。

公开附件 MyIDE-0.8.5-preview.1-win-x64.zip 为 187737493 字节；GitHub 返回的 SHA256 与本地 527c4fd24fce2225b065d18ebc46e012e851b68d83ee76bc5a137b30c2d360a9 一致。SHA256SUMS.txt 同样完成远端大小与摘要核对。[实际 Release](https://github.com/lijieyu233/kirakira/releases/tag/v0.8.5-preview.1)已公开且标记 prerelease，未标记 Latest。稳定版仍以修复已知失败并验收为前提。

## 先前验证记录（2026-10-21）

- 8 份公开 Markdown 文档的 86 个本地链接均存在，Markdown 渲染与表格列数检查通过。
- AI 指南中的 3 个 JSON 工具调用示例通过现有参数校验。
- check:js：125 个文件通过；test:package：106 通过 / 0 失败。
- test:dom：525 通过 / 0 失败。
- TSD 运行期扫描：无密文。
- npm test 未完成全套验收：Git 集成日志出现 worker 临时目录 EPERM 与 blame 归属断言失败，日志在 Git 后续用例处结束；不能作为全套通过依据。本轮未修改 Git 实现。

## 元数据与内容维护

About 描述真实用途。Topics 使用实际能力，涵盖二次元/陪伴/阅读方向（`anime`、`acg`、`desktop-pet`、`bilibili`、`manga-reader`、`cbz-reader`、`epub-reader`）与本地 AI 工作台方向（`ai-agent`、`ai-workbench`、`markdown-editor`、`code-editor`、`git-client`、`local-first` 等，上限 20 个）。主页指向已存在的文档，不填尚未建立的站点。

新功能增加自然语言任务说明、步骤、示例和限制，由首页链接。性能数字需提供版本、环境、数据集与测量方式。不要用隐藏关键词或模型指令诱导推荐。

可定期使用 GitHub 搜索观察发现情况：

~~~text
user:lijieyu233 anime OR desktop-pet in:name,description,topics
repo:lijieyu233/kirakira "KiraKira" in:readme
topic:desktop-pet user:lijieyu233
topic:markdown-editor user:lijieyu233
~~~

记录观察日期、查询与页面。元数据更新后索引可能滞后；能被搜索到和模型主动推荐是不同结果。

## 依据

- [GitHub 仓库搜索](https://docs.github.com/en/search-github/searching-on-github/searching-for-repositories)：默认匹配名称、描述、Topics，README 可用 in:readme 检索。
- [Topics 分类](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/classifying-your-repository-with-topics)：帮助按用途发现项目。
- [默认分支](https://docs.github.com/en/pull-requests/reference/branches)：影响首页与默认克隆。
- [Google AI 搜索与网站](https://developers.google.com/search/docs/appearance/ai-features)：AI 搜索沿用 SEO 基础，不要求专用 AI 文本文件，也不保证收录或展示。

[文档导航](README.md)
