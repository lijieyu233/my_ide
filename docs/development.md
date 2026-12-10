# KiraKira 开发与发布

本文档说明仓库分支分工、检查与测试脚本体系、Windows 打包规范以及公开文档站的构建维护方式。

## 1. 分支职责

- **`dev`**：日常集成与默认展示分支，所有常规开发、文档重写与功能验证均在此分支推进，并配置了 GitHub Pages 文档自动部署。
- **`main`**：保留既有基线状态及其独有提交，不以强推覆盖。
- **Release 构建**：从经过完整验证的提交打包并发布 Windows 便携产物；仓库版本号相同不代表每次 `dev` 提交均已发版。

## 2. 日常检查与测试命令

所有脚本定义在 [`package.json`](../package.json)，核心分组如下：

| 类别 | 命令 | 覆盖范围与说明 |
| --- | --- | --- |
| 语法与损坏哨兵 | `npm run check:js` | 扫描 `main.js`、`preload.js`、`src/main/`、`renderer/`、`plugins/` 的 JS 语法，并检测天锐绿盾 `%TSD` 密文、`U+FFFD` 坏字节与空 CSS |
| 文档站构建与校验 | `npm run build:docs` / `npm run test:docs` | 生成 `build/docs-site/`，校验所有本地链接、HTML 元数据、唯一标题/描述、表格列数与 `docs/ai-api.md` 工具 schema |
| 全套单元测试 | `npm test` | 串行执行 `check:js` 及 `test:reader`、`test:layout`、`test:tool-strip`、`test:icons`、`test:motion`、`test:browser`、`test:startup`、`test:remote`、`test:md-shortcuts`、`test:md-image-move`、`test:md-images`、`test:git`、`test:search`、`test:dom`、`test:pet`、`test:outline-keyboard`、`test:preview`、`test:tree-search`、`test:package`、`test:files`、`test:text`、`test:paths`、`test:create`、`test:copy`、`test:delete`、`test:hunks`、`test:status`、`test:ai`（含 `test:antigravity`、`test:workbench`）、`test:projects`、`test:session`、`test:quick-launch`、`test:launch`、`test:project-discovery` |
| 学习与 AI 专项 | `node tests/ai-panel-runs.test.js`、`node tests/study.test.js`、`node tests/study-space.test.js` | 验证 AI 多引擎运行/规则注入、学习工作台与独立学习空间逻辑 |
| Electron 无头走查 | `npm run check:md`、`npm run check:launch`、`npm run check:workbench`、`npm run check:reader`、`npm run check:ai-antigravity`、`npm run check:ai-codex` 等 | 通过 `scripts/run-electron-check.js`（自动清除 `ELECTRON_RUN_AS_NODE` 并附带 `--disable-gpu --no-sandbox`）或直接拉起无头 Electron 验证真实窗口与 IPC |
| 本机环境排查 | `npm run git:doctor` / `npm run shield` | 排查本机 Git 凭据/跟踪引用异常；调用 `OcularDecrypt.exe` 原地解密绿盾密文 |

> **运行 Electron 真实窗口检查前注意**：如当前终端注入了 `ELECTRON_RUN_AS_NODE=1`，非包装命令需先执行 `Remove-Item env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue`。所有自检脚本默认使用 headless 隔离配置，避免占用用户真实 `%APPDATA%\my-ide` 数据或弹出抢焦点窗口。

## 3. Windows 便携包构建与发布检查

[`package.json`](../package.json) 的 `build` 配置使用 `electron-builder` 输出 Windows x64 便携单文件：

- **产物命名**：`dist/KiraKira-${version}.exe`（`productName: "KiraKira"`，图标使用 [`build/icon.png`](../build/icon.png) 与 [`build/icon.ico`](../build/icon.ico)）。
- **打包后自动钩子**：`afterPack` 执行 `scripts/check-package.js`，检查资源完整性。

~~~powershell
npm run build
npm run check:package
npm run check:packaged
~~~

发布前清单一并核对：`npm test` 与 `npm run test:docs` 全部通过、`dist/KiraKira-*.exe` 经实际启动核验、保留 [`LICENSE`](../LICENSE) 与第三方组件许可证，并同步更新 Release 说明与校验信息。

## 4. 公开文档站与白名单维护

- [`scripts/build-docs.js`](../scripts/build-docs.js) 显式维护公开页面白名单 `pages`（仅将核心用户与开发者文档编译输出至 `build/docs-site/`），并自动复制 `build/icon.png`、`docs/site.css` 及 `docs/images/` 下现存图片（若存在）。
- [`tests/docs-site.test.js`](../tests/docs-site.test.js) 验证所有白名单页面与源码文档的相对路径无死链、JSON-LD 元数据为 `KiraKira`、首页关键字与结构约束满足要求，且 `docs/ai-api.md` 中的所有 `~~~json` 示例均通过 `AiWorkbenchTools.validateCall` 校验。
- 向公开站点增删文档时，务必同步更新 `scripts/build-docs.js` 的 `pages` 列表与 `tests/docs-site.test.js`，并运行 `npm run test:docs` 验证。

协作规范见 [`AGENTS.md`](../AGENTS.md)，界面设计约束见 [UI 设计规范](UI设计规范.md)。
