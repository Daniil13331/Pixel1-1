use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::Serialize;

static ROOT: Mutex<Option<PathBuf>> = Mutex::new(None);

#[derive(Serialize)]
struct ListedImage {
    name: String,
    path: String,
}

fn set_root(path: PathBuf) {
    if let Ok(mut root) = ROOT.lock() {
        *root = Some(path);
    }
}

fn root_dir() -> Result<PathBuf, String> {
    let root = ROOT.lock().map_err(|_| "folder lock")?.clone().ok_or("no folder")?;
    root.canonicalize().map_err(|e| e.to_string())
}

fn under_root(path: &Path) -> Result<PathBuf, String> {
    let root = root_dir()?;
    let full = if path.is_absolute() {
        path.to_path_buf()
    } else {
        root.join(path)
    };
    if full.exists() {
        let canon = full.canonicalize().map_err(|e| e.to_string())?;
        if !canon.starts_with(&root) {
            return Err("outside folder".into());
        }
        return Ok(canon);
    }
    let parent = full.parent().ok_or("bad path")?;
    std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let parent = parent.canonicalize().map_err(|e| e.to_string())?;
    if !parent.starts_with(&root) {
        return Err("outside folder".into());
    }
    let name = full.file_name().ok_or("bad path")?;
    Ok(parent.join(name))
}

#[tauri::command]
fn pick_folder() -> Option<String> {
    let picked = rfd::FileDialog::new()
        .set_title("Pixel 1:1")
        .pick_folder()?;
    set_root(picked.clone());
    Some(picked.to_string_lossy().to_string())
}

#[tauri::command]
fn list_images(folder: String) -> Result<Vec<ListedImage>, String> {
    let dir = PathBuf::from(&folder);
    let dir = dir.canonicalize().map_err(|e| e.to_string())?;
    set_root(dir.clone());
    let mut out = Vec::new();
    for entry in std::fs::read_dir(&dir).map_err(|e| e.to_string())?.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let ext = path
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if !matches!(ext.as_str(), "png" | "jpg" | "jpeg" | "webp" | "gif" | "bmp") {
            continue;
        }
        out.push(ListedImage {
            name: entry.file_name().to_string_lossy().to_string(),
            path: path.to_string_lossy().to_string(),
        });
    }
    out.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    Ok(out)
}

#[tauri::command]
fn read_dropped(path: String) -> Result<Vec<u8>, String> {
    let path = PathBuf::from(path);
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !matches!(ext.as_str(), "png" | "jpg" | "jpeg" | "webp" | "gif" | "bmp") {
        return Err("not an image".into());
    }
    let meta = std::fs::metadata(&path).map_err(|e| e.to_string())?;
    if !meta.is_file() || meta.len() > 64 * 1024 * 1024 {
        return Err("file too large".into());
    }
    std::fs::read(path).map_err(|e| e.to_string())
}

#[tauri::command]
fn read_file(path: String) -> Result<Vec<u8>, String> {
    let path = under_root(Path::new(&path))?;
    std::fs::read(path).map_err(|e| e.to_string())
}

#[tauri::command]
fn write_file(path: String, bytes: Vec<u8>) -> Result<String, String> {
    let path = under_root(Path::new(&path))?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
fn save_file(name: String, bytes: Vec<u8>) -> Result<Option<String>, String> {
    let path = rfd::FileDialog::new().set_file_name(&name).save_file();
    let Some(path) = path else {
        return Ok(None);
    };
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
    Ok(Some(path.to_string_lossy().to_string()))
}

#[tauri::command]
fn open_folder(path: String) -> Result<(), String> {
    let path = under_root(Path::new(&path))?;
    std::process::Command::new("explorer")
        .arg(path)
        .spawn()
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            pick_folder,
            list_images,
            read_dropped,
            read_file,
            write_file,
            save_file,
            open_folder
        ])
        .run(tauri::generate_context!())
        .expect("error while running Pixel 1:1");
}
