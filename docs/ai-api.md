# KiraKira AI 工作台接口

KiraKira 通过两套机制向内置 AI 助手开放工作台能力：
1. **应用内工作台工具（In-App Workbench & Domain Tools）**：供普通助手、DSH 与 Codex 调用，由渲染层适配器与主进程契约共同校验。
2. **Antigravity 本地回环 MCP（`http://127.0.0.1:<port>/mcp`）**：仅在 Antigravity（CLI）单次会话活跃期间按会话分配随机端口与 `Bearer` Token，暴露受限的项目树与学习工作台工具；不面向公网或未授权外部客户端开放。

---

## 1. 应用内工具全量清单

### 基础文件与命令工具（`src/main/ai/ai-tool-contract.js`）

| 工具名 | 用途与权限边界 |
| --- | --- |
| `list_files` | 列出项目相对路径下的直接子项（默认 `.`） |
| `read_file` | 读取项目内文本文件内容 |
| `search_files` | 在项目内按关键词检索内容 |
| `write_file` | 写入或新建项目内文件（受 `改文件` 权限与路径校验约束） |
| `replace_edit` | 按唯一匹配片段替换文件内容（支持 `replace_all`） |
| `run_command` | 在项目目录执行命令（受 `执行命令` 权限与危险命令拦截约束） |

### 项目与结构大纲工具（`renderer/ai-project-tools.js`）

| 工具名 | 用途 |
| --- | --- |
| `project_list` | 查看已保存项目列表与当前项目路径 |
| `project_tree` | 列出项目指定目录的直接子项（最多 250 项） |
| `project_open_file` | 在编辑区打开当前项目文件 |
| `project_reveal` | 在项目树展开父目录并定位选中目标 |
| `project_directory` | 展开或收起项目树单个目录 |
| `project_refresh` | 刷新当前项目目录缓存与文件树 |
| `outline_read` | 读取当前 Markdown 标题或 JSON 结构大纲（最多 500 项，返回 `snapshot` 与 `heading` ID） |
| `outline_jump` | 凭 `outline_read` 快照跳转到指定章节 |
| `outline_section` | 读取指定章节或 JSON 结构节点原文（最多 20000 字符） |
| `outline_expand` | 控制大纲树节点展开或收起 |
| `outline_fold` | 折叠或展开编辑区代码块（`scope`: `current` / `recursive` / `all`） |
| `outline_sync` | 开启或关闭 JSON 大纲与编辑区双向折叠同步 |

### 工作台核心模块工具（`renderer/ai-workbench-tools.js`）

