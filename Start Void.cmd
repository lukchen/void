@echo off
chcp 65001 >nul
setlocal
title Void

if not exist "%~dp0app\package.json" (
  echo 找不到 app 文件夹，这个文件似乎被移动了。
  echo Can't find the app folder. This file may have been moved.
  pause
  exit /b 1
)
where node >nul 2>&1
if errorlevel 1 (
  echo 请先安装 Node.js：https://nodejs.org
  echo Install Node.js first: https://nodejs.org
  pause
  exit /b 1
)

rem Item 3.46: this window shows progress and closes by itself. Void keeps
rem running out of sight; "Stop Void.cmd" or Settings stops it.
cd /d "%~dp0app"
node scripts\launch.mjs %*
if errorlevel 1 (
  pause
  exit /b 1
)
exit /b 0
