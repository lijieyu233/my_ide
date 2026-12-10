# KiraKira 插件开发指南

KiraKira 采用轻量级的渲染器插件机制：**一个 `.js` 文件对应一个渲染器插件**。将插件文件放入根目录 `plugins/` 目录（文件名不以下划线 `_` 开头），即可按文件扩展名接管文件预览与渲染。

> **热重载支持**：在开发模式（非 `asar` 打包环境）下，主进程监听 `plugins/` 目录变更并向渲染进程发送 `plugins:changed` 事件，渲染层自动重置用户插件区并重新加载全部插件，无需重启应用；打包版出于 `asar` 限制需随包构建。

## 1. 注册渲染器插件

```js
// plugins/xxx.js —— 在回调内调用 api.registerRenderer 注册扩展名渲染器
api.registerRenderer(['csv', 'tsv'], ({ path, name, ext, content }) => {
  // 返回 HTMLElement 直接渲染为自定义界面；
  // 或返回字符串作为文本/源码内容交给默认视图展示
  const div = document.createElement('div');
  div.textContent = '正在预览：' + name;
  return div;
});
```

### 参数与优先级说明

- **`exts`**：扩展名数组（例如 `['csv', 'tsv']`），大小写不敏感，可带或不带前导点号。
- **回调入参**：
  - `path`：文件完整路径。
  - `name`：文件名。
  - `ext`：小写扩展名。
  - `content`：文本文件内容（纯文本格式会读取后传入；需要二进制缓冲区的格式可通过其它受控通道处理）。
- **返回值**：
  - `HTMLElement` → 直接挂载到内容区展示。
  - `string` → 作为源码文本交回编辑器/视图显示。
- **匹配顺序**：所有 `.js` 插件按文件名排序加载，多个插件注册同一扩展名时**后加载的优先**（且覆盖内置默认文本视图）。

## 2. 插件可用全局 API

插件运行在渲染进程沙箱上下文中（接收传入的 `api`，即全局 `MI`），可直接调用以下接口：

| API | 说明 |
| --- | --- |
| `api.registerRenderer(exts, fn)` / `MI.registerRenderer(exts, fn)` | 注册扩展名自定义渲染器 |
| `MI.toast(msg, type, opts)` | 底部通知提示（`type` 支持 `'ok'` / `'err'`） |
| `MI.copyText(text)` | 复制文本到系统剪贴板 |
| `window.myIDE.fs.readFile(path)` | 读取文件内容（受控 IPC；`window.myIDE` 为兼容性保留的全局桥接对象） |
| `window.myIDE.fs.readDir(path, showHidden)` | 列出指定目录条目 |
| `window.myIDE.clip.copy(text)` | 通过主进程剪贴板通道复制文本 |

## 3. 内置示例与注意事项

- 仓库内置 [`csv.js`](csv.js) 作为完整参考实现，演示如何将 `.csv` / `.tsv` 文本解析并渲染为结构化表格。
- 插件运行在渲染进程，无法直接使用 Node.js `fs` 读写磁盘，文件读取请统一走 `window.myIDE.fs.*`。
- 单个插件语法或运行报错不会拖垮主程序，异常会捕获并弹出 `toast` 提示同时记录到控制台。
