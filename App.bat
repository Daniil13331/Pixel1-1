@echo off
set "EXE=%~dp0dist\Pixel11-1.0.0-windows.exe"
if not exist "%EXE%" (
  echo Missing dist\Pixel11-1.0.0-windows.exe
  echo Run Build.bat first.
  pause
  exit /b 1
)
start "" "%EXE%"
