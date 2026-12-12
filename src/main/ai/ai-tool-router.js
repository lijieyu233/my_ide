// ai-tool-router.js —— 分层工具注册、模式过滤（ask/plan/agent）与按需工具包/MCP 路由
// 将高频编码工具固定在核心层（16 个，Schema 精简省 Token），工作台重型领域工具按需激活，避免上下文膨胀

function fnTool(name, description, properties = {}, required = []) {
  return {
    type: 'function',
    function: {
      name,
      description,
      parameters: {
        type: 'object',
        properties,
        ...(required.length ? { required } : {}),
        additionalProperties: false,
      },
    },
  };
}

// ── 核心常驻工具（16 个） ───────────────────────────────────────────────
const CORE_TOOLS = Object.freeze([
  fnTool('read_file', '读取工作区内文本文件内容，可按起止行号切片读取。', {
    path: { type: 'string', description: '项目内相对路径' },
    start_line: { type: 'integer', minimum: 1, description: '起始行号（从 1 开始，可选）' },
    end_line: { type: 'integer', minimum: 1, description: '结束行号（含，可选）' },
  }, ['path']),

  fnTool('write_file', '创建或整文件覆写项目内文本文件（自动创建父目录）。', {
    path: { type: 'string', description: '项目内相对路径' },
    content: { type: 'string', description: '完整文件内容' },
  }, ['path', 'content']),

  fnTool('replace_edit', '精确替换文件局部文本；支持单次替换（old_text/new_text）或批量 edits。', {
    path: { type: 'string', description: '项目内相对路径' },
    old_text: { type: 'string', description: '待替换的原文片段（需精确匹配）' },
    new_text: { type: 'string', description: '替换后的新文本' },
    replace_all: { type: 'boolean', description: '是否替换全部匹配项，默认 false' },
    edits: {
      type: 'array',
      description: '批量替换列表，与单次 old_text/new_text 二选一',
      items: {
        type: 'object',
        properties: {
          old_text: { type: 'string' },
          new_text: { type: 'string' },
          replace_all: { type: 'boolean' },
        },
        required: ['old_text', 'new_text'],
        additionalProperties: false,
      },
    },
  }, ['path']),

  fnTool('glob_files', '按 glob 模式查找项目内匹配的文件路径。', {
    pattern: { type: 'string', description: 'glob 模式，如 src/**/*.js 或 *.{ts,tsx}' },
    path: { type: 'string', description: '限定检索子目录（可选，默认根目录）' },
    max_results: { type: 'integer', minimum: 1, maximum: 500, description: '最大返回文件数' },
  }, ['pattern']),

  fnTool('search_files', '在项目文本文件中搜索关键字或正则表达式，支持文件 glob 与上下文行。', {
    query: { type: 'string', description: '搜索关键字或正则表达式（单行）' },
    path: { type: 'string', description: '限定子目录（可选）' },
    regex: { type: 'boolean', description: '是否作为正则表达式匹配，默认 false' },
    case_sensitive: { type: 'boolean', description: '是否区分大小写，默认 false' },
    file_pattern: { type: 'string', description: '文件名或相对路径 glob 过滤，如 *.js、src/**/*.ts' },
    context_lines: { type: 'integer', minimum: 0, maximum: 5, description: '命中前后附带的上下文行数（0..5）' },
    max_results: { type: 'integer', minimum: 1, maximum: 200, description: '最大命中数' },
  }, ['query']),

  fnTool('list_files', '列出项目内目录树结构。', {
    path: { type: 'string', description: '目录相对路径，默认 .' },
    depth: { type: 'integer', minimum: 1, maximum: 6, description: '遍历深度，默认 1' },
  }),

  fnTool('read_image', '读取项目内本地图片并作为多模态图像提供给模型查看。', {
    path: { type: 'string', description: '图片相对路径（png/jpg/webp/gif 等）' },
  }, ['path']),

  fnTool('run_command', '在项目目录执行本地 Shell 命令，支持超时与后台运行。', {
    command: { type: 'string', description: '要执行的命令' },
    cwd: { type: 'string', description: '相对工作目录（可选）' },
    timeout_ms: { type: 'integer', minimum: 1000, maximum: 600000, description: '超时毫秒数' },
    background: { type: 'boolean', description: '是否以后台任务启动并立即返回 job_id' },
  }, ['command']),

  fnTool('read_command_output', '读取后台或长耗时命令任务的输出日志。', {
    job_id: { type: 'string', description: 'run_command 返回的后台任务 ID' },
    tail_lines: { type: 'integer', minimum: 1, maximum: 1000, description: '读取末尾行数' },
  }, ['job_id']),

  fnTool('stop_command', '终止正在运行的后台命令任务。', {
    job_id: { type: 'string', description: 'run_command 返回的后台任务 ID' },
  }, ['job_id']),

  fnTool('todo_write', '创建或更新当前会话的结构化任务清单与推进状态。', {
    goal: { type: 'string', description: '本次任务的总体目标（可选）' },
    items: {
      type: 'array',
      description: '完整任务项列表',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          status: { type: 'string', enum: ['pending', 'in_progress', 'completed', 'blocked'] },
          detail: { type: 'string' },
        },
        required: ['title', 'status'],
        additionalProperties: false,
      },
    },
  }, ['items']),

  fnTool('ask_user', '向用户提出明确问题或多项选择并等待答复。', {
    question: { type: 'string', description: '要向用户确认的问题' },
    options: {
      type: 'array',
      description: '可选项列表（可选）',
      items: {
        type: 'object',
        properties: {
          label: { type: 'string' },
          description: { type: 'string' },
        },
        required: ['label'],
        additionalProperties: false,
      },
    },
    allow_custom: { type: 'boolean', description: '是否允许用户输入自定义答复，默认 true' },
  }, ['question']),

  fnTool('web_search', '搜索公开网页信息并返回标题、链接与摘要。', {
    query: { type: 'string', description: '检索词' },
    max_results: { type: 'integer', minimum: 1, maximum: 20, description: '最大结果数' },
  }, ['query']),

  fnTool('web_fetch', '抓取指定 HTTP/HTTPS 网页并提取可读正文。', {
    url: { type: 'string', description: '完整 HTTP/HTTPS 网址' },
    max_chars: { type: 'integer', minimum: 500, maximum: 100000, description: '最大返回字符数' },
  }, ['url']),

  fnTool('spawn_subagent', '派发一个聚焦只读或专项子代理并行调研/拆解任务并返回精炼结论。', {
    role: { type: 'string', description: '子代理角色名称，如 代码调研员 / 测试分析员' },
    task: { type: 'string', description: '明确的任务目标与期望输出' },
    focus_paths: {
      type: 'array',
      description: '优先关注的项目相对路径列表（可选）',
      items: { type: 'string' },
    },
  }, ['role', 'task']),

  fnTool('activate_toolkit', '按需激活 KiraKira 扩展工作台工具包或 MCP 服务域（如 browser、git、database、ssh、launch、study、reader、editor、project、mcp:<server>）。', {
    domain: { type: 'string', description: '要激活的工具域名称' },
  }, ['domain']),
]);

