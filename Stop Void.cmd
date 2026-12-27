@echo off
chcp 65001 >nul
setlocal
title Void
cd /d "%~dp0app"
node scripts\stop.mjs
"%SystemRoot%\System32\timeout.exe" /t 4 >nul
