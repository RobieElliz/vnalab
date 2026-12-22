@echo off
setlocal
cd /d "%~dp0"
title VNA Lab
echo.
if not exist "vnalab.exe" (
  echo   vnalab.exe is missing from this folder.
  echo.
  pause
  exit /b 1
)
vnalab.exe %*
echo.
echo   VNA Lab stopped.
pause
