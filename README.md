# Pixel 1:1

Restore upscaled pixel art back to its original 1:1 grid.

A local tool: drop a screenshot, detect the pixel grid, rebuild the sprite, save a 1:1 PNG. Same UI in the browser and as a Windows app.

**Author:** Daniil13331

[Download for Windows](dist/Pixel11-1.0.0-windows.exe) · `Pixel11-1.0.0-windows.exe` · about 4.4 MB

![Pixel 1:1](screenshots/window.png)

Windows 10 or 11. Needs [WebView2](https://developer.microsoft.com/microsoft-edge/webview2/) (already installed on most PCs). The exe is unsigned, so Windows may show “Unknown publisher”.

## What it does

- Detects the source pixel size on an upscaled image (nearest-neighbor screenshots)
- Rebuilds a crisp 1:1 sprite
- Manual grid: cell size, offset, square pixels, round cell
- Crop empty / flat background (eyedropper)
- Palette: swatches, eyedropper, copy hex, download `.gpl`
- History: Ctrl+Z / Ctrl+Y, also works on a Russian keyboard
- Folder batch: one 1:1 PNG per image into `pixel-1to1/`
- Drag and drop a file onto the window
- Languages: English, Russian, Chinese, Italian, German, Japanese, Portuguese, French, Polish

## Run

| | |
|---|---|
| Windows app | `Приложение.bat` or `dist/Pixel11-1.0.0-windows.exe` |
| Browser | `Запуск.bat` or open `index.html` (no server) |
| Rebuild the exe | `Собрать.bat` |

The browser build is the same UI. Folder write-to-disk is a desktop feature; in the browser you download the PNG.

## Project layout

```
E:\Pixel\
  index.html, app.css, app.js   UI
  detect.js                     grid detection + reconstruct
  i18n.js                       translations
  demo.png                      demo sprite
  dist\Pixel11-1.0.0-windows.exe
  desktop\                      Tauri + Rust window
  screenshots\
  Запуск.bat / Приложение.bat / Собрать.bat
```

## Build from source

Needs Node.js, Rust (`rustup`), and Python 3 (`py -3`).

```bat
cd desktop
npm install
npm run build
```

`Собрать.bat` does that and copies the exe into `dist\`. Cargo output stays in `E:\pixel11-build6` so the project folder stays small.

## Stack

HTML / CSS / JS · Tauri 2 · Rust · WebView2

## License

[PolyForm Noncommercial 1.0.0](LICENSE). Use and change it for free. Do not sell it. Credit is welcome, not required.
