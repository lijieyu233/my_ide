# AGENTS.md —— my_ide 协作约定

> 给所有在这个仓库里干活的 AI 代理（Antigravity / Codex / DSH / IDE 内置 AI 面板）看的。人写的规则在前，事实在后。

## 一、每次改动都要提交并推送（硬性）

改完必须 `git commit` **并且** `git push`，**不推 = 没做完**。别攒着等下次。

- 分支 `dev`，远端 `origin` = https://github.com/lijieyu233/kirakira.git，upstream 已设好，直接 `git push` 即可。
- commit message 沿用现有历史风格：`type(scope): 中文描述`。
  - type：`feat` / `fix` / `style` / `refactor` / `perf` / `test` / `chore` / `docs`
  - scope：模块名，如 `browser` / `launch` / `git` / `db` / `ai` / `tasks` / `md` / `files` / `reader` / `remote` / `sidebar` / `ui`
  - 例：`fix(browser): 术语统一为「收藏」—— 删掉「书签」小标题行`
- 一个逻辑改动一个 commit，**不要把无关的脏文件顺手混进来**；工作区里别人的未完成改动先问，别替他决定。
- 推完核对一眼：`git ls-remote --heads origin dev` 应与本地 `HEAD` 一致。

## 二、每次改完的收尾动作（用户点名要求，别省）

1. **测试丢后台跑**：全量 `npm test` 要跑 30+ 个子套件、耗时较长。用后台任务跑，先干别的（写提交信息 / 收拾现场），
   跑完再核对结果；所有断言以 **0 失败** 为底线（`test:dom` 已超过 300 组用例且持续增长，不要用旧数字硬卡）。改动局限单模块时可先跑对应 `npm run test:<模块>`，收尾再跑全量 `npm test`。
2. **改完重启 MyIDE（区分交互终端与隐藏桌面）**：用户是开着 app 看效果的，代码改完不重启他看不到。
   - 找主进程：`Get-CimInstance Win32_Process -Filter "Name LIKE '%electron%'"`，
     取 `CommandLine` 里带 `my_ide` 的**那个不带 `--type=` 的进程**（PID 每次不同）。
   - ⚠ 别误杀：DSH 自己也是 Electron（`D:\programfile\deepseek\resources\app.asar`），
     机器上还有别的 Electron 应用；只杀掉命令行里含本仓库路径的那个主进程。
   - **⚠ 禁止在非交互 / 隐藏桌面终端里拉起 GUI**：如 Antigravity 的 `run_command` 运行在无交互隐藏窗口站，直接 `Start-Process electron.exe` 会产生用户看不见的**幽灵进程并占住 MyIDE 单实例锁**。非交互环境下最多杀掉旧进程并提示用户手动重启（或双击 `MyIDE.bat`）；仅在确认处于交互式桌面终端时，按原参数重启：`node_modules\electron\dist\electron.exe --disable-gpu --no-sandbox <仓库绝对路径>`（用 `Start-Process` 独立拉起）。
3. **临时脚本 / 截图用完就删**：验证用的脚本别留在工作区，否则会被「每次改动都要提交」的规矩带进版本库。
   - 仓库根的检查产物（`check-ui-*.png`、`*-check-report.txt`、`*.log`、`.ui-check-*`）全是 gitignore 的，
     可以随手清；主进程代码已迁入 `src/main/`，根目录**只剩 10 个左右基础文件**（不含子目录）才是正常状态。
   - `.ui-check-trash/` 是 main.js / `scripts/ui-fixtures.js` 主动往里挪产物的同盘暂存区，**目录本身别删**
     （代码里有 `mkdirSync` 兜底，但它是"清产物"设计的落点）。里面的东西可以清，
     **但被 docs 引用的取证脚本要留**：先 `git grep -h -o -E '\.ui-check-trash/[A-Za-z0-9_.-]+' -- .`
     查出引用（注意文档里常省略前缀，同段出现的兄弟文件名也要一起看），再删其余。
     实测这个目录能攒到 5682 个文件 / 180 MB。

## 三、这台机器上的坑（Electron / 绿盾 / 编码）