| 模块 | 工具名 | 用途说明 |
| --- | --- | --- |
| `ui` | `ui_state`, `workbench_state`, `ui_selection`, `ui_dialogs`, `ui_dialog_action` | 读取界面状态/模块快照、选区、弹窗列表与点击按钮（禁止批准 AI 自身权限） |
| `project` | `project_control` | `open / close / create / rename / move / copy / delete`（需要 `ui_state` 快照） |
| `editor` | `editor_state`, `editor_control`, `outline_change` | 读取分页缓冲区与标签，控制激活/关闭/选区/替换/跳转/保存/撤销重做/拆分与移动编辑组，修改标题层级或移动章节 |
| `markdown` | `markdown_state`, `markdown_control` | 读取并切换 `live / source / split / preview` 模式、刷新、跳转章节、调整阅读样式或用浏览器打开 HTML 预览 |
| `reader` | `reader_library`, `reader_library_control`, `reader_state`, `reader_read`, `reader_notes`, `reader_note_write`, `reader_control` | 书架查询与开书/移出/恢复、书籍目录与正文分页读取、阅读进度/外观/书签控制，以及工作区摘录/笔记/章节总结读写（`reader_notes` / `reader_note_write`） |
| `study` | `study_state`, `study_transcript`, `study_capture_frame`, `study_seek`, `study_open_artifact` | 读取学习工作台视频与缓存状态、按时间区间/关键词分页读字幕流、视频截帧保存到 `assets/`、跳转指定秒数、打开或新建学习产物 |
| `translation` | `translation_state`, `translation_start`, `translation_job`, `translation_config` | 读取脱敏翻译配置、发起异步翻译、取消/重试/复制任务，管理独立翻译配置（Secret 只回是否配置） |
| `launch` | `launch_batch`, `launch_wait`, `launch_diagnose`, `launch_config_control` | 批量启停/重启程序、等待真实就绪（最多 30 秒）、核对 PID/端口/日志诊断、调整配置与退出后台保留 |
| `remote` | `remote_state`, `remote_profile`, `remote_connect`, `remote_file_control`, `remote_transfer`, `remote_job_control` | 查看服务器与会话、保存配置（密码/私钥不回传）、连接/断开、远程/本地目录操作、上传/下载与传输任务控制 |
| `quick-launch` | `quick_launch_state`, `quick_launch_control` | 读取快速启动分组与入口，新增/删除/排序/打开入口及导入导出 v2 配置 |
| `git` | `git_state`, `git_control` | 读取状态/分支/历史/差异/冲突；执行暂存、取消暂存、提交、推拉、建切分支与冲突解决 |
| `database` | `database_state`, `database_config`, `database_connect`, `database_query`, `database_job` | 读取脱敏连接与表结构、管理 `sqlite / mysql / postgres` 配置、异步查询（写入需 `write:true` 且确认）、分页读取与导出 |
| `settings` | `settings_keys`, `settings_values`, `settings_write` | 统一设置键注册表读写与回滚（详见第 3 节） |
| `ai` | `ai_session_state`, `ai_session_control` | 读取当前项目会话/任务/模型选项与脱敏上下文；新建/切换/归档会话、停止任务、重连、切换模型或固定上下文 |

### 独立域专有工具（Browser / SSH / Launch）

- **内置浏览器（`renderer/ai-browser-tools.js`）**：`browser_state`, `browser_open`, `browser_back`, `browser_forward`, `browser_reload`, `browser_stop`, `browser_read`, `browser_subtitles`, `browser_click`, `browser_fill`, `browser_scroll`, `browser_favorite_add`, `browser_favorite_remove`, `browser_dialogs`, `browser_dialog`, `browser_downloads`, `browser_download`, `browser_download_control`, `browser_upload`, `browser_frames`, `browser_frame_read`, `browser_selection`, `browser_capture`, `browser_color_scheme`, `browser_fullscreen`, `browser_open_external`, `browser_tabs`, `browser_tab_open`, `browser_tab_select`, `browser_tab_close`, `browser_tab_reopen`, `browser_tab_move`, `browser_tab_group_save`, `browser_tab_group_open`, `browser_tab_group_rename`, `browser_tab_group_delete`。
- **SSH 终端（`renderer/ai-ssh-tools.js`）**：`ssh_sessions`, `ssh_terminal_open`, `ssh_terminal_read`, `ssh_terminal_execute`, `ssh_terminal_interrupt`, `ssh_terminal_close`。
- **服务进程单程序入口（`renderer/ai-launch-tools.js`）**：`launch_open`, `launch_list`, `launch_start`, `launch_stop`, `launch_restart`, `launch_logs`, `launch_add`, `launch_update`。

---

## 2. 状态 → 操作 → 核对与调用示例

所有修改或执行类工作台工具都遵循「先读取模块状态取得 `snapshot` → 携带 `snapshot` 提交操作 → 核对真实结果」的流程。下面示例均经过真实工具 schema 校验（`snapshot` 需替换为实际返回值）：

### 示例 A：读取并拆分当前文档编辑组

~~~json
{"name":"editor_state","args":{}}
~~~

~~~json
{"name":"editor_control","args":{"operation":"split_horizontal","snapshot":"<snapshot returned by editor_state>"}}
~~~

~~~json
{"name":"editor_control","args":{"operation":"focus_group","group":0,"snapshot":"<fresh editor_state snapshot>"}}
~~~

### 示例 B：学习工作台读取状态、按时间检索字幕与跳转进度