const CORE_TOOL_MAP = new Map(CORE_TOOLS.map(t => [t.function.name, t]));

const ASK_CORE_NAMES = new Set([
  'read_file', 'glob_files', 'search_files', 'list_files', 'read_image', 'web_search', 'web_fetch',
]);

const PLAN_EXTRA_CORE_NAMES = new Set([
  'todo_write', 'ask_user', 'spawn_subagent', 'activate_toolkit',
]);

// ── 按需扩展工作台工具包目录（9 大域） ──────────────────────────────────
const TOOLKIT_CATALOG = Object.freeze({
  browser: {
    domain: 'browser',
    label: '内置浏览器',
    description: '控制 KiraKira 内置浏览器：查看状态、导航网页、读取正文、提取 B 站字幕、点击填写、滚动、截图与多标签管理。',
    readOnlyTools: ['browser_state', 'browser_read', 'browser_subtitles', 'browser_tabs'],
    tools: [
      fnTool('browser_state', '读取内置浏览器当前活动标签的 URL、标题、加载状态与导航能力。', {
        wait_ms: { type: 'integer', minimum: 0, maximum: 2000 },
      }),
      fnTool('browser_open', '在内置浏览器打开指定 HTTP/HTTPS 网址。', {
        url: { type: 'string' },
      }, ['url']),
      fnTool('browser_read', '分页读取当前网页可见正文与可操作元素，返回 snapshot 与 element ID。', {
        snapshot: { type: 'string' },
        cursor: { type: 'integer', minimum: 0 },
      }),
      fnTool('browser_subtitles', '提取当前或指定 B 站视频的字幕时间轴与正文。', {
        url: { type: 'string' },
        language: { type: 'string' },
        snapshot: { type: 'string' },
        cursor: { type: 'integer', minimum: 0 },
      }),
      fnTool('browser_click', '按 browser_read 返回的 snapshot 与 element ID 点击元素。', {
        snapshot: { type: 'string' },
        element: { type: 'string' },
      }, ['snapshot', 'element']),
      fnTool('browser_fill', '向普通输入框填写文本（不自动提交）。', {
        snapshot: { type: 'string' },
        element: { type: 'string' },
        text: { type: 'string' },
      }, ['snapshot', 'element', 'text']),
      fnTool('browser_scroll', '滚动当前网页视口。', {
        direction: { type: 'string', enum: ['up', 'down', 'top', 'bottom'] },
      }, ['direction']),
      fnTool('browser_capture', '截取当前网页视口或指定区域保存到项目内相对路径。', {
        path: { type: 'string' },
        x: { type: 'integer', minimum: 0 },
        y: { type: 'integer', minimum: 0 },
        width: { type: 'integer', minimum: 1 },
        height: { type: 'integer', minimum: 1 },
      }, ['path']),
      fnTool('browser_tabs', '查看当前内置浏览器的标签页、最近关闭项与标签组。', {}),
    ],
  },

  git: {
    domain: 'git',
    label: 'Git 版本控制',
    description: '查询 Git 仓库状态、分支、日志、差异与冲突，执行暂存、提交、推拉与分支切换。',
    readOnlyTools: ['git_state'],
    tools: [
      fnTool('git_state', '读取当前仓库状态、分支、历史、差异或冲突（只读）。', {
        query: { type: 'string', enum: ['status', 'branches', 'log', 'diff', 'conflicts'] },
        path: { type: 'string' },
        ref: { type: 'string' },
        oid: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 200 },
      }),
      fnTool('git_control', '对当前仓库执行暂存、取消暂存、提交、推拉、切分支或解冲突。', {
        operation: { type: 'string', enum: ['stage', 'unstage', 'commit', 'push', 'pull', 'branch_create', 'checkout', 'resolve', 'continue', 'abort'] },
        snapshot: { type: 'string' },
        files: { type: 'array', items: { type: 'string' } },
        message: { type: 'string' },
        ref: { type: 'string' },
        remote: { type: 'string' },
      }, ['operation', 'snapshot']),
    ],
  },

  database: {
    domain: 'database',
    label: '数据库工作台',
    description: '管理 SQLite/MySQL/PostgreSQL 数据库连接、查看表结构并执行受控 SQL 查询。',
    readOnlyTools: ['database_state'],
    tools: [
      fnTool('database_state', '读取脱敏数据库连接配置、状态、表与字段结构及查询任务。', {
        connection: { type: 'string' },
        table: { type: 'string' },
        job: { type: 'string' },
      }),
      fnTool('database_connect', '连接或断开指定已保存的数据库配置。', {
        operation: { type: 'string', enum: ['connect', 'disconnect'] },
        connection: { type: 'string' },
        snapshot: { type: 'string' },
      }, ['operation', 'connection', 'snapshot']),
      fnTool('database_query', '执行 SQL 查询（默认只读约束，写入需显式 write=true）。', {
        connection: { type: 'string' },
        sql: { type: 'string' },
        write: { type: 'boolean' },
        snapshot: { type: 'string' },
      }, ['connection', 'sql', 'snapshot']),
      fnTool('database_job', '分页读取 SQL 查询结果、取消或导出结果。', {
        operation: { type: 'string', enum: ['read', 'cancel', 'export'] },
        job: { type: 'string' },
        offset: { type: 'integer', minimum: 0 },
        limit: { type: 'integer', minimum: 1, maximum: 500 },
        destination: { type: 'string' },
        snapshot: { type: 'string' },
      }, ['operation', 'job']),
    ],
  },

  ssh: {
    domain: 'ssh',
    label: '远程服务器与 SSH',
    description: '查看已连接的 SSH 会话与终端、执行远程单行命令以及 SFTP 文件传输。',
    readOnlyTools: ['ssh_sessions', 'ssh_terminal_read', 'remote_state'],
    tools: [
      fnTool('ssh_sessions', '列出当前已连接的 SSH 会话与终端 ID。', {}),
      fnTool('ssh_terminal_open', '在指定 SSH 会话中打开新终端。', {
        session: { type: 'string' },
      }, ['session']),
      fnTool('ssh_terminal_read', '读取指定 SSH 终端输出。', {
        session: { type: 'string' },
        terminal: { type: 'string' },
        cursor: { type: 'integer', minimum: 0 },
        wait_ms: { type: 'integer', minimum: 0, maximum: 2000 },
      }, ['session', 'terminal']),
      fnTool('ssh_terminal_execute', '向指定 SSH 终端发送单行 Shell 命令。', {
        session: { type: 'string' },
        terminal: { type: 'string' },
        command: { type: 'string' },
      }, ['session', 'terminal', 'command']),
      fnTool('remote_state', '读取远程服务器配置摘要、会话与目录列表（脱敏）。', {
        session: { type: 'string' },
        path: { type: 'string' },
        local: { type: 'boolean' },
      }),
      fnTool('remote_transfer', '在本地与远程服务器之间上传或下载指定文件。', {
        session: { type: 'string' },
        direction: { type: 'string', enum: ['upload', 'download'] },
        sources: { type: 'array', items: { type: 'string' } },
        destination: { type: 'string' },
        overwrite: { type: 'boolean' },
        snapshot: { type: 'string' },
      }, ['session', 'direction', 'sources', 'destination', 'snapshot']),
    ],
  },

  launch: {
    domain: 'launch',
    label: '服务进程管理',
    description: '查看服务进程列表、启停或重启已配置程序、读取日志与诊断就绪状态。',
    readOnlyTools: ['launch_list', 'launch_logs', 'launch_diagnose'],
    tools: [
      fnTool('launch_list', '列出服务进程面板中所有程序的 ID、配置与真实运行状态。', {}),
      fnTool('launch_start', '启动指定已配置程序。', {
        program: { type: 'string' },
      }, ['program']),
      fnTool('launch_stop', '停止指定已配置程序。', {
        program: { type: 'string' },
      }, ['program']),
      fnTool('launch_restart', '重启指定已配置程序。', {
        program: { type: 'string' },
      }, ['program']),
      fnTool('launch_logs', '读取指定程序本次运行的最近日志。', {
        program: { type: 'string' },
        lines: { type: 'integer', minimum: 1, maximum: 200 },
      }, ['program']),
      fnTool('launch_diagnose', '诊断指定程序的 PID 归属、端口与就绪状态。', {
        program: { type: 'string' },
      }, ['program']),
    ],
  },

  study: {
    domain: 'study',
    label: '学习工作台',
    description: '读取 B 站学习工作台视频状态与同步字幕切片、截取视频画面、跳转进度并联动笔记产物。',
    readOnlyTools: ['study_state', 'study_transcript'],
    tools: [
      fnTool('study_state', '读取学习工作台当前视频标题、播放秒数、总时长、当前字幕与笔记路径。', {}),
      fnTool('study_transcript', '按时间区间或关键词分页读取学习工作台同步字幕。', {
        from: { type: 'number', minimum: 0 },
        to: { type: 'number', minimum: 0 },
        query: { type: 'string' },
        offset: { type: 'integer', minimum: 0 },
        limit: { type: 'integer', minimum: 1, maximum: 120 },
      }),
      fnTool('study_capture_frame', '截取当前视频画面并保存到笔记同级 assets 目录。', {
        save: { type: 'boolean' },
      }),
      fnTool('study_seek', '将学习工作台视频跳转到指定秒数。', {
        seconds: { type: 'number', minimum: 0 },
        pause: { type: 'boolean' },
        snapshot: { type: 'string' },
      }, ['seconds', 'snapshot']),
      fnTool('study_open_artifact', '在编辑区打开或新建学习产物文件（notes.md / *.drawio / *.html）。', {
        path: { type: 'string' },
        snapshot: { type: 'string' },
      }, ['path', 'snapshot']),
    ],
  },

  reader: {
    domain: 'reader',
    label: '阅读器与书架',
    description: '查询本地小说与漫画书架、阅读章节正文与目录、管理摘录笔记与翻页控制。',
    readOnlyTools: ['reader_library', 'reader_state', 'reader_read', 'reader_notes'],
    tools: [
      fnTool('reader_library', '分页查询书架、最近阅读记录与书籍标识。', {
        query: { type: 'string' },
        offset: { type: 'integer', minimum: 0 },
        limit: { type: 'integer', minimum: 1, maximum: 50 },
      }),
      fnTool('reader_state', '读取当前书籍章节/页码、阅读偏好与书签。', {}),
      fnTool('reader_read', '分页读取当前书籍章节纯文本或目录。', {
        query: { type: 'string', enum: ['text', 'toc'] },
        offset: { type: 'integer', minimum: 0 },
        limit: { type: 'integer', minimum: 1, maximum: 12000 },
      }),
      fnTool('reader_notes', '读取当前书籍的摘录、阅读笔记与章节总结。', {
        kind: { type: 'string', enum: ['all', 'excerpt', 'note', 'summary'] },
        query: { type: 'string' },
        offset: { type: 'integer', minimum: 0 },
        limit: { type: 'integer', minimum: 1, maximum: 10 },
      }),
      fnTool('reader_note_write', '保存或删除当前书籍的摘录、笔记或章节总结。', {
        operation: { type: 'string', enum: ['save', 'remove'] },
        note: { type: 'string' },
        kind: { type: 'string', enum: ['excerpt', 'note', 'summary'] },
        title: { type: 'string' },
        body: { type: 'string' },
        quote: { type: 'string' },
        snapshot: { type: 'string' },
      }, ['operation', 'snapshot']),
      fnTool('reader_control', '翻页、跳转章节或调整阅读器外观。', {
        operation: { type: 'string', enum: ['goto', 'next', 'previous', 'reload', 'preferences', 'bookmark_add', 'bookmark_remove'] },
        index: { type: 'integer', minimum: 0 },
        snapshot: { type: 'string' },
      }, ['operation', 'snapshot']),
    ],
  },

  editor: {
    domain: 'editor',
    label: '编辑器与大纲',
    description: '读取编辑区标签与选区状态、控制分屏与保存、读写 Markdown/JSON 大纲与预览模式。',
    readOnlyTools: ['editor_state', 'outline_read', 'outline_section', 'markdown_state'],
    tools: [
      fnTool('editor_state', '读取编辑器标签、未保存缓冲区、选区与文档版本。', {
        tab: { type: 'string' },
        offset: { type: 'integer', minimum: 0 },
        limit: { type: 'integer', minimum: 1, maximum: 30000 },
      }),
      fnTool('editor_control', '激活/关闭标签、定位行列、保存、撤销重做或分屏。', {
        operation: { type: 'string', enum: ['activate', 'close', 'select', 'replace_selection', 'goto', 'save', 'save_all', 'undo', 'redo', 'split_horizontal', 'split_vertical', 'unsplit'] },
        tab: { type: 'string' },
        line: { type: 'integer', minimum: 1 },
        column: { type: 'integer', minimum: 1 },
        text: { type: 'string' },
        snapshot: { type: 'string' },
      }, ['operation', 'snapshot']),
      fnTool('outline_read', '读取当前 Markdown 或 JSON 文件的大纲结构与快照。', {}),
      fnTool('outline_section', '按 outline_read 快照读取指定章节正文。', {
        snapshot: { type: 'string' },
        heading: { type: 'string' },
      }, ['snapshot', 'heading']),
      fnTool('markdown_state', '读取当前 Markdown 预览模式与排版样式。', {}),
      fnTool('markdown_control', '切换 Markdown 视图模式、跳转章节或调整排版样式。', {
        operation: { type: 'string', enum: ['mode', 'refresh', 'heading', 'style', 'browser', 'external'] },
        mode: { type: 'string', enum: ['live', 'source', 'split', 'preview'] },
        heading: { type: 'string' },
        snapshot: { type: 'string' },
      }, ['operation', 'snapshot']),
    ],
  },

  project: {
    domain: 'project',
    label: '项目与工作台全局',
    description: '查看项目列表与文件树、在编辑区打开或定位文件、查询工作台界面状态与设置键。',
    readOnlyTools: ['project_list', 'project_tree', 'ui_state', 'workbench_state', 'settings_keys', 'settings_values'],
    tools: [
      fnTool('project_list', '列出已保存项目与当前活动项目。', {}),
      fnTool('project_tree', '列出当前项目指定目录的直接子项。', {
        path: { type: 'string' },
      }),
      fnTool('project_open_file', '在编辑区打开项目内指定文件。', {
        path: { type: 'string' },
      }, ['path']),
      fnTool('project_reveal', '在项目文件树中定位并选中指定文件或目录。', {
        path: { type: 'string' },
      }, ['path']),
      fnTool('ui_state', '读取当前页面、项目、标签、面板与弹窗的全局状态快照。', {}),
      fnTool('workbench_state', '读取指定工作台模块的实际状态与快照。', {
        module: { type: 'string', enum: ['ui', 'project', 'editor', 'markdown', 'translation', 'launch', 'remote', 'quick-launch', 'git', 'database', 'settings', 'ai', 'reader', 'study'] },
      }, ['module']),
      fnTool('settings_keys', '列出可查询/配置的设置键元数据。', {
        module: { type: 'string' },
      }),
      fnTool('settings_values', '按设置键读取配置值（敏感键只返回是否已配置）。', {
        keys: { type: 'array', items: { type: 'string' } },
      }, ['keys']),
    ],
  },
});

