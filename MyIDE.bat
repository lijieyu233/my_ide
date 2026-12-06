@echo off
title My IDE 编辑器
cd /d "%~dp0"

echo.
echo  ============================================
echo    My IDE - 私人定制轻量编辑器
echo  ============================================
echo.

rem ---- 检测 Node.js ----
where node >nul 2>nul
if errorlevel 1 (
  echo  [错误] 未检测到 Node.js，请先到 https://nodejs.org 安装后重试。
  pause
exit /b 1
)

rem ---- Electron 二进制镜像（国内加速，防下载失败）----
set ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/

rem ---- 首次运行：检测 electron.exe 是否存在（而非仅目录）----
if not exist "node_modules\electron\dist\electron.exe" (
  echo  [首次运行] 正在安装依赖，约 1-2 分钟，请耐心等待...
  echo.
  call npm install --no-audit --no-fund --registry=https://registry.npmmirror.com
  if errorlevel 1 (
    echo.
    echo  [错误] 依赖安装失败，请检查网络后重新运行本脚本。
    pause
    exit /b 1
  )
  if not exist "node_modules\electron\dist\electron.exe" (
    echo.
    echo  [错误] Electron 二进制下载失败，正在重试安装 electron...
    call npm install electron --force --no-audit --no-fund --registry=https://registry.npmmirror.com
    if errorlevel 1 (
      echo  [错误] Electron 仍安装失败，请检查网络（需要访问 npmmirror.com）。
      pause
      exit /b 1
    )
  )
  echo.
  echo  [安装完成]
  echo.
)

rem ---- 启动应用（禁用 GPU 沙箱，无阻塞拉起后自动关闭本批处理窗口）----
set ELECTRON_RUN_AS_NODE=
set ELECTRON_ENABLE_LOGGING=1
set ELECTRON_DISABLE_SECURITY_WARNINGS=1
echo  [提示] 正在启动 KiraKira，本窗口将自动关闭...
echo.
start "" /D "%~dp0" "node_modules\electron\dist\electron.exe" . --disable-gpu --no-sandbox
if errorlevel 1 (
  echo.
  echo  [错误] KiraKira 启动失败！请检查依赖或目录完整性后重试。
  pause
)