- **绿盾透明加密与原地解密**：这台机器装了天锐绿盾 TSD 透明加密；Electron 不是受信进程，每次 `git pull` 拉取新文件或发现源码处于密文态时，运行 `npm run shield`（调用 `scripts/decrypt-shield.js` → 本机 `OcularDecrypt.exe` 原地检测并解密）。`npm run check:js` 已自带“%TSD 密文写坏 / U+FFFD / 空 CSS”损坏哨兵。
- **别用 PowerShell 的 `Set-Content` / `-replace` 改带中文的源码**：这台机器上 PS 的编码链路会把 UTF-8
  写成坏字节 —— 实测一次 `Get-Content -Raw` → `.Replace()` → `Set-Content` 就把 `renderer/browser.js`
  写坏了 179 个字符（解码后全是 U+FFFD），还混进了 CRLF。**改文件用编辑工具或 Node/Python 脚本**，
  改完 `git diff` 复核；真写坏了别硬修，直接 `git checkout -- <file>` 重来。
- **注意 `ELECTRON_RUN_AS_NODE`**：部分 AI harness（如 DSH）会把它设成 `1`，此时 `electron.exe` 退化成纯 Node ——
  症状是 `require('electron')` 返回一个路径字符串、`app.setPath(...)` 报
  `Cannot read properties of undefined (reading 'setPath')`。
  `npm test` 不受影响；跑 Electron 真窗检查时优先用通用包装脚本 `node scripts/run-electron-check.js <脚本名>`（会自动清除该变量并附带 `--disable-gpu --no-sandbox`），仅手工直跑 `electron.exe`（如 `npm run check:launch` / `check:md` / `--check-ui`）时才需先在同一个 shell 里 `Remove-Item env:ELECTRON_RUN_AS_NODE`。
- 自己写一次性验证脚本时先 `app.setPath('userData', <临时目录>)`：别把用户真实的
  `%APPDATA%\my-ide`（收藏 / 会话 / 主题）写脏。脚本可以丢在 `.ui-check-trash/`（已 gitignore），
  但收盘前清掉。

## 四、这台机器上推送的坑（改完推不上去时先看这里）

1. **代理只覆盖 HTTPS**：`http.https://github.com/.proxy = http://127.0.0.1:10808`。
   SSH 那条路走不通（`~/.ssh/config` 里配的 `ssh.github.com:443` 实测 connection refused），别浪费时间试。
2. **GitHub 凭据来自 gh CLI**：`~/.gitconfig` 里
   `credential.https://github.com.helper = !D:/software/gh-cli/bin/gh.exe auth git-credential`。
3. **用户名不一致会让凭据被静默丢弃**：全局 `credential.username = lijieyu`，而 gh 登录账号是 `lijieyu233`。
   git 的 `credential_match` 发现对不上就丢掉 gh 返回的 token，回退去弹终端密码框 —— 无 TTY 环境下直接
   `fatal: could not read Password`（报错只提用户名，看不出真正原因）。
   本仓库 `.git/config` 里有 `credential.https://github.com.username = lijieyu233` 兜底。
   **这行不进版本库**，换机器/换账号要重设；排查手法：`git -c credential.helper= -c "credential.helper=!<gh路径> auth git-credential" credential fill`。
4. GCM（Git Credential Manager）也在 helper 列表里但没有存 github 凭据，它只会弹一个开不了 `/dev/tty` 的框。

## 五、测试

| 命令 | 内容 |
|---|---|
| `npm test` | `check:js` + 30+ 个模块全套单元测试（`test:git` / `test:dom` / `test:ai` / `test:browser` / `test:remote` / `test:files` / `test:reader` / `test:tasks` / `test:launch` 等，详见 `package.json`） |
| `npm run check:js` | 全量语法检查（自动扫描 `main.js`、`preload.js`、`src/main/`、`renderer/`、`plugins/`，当前约 175 个文件）+ 绿盾密文 / 坏字节 / 空 CSS 损坏哨兵，秒级 |
| `npm run test:dom` | jsdom 渲染层全套交互断言（`dom.test.js` + `remote-overview.test.js`，要求 **0 失败**） |
| `npm run shield` | 调用 `OcularDecrypt.exe` 原地检测并解密绿盾透明加密文件 |
| `npm run check:md` / `npm run check:launch` | 真 Electron 窗口里的脚本化走查 |
| `node_modules\electron\dist\electron.exe . --check-ui` | UI 细节自检：真实窗口 + 真实 IPC + 每阶段截图 `check-ui-*.png`，步骤在 `scripts/check-ui-steps.js` |
| `node_modules\electron\dist\electron.exe . --check-live` | Live Preview 自检：打开 `tests/fixtures/preview-test.md` 逐项断言 + `check-live.png` + `check-live-out.txt`，含 live↔preview **一致性**断言组（脚本 `scripts/check-live-page.js`），以 **0 失败**为底线（headless 下焦点相关项允许 SKIP） |