~~~json
{"name":"study_state","args":{}}
~~~

~~~json
{"name":"study_transcript","args":{"from":120,"to":300,"limit":40}}
~~~

~~~json
{"name":"study_seek","args":{"seconds":185.5,"pause":false,"snapshot":"<study_state snapshot>"}}
~~~

### 示例 C：书架笔记、快速启动与 AI 会话状态读取

~~~json
{"name":"reader_notes","args":{"kind":"all","offset":0,"limit":10}}
~~~

~~~json
{"name":"quick_launch_state","args":{}}
~~~

~~~json
{"name":"ai_session_state","args":{}}
~~~

---

## 3. 统一设置键注册表（`renderer/ai-settings-registry.js`）

设置系统采用 `SettingKeys.register({ module, group, keys, read, write })` 键注册表模式：新增配置项只需在 `renderer/ai-workbench-settings.js` 注册一次，AI 工具清单无需变更。

| 工具 | 用途 |
| --- | --- |
| `settings_keys` | 列出所有可配置键及元数据（模块、类型、枚举、范围、是否秘密） |
| `settings_values` | 按键数组读取配置值；`secret` 键只返回 `configured` 布尔值，永不回明文 |
| `settings_write` | 批量写入配置（整体校验、失败倒序回滚、写后回读真实值）；支持 `open` 打开设置页与 `restore` 撤销上次变更 |

当前已注册模块包括：`appearance`（`appearance.theme` / `appearance.fontSize`）、`layout`（`layout.sidebarWidth` / `layout.aiWidth` / `layout.sidebarVisible` / `layout.aiVisible`）、`shortcut`（`shortcut.combos` / `shortcut.reset`）、`editor`（`pasteImage.mode` / `pasteImage.dir` / `pasteImage.cos.*`）。

~~~json
{"name":"settings_keys","args":{"module":"editor"}}
~~~

~~~json
{"name":"settings_write","args":{"operation":"write","values":{"pasteImage.mode":"cos","pasteImage.cos.bucket":"my-bucket-1250000000","pasteImage.cos.region":"ap-guangzhou"},"snapshot":"<settings_keys snapshot>"}}
~~~

---

## 4. Antigravity 本地回环 MCP

当使用 **Antigravity（CLI）** 连接本机项目时，主进程模块 [`src/main/antigravity/antigravity-project-mcp.js`](../src/main/antigravity/antigravity-project-mcp.js) 会在 `127.0.0.1` 随机空闲端口监听 `/mcp`：

- **鉴权与隔离**：仅接受本机 `127.0.0.1:<port>` 的 `POST` 请求（拒绝带 `Origin` 头请求），校验 64 位十六进制 `Authorization: Bearer <token>`；会话轮次结束或切项目后立即停用并限制每轮调用上限。
- **暴露工具（共 6 个）**：
  1. `myide_project_tree`：读取当前项目根目录文件与子目录名（无参数，只读）。
  2. `study_state`：读取学习工作台当前视频模式、标题、秒数、总时长与缓存路径。
  3. `study_transcript`：按时间区间或关键词分页读取同步字幕流。
  4. `study_capture_frame`：截取当前视频画面保存到 `.study/frames/` 并返回相对路径与时间戳。
  5. `study_seek`：跳转视频播放进度到指定秒数（支持可选 `pause`）。
  6. `study_open_artifact`：在主编辑区打开或新建项目内学习产物（`.md` / `.drawio` / `.html`）。

---

## 5. 接口与安全边界

- 所有相对路径工具均限制在当前项目根目录内，拒绝越界、空字节、设备别名及未授权写入；在书架或阅读页中禁止调用项目读写工具。
- 秘密字段（API Key、COS `secretId`/`secretKey`、SSH 密码/私钥、数据库密码）只写不回明文。
- AI 不能通过 `ui_dialog_action` 批准自身权限弹窗，也不能复用跨项目或过期 `snapshot`。

[AI 使用指南](ai-guide.md) · [架构与扩展](architecture.md) · [文档导航](README.md)
