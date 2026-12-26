@echo off
chcp 65001 >nul
setlocal
title Void

if not exist "%~dp0app\package.json" (
  echo 找不到 app 文件夹，这个文件似乎被移动了。
  echo Can't find the app folder — this file may have been moved out of the repo.
  pause
  exit /b 1
)

cd /d "%~dp0app"

rem Already running? Item 3.18: "running it again while the app is up just
rem opens the browser" — no second server, no duplicate windows.
curl -sf http://localhost:3000/health >nul 2>&1
if %errorlevel%==0 (
  start "" http://localhost:5173
  exit /b 0
)

if not exist node_modules (
  echo 正在安装依赖，请稍候…… / Installing dependencies, please wait...
  call npm install
  if errorlevel 1 goto :installfail
)

rem npm run dev brings up Postgres and migrates itself (scripts/ensure-db.mjs)
rem before starting the server — if that fails, its own window (left open
rem with /k) shows the real error, in whatever language ensure-db.mjs used.
start "Void server" /d "%cd%" cmd /k "npm run dev"

echo 正在启动 Void，请稍候…… / Starting Void, please wait...
set TRIES=0
:wait
set /a TRIES+=1
if %TRIES% GTR 90 goto :timeout
timeout /t 1 /nobreak >nul
curl -sf http://localhost:3000/health >nul 2>&1
if not %errorlevel%==0 goto :wait

start "" http://localhost:5173
exit /b 0

:timeout
echo.
echo Void 没能在预期时间内启动。请查看另一个弹出的窗口中的错误信息。
echo Void did not start in time. Check the other window that opened for an error message.
pause
exit /b 1

:installfail
echo.
echo 安装依赖失败。请确认已安装 Node.js（https://nodejs.org），然后重试。
echo Failed to install dependencies. Make sure Node.js is installed (https://nodejs.org), then try again.
pause
exit /b 1
