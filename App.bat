@echo off
set "EXE=%~dp0dist\Pixel_windows.exe"
if not exist "%EXE%" (
  echo Missing dist\Pixel_windows.exe
  echo Run Build.bat first.
  pause
  exit /b 1
)
start "" "%EXE%"
