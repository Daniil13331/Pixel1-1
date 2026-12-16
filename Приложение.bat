@echo off
set "EXE=%~dp0dist\Pixel11-1.0.0-windows.exe"
if not exist "%EXE%" (
  echo Нет файла dist\Pixel11-1.0.0-windows.exe
  echo Сначала запусти Собрать.bat
  pause
  exit /b 1
)
start "" "%EXE%"