**所有自检默认 headless（`show:false` + `skipTaskbar`）** —— 一跑就在用户桌面上弹窗抢焦点是绝对禁忌
（用户原话：「你把桌面占据了我怎么用」）。要肉眼看着它跑才加 `-show` 后缀（`--check-ui-show` / `--check-live-show`）；
自己写的一次性取证脚本记得带 `--headless`。headless 的两个坑（详见 [`docs/development.md`](docs/development.md)）：隐藏窗口会被系统按工作区压矮（自检里显式
`setContentSize` 复位），且拿不到 DOM 焦点（CM6 不绘制选区层/光标层 → 这类断言记 SKIP，别记 FAIL）。

改了渲染层至少跑 `check:js` + `test:dom`；改 UI 细节再跑 `--check-ui` 并**看截图**，别只看断言。

**Markdown 排版铁律**（详见 [`docs/features.md`](docs/features.md)）：live 的 `liveTheme` 里**只准写 em**（绝对值只留给 1px 级细节），
字号/间距/列宽/内边距必须与 `.md-view` 同源；改了任一边，`--check-live` 的一致性断言组会拦住你。

## 六、UI 设计与文案约定

- **完整 UI 设计规范见 [`docs/UI设计规范.md`](docs/UI设计规范.md)**，核心铁律：
  - **先原型再落码**：新增或大改界面前，先生成可交互 HTML 演示页面确认后再改正式代码。
  - **明度分层与极简渐进披露**：四档暗色明度阶梯（`#212121` > `#1a1a1a` > `#171717` > `#121212`）+ `1px` 发丝线，高频单一信号常驻，明细进悬浮卡/弹层（例：环状百分比 + 悬浮明细、状态圆点与重连单按钮）。
  - **单一职责与零打扰反馈**：弹层只留本层职责（如权限弹层不混入切引擎/外部跳转），弹窗就近所属面板且自然贴合高度；常规成功操作（如切换/恢复会话）**不弹成功 Toast**，侧边列表按真实时间戳稳定排序不乱跳。
  - **减法测试、可供性与宽容设计**：删掉后不影响信息与操作的线/框/文案一律删；纯状态徽章与可点按钮视觉严格区分；优先轻撤销（Undo），高危破坏确认写明对象与后果，空/错态闭环且缺失值不露 `null`/`undefined`。
  - **实时信息与操控细节**：动态跳动数字（计时/百分比/token/行数）统一用 `tabular-nums` 防抖动；日志与流式输出在用户上滚时暂停滚底；多工程/会话异步缓存按上下文 ID 隔离；列表与弹层支持键盘导航且高频按钮悬浮标出快捷键。
- **一个功能只能有一个名字**。历史教训：内置浏览器侧栏同时出现了「收藏 / 书签 / 收藏夹」三个词
  （`renderer/index.html` 里已注释说明）。新加文案前先 grep 一遍现有叫法，不一致就统一，别叠加。
- **图标分两套，别用错**：列表 / 工具条 / 面板标题上的图标一律内联 SVG（`<svg class="ic" viewBox="0 0 16 16">`，
  1.4px 线性描边，见 `styles.css` 的 `svg.ic`）。理由和文件树当初 emoji→SVG 的迁移一样：emoji 的字号与
  基线不受控，混在一排线性图标里又大又花。**右键菜单文案**倒是惯例带 emoji 前缀（`✨ 新建文件`/`📋 复制文件`），
  别去"顺手统一"。
- 注释写**为什么**（尤其是"实测结论 / 踩过的坑"），不写"做了什么"—— 照现有 `renderer/browser.js` / `src/main/launch/launch-service.js`
  里那种带原因和实测数据的注释风格来。
