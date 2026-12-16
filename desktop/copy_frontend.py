"""Copy the browser app into the desktop window. The originals stay where they are."""

from pathlib import Path
import shutil

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
DEST = HERE / "frontend"
FILES = ("index.html", "app.css", "app.js", "detect.js", "i18n.js", "demo.png")

DEST.mkdir(exist_ok=True)
for name in FILES:
    shutil.copy2(ROOT / name, DEST / name)
print("frontend copied")
