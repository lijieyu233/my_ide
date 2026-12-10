# 下载与首次使用 KiraKira

KiraKira 提供免 Node.js 的 Windows x64 便携版，也支持从源码直接运行。本地编辑、桌宠、壁纸、学习空间与书架阅读均可在未配置 AI 的情况下离线使用。

## 方式一：运行 Windows 便携版

1. 打开 [GitHub Releases](https://github.com/lijieyu233/kirakira/releases)，下载标为 Windows x64 的便携版可执行文件（如 `KiraKira-0.8.5-preview.1.exe`）。请勿把 `Source code` 压缩包当作可运行安装包。
2. 将可执行文件放入普通可写目录后直接双击运行，无需安装 Node.js 或 npm。
3. 首次运行未签名的开发/预览构建时，系统可能弹出发布者提示；请先核对 Release 来源与校验信息，再决定放行。项目需要用到的 Git、语言运行时或数据库/SSH 服务端需自行在系统中准备。

## 方式二：从源码运行

准备 Windows、Git 与 Node.js（建议 Node.js 24）：

~~~powershell
git clone --branch dev https://github.com/lijieyu233/kirakira.git
cd kirakira
npm ci
npm start
~~~

也可直接双击根目录的 [`MyIDE.bat`](../MyIDE.bat)。脚本会自动检查 Node.js、在缺少 `node_modules/electron/dist/electron.exe` 时使用国内镜像安装依赖、清除可能干扰启动的 `ELECTRON_RUN_AS_NODE` 环境变量，并拉起应用。

## 首次使用引导

1. **打开项目与切换三大空间**：
   - 在开发空间按 `Ctrl+O` 或点击顶栏打开项目文件夹（`Ctrl+P` 快速打开文件，`Ctrl+Shift+F` 全局搜索）。
   - 点击左侧工具条的「学习工作台」图标进入独立**学习空间**（支持导入专题视频或关联 B 站视频，并保留独立项目清单）。
   - 点击左侧工具条的「书架」图标进入独立**书架空间**（导入本地书库目录，按书管理阅读进度与笔记）。
2. **选择主题与桌面宠物**：
   - 点击顶栏主题按钮切换 **22 套内置主题**（含 7 大视觉风格家族与明暗双系）或创建自定义配色；状态栏右下角支持导入壁纸及调节透明度。
   - 在「设置」中开启并挑选 4 套内置桌宠之一，或拖入自定义图片/GIF 角色包；顶栏与左侧工具条右侧/底部的图钉按钮可开启边缘自动收起。
3. **按需配置 AI 执行模式**：
   - 打开「设置 → AI 助手」，在 **普通助手（OpenAI 兼容）、DeepSeek Harness（DSH）、Codex（原生连接 / CLI）、Antigravity（CLI / 桌面端）** 6 种模式中按本机环境配置并启用对应接入方式。
   - 选区翻译在「设置 → 翻译」独立维护服务商、模型、目标语言与 API Key。

## 本地配置与数据目录（兼容性说明）

为保持既有配置平滑迁移，KiraKira 在本机仍沿用以下历史内部路径与标识：

| 路径 / 标识 | 实际用途 |
| --- | --- |
| `%APPDATA%\my-ide` | Electron `userData` 主目录（Chromium profile、本地状态 `my-ide-state.json`、`antigravity` 运行数据等） |
| `~/.myide/` | 本机配置兜底镜像目录（`settings.json`、`ai-permissions.json`、`ai-history/`） |
| `%LOCALAPPDATA%\MyIDE\` | 共享宿主进程状态目录（如 `antigravity-cli`、`codex-shared` 等运行状态） |
| `package.json` `name: "my-ide"` / `window.myIDE` / `MyIDE.bat` | 工程包名、渲染层受控预加载桥接对象与快捷启动脚本 |

## 常见问题

**没有配置 AI 能使用其他功能吗？**

可以。文档编辑、Markdown/Draw.io、Git、启动面板、SSH/SFTP、数据库、学习视频播放器与书架阅读器均不强制依赖 AI 服务；仅 AI 对话与翻译按需联网。

**为什么部分 Git 操作提示不可用？**

请确认本机已安装系统 `git` 并处于正确分支；未保存修改、合并冲突、凭据未配置或网络代理异常也会阻止同步操作，可在仓库根目录执行 `npm run git:doctor` 排查本机 Git 环境。

**Electron 启动时没有弹出窗口或报 `app.setPath` 错误？**

某些终端或外部代理工具会注入 `ELECTRON_RUN_AS_NODE=1`，导致 Electron 退化为纯 Node 进程。在 PowerShell 中先清除该变量再启动：

~~~powershell
Remove-Item env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
npm start
~~~

**Windows 天锐绿盾环境下文件乱码或无法读取怎么办？**

工作区根目录提供了 `npm run shield`（调用 `OcularDecrypt.exe` 原地解密），同时文件树右键菜单支持对指定文件或目录触发绿盾解密与文件占用句柄检测/解锁。

**如何反馈问题？**

前往 [GitHub Issues](https://github.com/lijieyu233/kirakira/issues) 附上操作系统版本、应用版本或提交哈希、最小复现步骤、预期与实际结果及脱敏后的日志。

[文档导航](README.md) · [典型工作流](workflows.md)
