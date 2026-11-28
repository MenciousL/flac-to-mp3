@echo off
chcp 65001 >nul
title 音频转换工具（FLAC / NCM / MFLAC → MP3）
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo [错误] 未检测到 Node.js。
  echo 请先安装 Node.js 18 或更高版本：https://nodejs.org/
  pause
  exit /b 1
)

if not exist "node_modules\express" (
  echo [1/3] 首次运行，正在安装依赖...
  call npm install --no-audit --no-fund
  if errorlevel 1 (
    echo [错误] 依赖安装失败，请检查网络后重试。
    pause
    exit /b 1
  )
) else (
  echo [1/3] 依赖已就绪
)

if not exist "bin\ffmpeg.exe" (
  echo [2/3] 正在下载 ffmpeg（约 80 MB，仅首次需要）...
  call npm run fetch-ffmpeg
  if errorlevel 1 (
    echo [错误] ffmpeg 下载失败。可以手动下载 ffmpeg.exe 放到 bin\ 目录后重新运行。
    pause
    exit /b 1
  )
) else (
  echo [2/3] ffmpeg 已就绪
)

echo [3/3] 启动服务，浏览器将自动打开...
set AUTO_OPEN=1
node server.js

echo.
echo 服务已退出。
pause
