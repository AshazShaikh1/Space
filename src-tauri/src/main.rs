// Prevents an extra console window on Windows in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::thread;
use std::time::Duration;
use tauri::{Manager, RunEvent};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

const BACKEND_ADDR: &str = "127.0.0.1:8742";
#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

struct BackendSidecar(Mutex<Option<Child>>);

#[tauri::command]
fn get_relaunch_info() -> Option<(String, String)> {
    let exe = std::env::current_exe().ok()?;
    let exe_str = exe.to_string_lossy().to_string();
    let cwd_str = find_project_root()
        .or_else(|| exe.parent().map(|p| p.to_path_buf()))
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_default();
    Some((exe_str, cwd_str))
}

fn is_backend_reachable() -> bool {
    let Ok(addr) = BACKEND_ADDR.parse::<SocketAddr>() else {
        return false;
    };
    TcpStream::connect_timeout(&addr, Duration::from_millis(250)).is_ok()
}

fn find_project_root() -> Option<PathBuf> {
    if let Ok(explicit) = std::env::var("SPACE_ROOT") {
        let p = PathBuf::from(explicit);
        if p.join("backend").join("main.py").is_file() {
            return Some(p);
        }
    }

    let mut search_bases: Vec<PathBuf> = Vec::new();
    if let Ok(cwd) = std::env::current_dir() {
        search_bases.push(cwd);
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            search_bases.push(parent.to_path_buf());
        }
    }
    search_bases.push(PathBuf::from(env!("CARGO_MANIFEST_DIR")));

    for base in search_bases {
        let mut cursor: Option<&Path> = Some(base.as_path());
        while let Some(dir) = cursor {
            if dir.join("backend").join("main.py").is_file() {
                return Some(dir.to_path_buf());
            }
            cursor = dir.parent();
        }
    }
    None
}

fn find_bundled_backend() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let dir = exe.parent()?;
    for candidate in [
        dir.join("space-backend.exe"),
        dir.join("resources").join("space-backend.exe"),
    ] {
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

fn spawn_backend_sidecar() -> Option<Child> {
    if is_backend_reachable() {
        return None;
    }

    let mut cmd = if let Some(bundled_bin) = find_bundled_backend() {
        let mut c = Command::new(&bundled_bin);
        if let Some(parent) = bundled_bin.parent() {
            c.current_dir(parent);
        }
        c
    } else {
        let root = find_project_root()?;
        let venv_python = root.join("backend").join(".venv").join("Scripts").join("python.exe");
        let venv_pythonw = root.join("backend").join(".venv").join("Scripts").join("pythonw.exe");
        let python_bin: PathBuf = if venv_python.is_file() {
            venv_python
        } else if venv_pythonw.is_file() {
            venv_pythonw
        } else {
            PathBuf::from("python")
        };

        let mut c = Command::new(&python_bin);
        c.args([
            "-m",
            "uvicorn",
            "backend.main:app",
            "--host",
            "127.0.0.1",
            "--port",
            "8742",
            "--no-use-colors",
        ])
        .current_dir(&root);
        c
    };

    cmd.stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());

    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let child = cmd.spawn().ok()?;

    // Wait briefly so the UI sees /api/games ready on first load
    for _ in 0..40 {
        if is_backend_reachable() {
            break;
        }
        thread::sleep(Duration::from_millis(150));
    }

    Some(child)
}

fn main() {
    let app = tauri::Builder::default()
        .manage(BackendSidecar(Mutex::new(None)))
        .invoke_handler(tauri::generate_handler![get_relaunch_info])
        .setup(|app| {
            let start_minimized = std::env::args().any(|arg| arg == "--minimized");
            let spawned = spawn_backend_sidecar();
            let state = app.state::<BackendSidecar>();
            if let Ok(mut guard) = state.0.lock() {
                *guard = spawned;
            }
            if let Some(win) = app.get_webview_window("main") {
                if start_minimized {
                    let _ = win.set_fullscreen(false);
                    let _ = win.minimize();
                } else {
                    let _ = win.show();
                    let _ = win.set_focus();
                }
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building Space Tauri application");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            let child_opt = {
                let state = app_handle.state::<BackendSidecar>();
                state.0.lock().ok().and_then(|mut guard| guard.take())
            };
            if let Some(mut child) = child_opt {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    });
}