// 统一只读工具集合（可安全并发执行、且可用于 plan 模式）
const READ_ONLY_TOOL_NAMES = new Set([
  ...ASK_CORE_NAMES,
  'read_command_output',
  'activate_toolkit',
  // 兼容完整浏览器/项目/工作台只读工具名
  'browser_selection',
  'browser_frames',
  'browser_frame_read',
  'browser_dialogs',
  'browser_downloads',
  'ui_selection',
  'ui_dialogs',
  'translation_state',
  'quick_launch_state',
  'ai_session_state',
]);
for (const tk of Object.values(TOOLKIT_CATALOG)) {
  for (const name of (tk.readOnlyTools || [])) READ_ONLY_TOOL_NAMES.add(name);
}

// Plan 模式默认附带的轻量只读工作台状态工具
const PLAN_WORKBENCH_READ_TOOLS = [
  TOOLKIT_CATALOG.project.tools.find(t => t.function.name === 'ui_state'),
  TOOLKIT_CATALOG.project.tools.find(t => t.function.name === 'workbench_state'),
].filter(Boolean);

function sanitizeIdentifier(value) {
  return String(value || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'server';
}

function normalizeMcpTool(tool, fallbackServerId) {
  if (!tool || typeof tool !== 'object') return null;
  if (tool.type === 'function' && tool.function?.name) {
    const rawName = String(tool.function.name);
    const name = rawName.startsWith('mcp__')
      ? rawName
      : 'mcp__' + sanitizeIdentifier(tool.serverId || fallbackServerId) + '__' + sanitizeIdentifier(rawName);
    return {
      type: 'function',
      function: {
        name,
        description: String(tool.function.description || ''),
        parameters: tool.function.parameters || { type: 'object', properties: {} },
      },
    };
  }
  const serverId = sanitizeIdentifier(tool.serverId || tool.server || fallbackServerId);
  const rawToolName = String(tool.name || '').trim();
  if (!rawToolName) return null;
  const fullName = rawToolName.startsWith('mcp__')
    ? rawToolName
    : 'mcp__' + serverId + '__' + rawToolName;
  return {
    type: 'function',
    function: {
      name: fullName,
      description: String(tool.description || ('MCP 工具 ' + serverId + '/' + rawToolName)),
      parameters: tool.inputSchema || tool.parameters || { type: 'object', properties: {} },
    },
  };
}

function parseMcpToolName(name) {
  const m = /^mcp__([^_](?:.*?[^_])?)__(.+)$/.exec(String(name || ''));
  if (!m) return null;
  return { serverId: m[1], toolName: m[2] };
}

function listToolkitDomains() {
  return Object.keys(TOOLKIT_CATALOG);
}

function getToolkit(domain) {
  const key = String(domain || '').trim().toLowerCase();
  return Object.hasOwn(TOOLKIT_CATALOG, key) ? TOOLKIT_CATALOG[key] : null;
}

function isReadOnlyTool(name) {
  return READ_ONLY_TOOL_NAMES.has(String(name || '').trim());
}

function getToolsForSession({ mode = 'agent', activeToolkits = [], mcpTools = [] } = {}) {
  const normalizedMode = String(mode || 'agent').trim().toLowerCase();
  const active = new Set(
    (Array.isArray(activeToolkits) ? activeToolkits : [...(activeToolkits || [])])
      .map(d => String(d || '').trim().toLowerCase())
      .filter(Boolean)
  );

  const out = [];
  const seen = new Set();
  const push = tool => {
    const name = tool?.function?.name;
    if (!name || seen.has(name)) return;
    seen.add(name);
    out.push(tool);
  };

  if (normalizedMode === 'ask') {
    for (const tool of CORE_TOOLS) {
      if (ASK_CORE_NAMES.has(tool.function.name)) push(tool);
    }
    return out;
  }

  if (normalizedMode === 'plan') {
    for (const tool of CORE_TOOLS) {
      if (ASK_CORE_NAMES.has(tool.function.name) || PLAN_EXTRA_CORE_NAMES.has(tool.function.name)) {
        push(tool);
      }
    }
    for (const tool of PLAN_WORKBENCH_READ_TOOLS) push(tool);
    for (const domain of active) {
      const tk = getToolkit(domain);
      if (!tk) continue;
      const ro = new Set(tk.readOnlyTools || []);
      for (const tool of tk.tools) {
        if (ro.has(tool.function.name)) push(tool);
      }
    }
    return out;
  }

  // agent 模式：全部核心工具 + 已激活 toolkit + 已连接 MCP 工具
  for (const tool of CORE_TOOLS) push(tool);

  for (const domain of active) {
    const tk = getToolkit(domain);
    if (tk) {
      for (const tool of tk.tools) push(tool);
    }
  }

  // 若传入 mcpTools 数组，挂载所有已连接 MCP 工具；也支持按 mcp:<serverId> 过滤或动态注入
  if (Array.isArray(mcpTools) && mcpTools.length) {
    const activatedMcpServers = new Set(
      [...active].filter(d => d.startsWith('mcp:')).map(d => d.slice(4).trim()).filter(Boolean)
    );
    for (const raw of mcpTools) {
      if (!raw) continue;
      // 若工具显式标记 lazy: true，则仅在对应 mcp:<serverId> 激活时挂载；默认已连接 MCP 直接挂载
      if (raw.lazy === true) {
        const sid = String(raw.serverId || raw.server || '').trim().toLowerCase();
        if (!activatedMcpServers.has(sid) && !active.has('mcp')) continue;
      }
      const normalized = normalizeMcpTool(raw);
      if (normalized) push(normalized);
    }
  }

  return out;
}

function buildToolkitSummaryPrompt(mcpServers = []) {
  const lines = [
    '可用扩展工具包（需要时调用 `activate_toolkit({ domain })` 按需激活）：',
  ];
  for (const tk of Object.values(TOOLKIT_CATALOG)) {
    const names = tk.tools.map(t => t.function.name).join(', ');
    lines.push(`- ${tk.domain}（${tk.label}）：${tk.description}［工具：${names}］`);
  }
  if (Array.isArray(mcpServers) && mcpServers.length) {
    lines.push('已配置的 MCP 扩展服务：');
    for (const srv of mcpServers) {
      if (!srv) continue;
      const id = String(srv.id || srv.name || '').trim();
      if (!id) continue;
      const count = Number.isInteger(srv.toolCount) ? `，${srv.toolCount} 个工具`
        : Array.isArray(srv.tools) ? `，${srv.tools.length} 个工具` : '';
      const status = srv.connected === false ? '未连接' : '已连接';
      const desc = srv.description ? ` — ${srv.description}` : '';
      lines.push(`- mcp:${id}（${status}${count}）${desc}`);
    }
  }
  return lines.join('\n');
}

module.exports = {
  CORE_TOOLS,
  CORE_TOOL_MAP,
  TOOLKIT_CATALOG,
  getToolsForSession,
  isReadOnlyTool,
  buildToolkitSummaryPrompt,
  normalizeMcpTool,
  parseMcpToolName,
  listToolkitDomains,
  getToolkit,
};
