@echo off
set "PATH=%USERPROFILE%\.cargo\bin;%PATH%"
set "CARGO_TARGET_DIR=E:\pixel11-build6"
cd /d "%~dp0desktop"
if not exist "node_modules\@tauri-apps\cli" call npm install
call npm run build
if errorlevel 1 (
  echo Build failed. See the log above.
  pause
  exit /b 1
)
cd /d "%~dp0"
if not exist dist mkdir dist
copy /Y "E:\pixel11-build6\release\pixel11.exe" "%~dp0dist\Pixel11-1.0.0-windows.exe" >nul
echo.
echo Done: dist\Pixel11-1.0.0-windows.exe
pause
