use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{Manager, RunEvent, State};

struct BackendState {
    port: u16,
    child: Mutex<Option<Child>>,
    dolt_child: Mutex<Option<Child>>,
}

fn is_project_root(path: &Path) -> bool {
    path.join("backend").join("app").join("main.py").is_file()
}

fn find_project_root() -> Result<PathBuf, String> {
    if let Ok(env_root) = std::env::var("RUNWAY_ROOT") {
        let p = PathBuf::from(env_root);
        if is_project_root(&p) {
            return Ok(p);
        }
    }

    if let Ok(exe) = std::env::current_exe() {
        for ancestor in exe.ancestors() {
            if is_project_root(ancestor) {
                return Ok(ancestor.to_path_buf());
            }
        }
    }

    if let Ok(cwd) = std::env::current_dir() {
        for ancestor in cwd.ancestors() {
            if is_project_root(ancestor) {
                return Ok(ancestor.to_path_buf());
            }
        }
    }

    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    if let Some(parent) = manifest_dir.parent() {
        if is_project_root(parent) {
            return Ok(parent.to_path_buf());
        }
    }

    Err("Could not locate Runway project root (backend/app/main.py). Set RUNWAY_ROOT.".into())
}

fn pick_free_port() -> Result<u16, String> {
    let listener =
        TcpListener::bind("127.0.0.1:0").map_err(|e| format!("Failed to bind local port: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("Failed to read local port: {e}"))?
        .port();
    Ok(port)
}

fn find_python(root: &Path) -> PathBuf {
    #[cfg(windows)]
    let venv_py = root.join(".venv").join("Scripts").join("python.exe");
    #[cfg(not(windows))]
    let venv_py = root.join(".venv").join("bin").join("python3");

    if venv_py.is_file() {
        return venv_py;
    }

    #[cfg(windows)]
    return PathBuf::from("python");
    #[cfg(not(windows))]
    return PathBuf::from("python3");
}

struct DoltLaunchConfig {
    mode: String,
    host: String,
    port: u16,
}

fn read_dolt_launch_config(root: &Path, has_local_dolt: bool) -> DoltLaunchConfig {
    let default_mode = if has_local_dolt { "local" } else { "docker" };
    let mut cfg = DoltLaunchConfig {
        mode: std::env::var("DOLT_MODE").unwrap_or_else(|_| default_mode.to_string()),
        host: std::env::var("DOLT_HOST").unwrap_or_else(|_| "127.0.0.1".to_string()),
        port: std::env::var("DOLT_PORT")
            .ok()
            .and_then(|v| v.parse::<u16>().ok())
            .unwrap_or(3307),
    };

    let cfg_path = root.join("data").join(".dolt_config.json");
    if let Ok(raw) = std::fs::read_to_string(&cfg_path) {
        if let Ok(json) = serde_json::from_str::<serde_json::Value>(&raw) {
            if std::env::var("DOLT_MODE").is_err() {
                if let Some(m) = json.get("mode").and_then(|v| v.as_str()) {
                    if matches!(m, "local" | "docker" | "remote") {
                        cfg.mode = m.to_string();
                    }
                }
            }
            if std::env::var("DOLT_HOST").is_err() {
                if let Some(h) = json.get("host").and_then(|v| v.as_str()) {
                    if !h.trim().is_empty() {
                        cfg.host = h.trim().to_string();
                    }
                }
            }
            if std::env::var("DOLT_PORT").is_err() {
                if let Some(p) = json.get("port").and_then(|v| v.as_u64()) {
                    if (1..=65535).contains(&p) {
                        cfg.port = p as u16;
                    }
                }
            }
        }
    }
    cfg
}

fn find_dolt_binary(root: &Path) -> Option<PathBuf> {
    #[cfg(windows)]
    let exe_name = "dolt.exe";
    #[cfg(not(windows))]
    let exe_name = "dolt";

    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let sidecar = dir.join(exe_name);
            if sidecar.is_file() {
                return Some(sidecar);
            }
        }
    }

    let binaries_dir = root.join("src-tauri").join("binaries");
    if let Ok(entries) = std::fs::read_dir(&binaries_dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_file() {
                if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
                    if name.starts_with("dolt") {
                        return Some(path);
                    }
                }
            }
        }
    }

    None
}

fn is_port_open(host: &str, port: u16) -> bool {
    let Ok(addr) = format!("{host}:{port}").parse::<SocketAddr>() else {
        return false;
    };
    TcpStream::connect_timeout(&addr, Duration::from_millis(250)).is_ok()
}

fn ensure_dolt_running(root: &Path, dolt_bin: Option<&Path>) -> Option<Child> {
    let cfg = read_dolt_launch_config(root, dolt_bin.is_some());
    if cfg.mode == "remote" {
        return None;
    }

    if is_port_open(&cfg.host, cfg.port) {
        return None;
    }

    if cfg.mode == "local" {
        let bin = dolt_bin?;
        let data_dir = root.join("data").join("dolt");
        let _ = std::fs::create_dir_all(&data_dir);
        let bind_host = if matches!(cfg.host.as_str(), "127.0.0.1" | "localhost" | "0.0.0.0") {
            cfg.host.as_str()
        } else {
            "127.0.0.1"
        };
        let port_str = cfg.port.to_string();

        let mut cmd = Command::new(bin);
        cmd.args([
            "sql-server",
            "--host",
            bind_host,
            "--port",
            &port_str,
            "--data-dir",
        ])
        .arg(&data_dir)
        .env("DOLT_ROOT_PATH", &data_dir)
        .current_dir(root)
        .stdout(Stdio::null())
        .stderr(Stdio::null());

        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x08000000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        if let Ok(child) = cmd.spawn() {
            let deadline = Instant::now() + Duration::from_secs(8);
            while Instant::now() < deadline {
                if is_port_open(bind_host, cfg.port) {
                    return Some(child);
                }
                std::thread::sleep(Duration::from_millis(150));
            }
            return Some(child);
        }
        return None;
    }

    if cfg.mode == "docker" && root.join("docker-compose.yml").is_file() {
        let _ = Command::new("docker")
            .args(["compose", "up", "-d"])
            .current_dir(root)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
    None
}

fn spawn_backend(root: &Path, port: u16, dolt_bin: Option<&Path>) -> Result<Child, String> {
    let python = find_python(root);
    let port_str = port.to_string();

    let mut cmd = Command::new(&python);
    cmd.args([
        "-m",
        "uvicorn",
        "backend.app.main:app",
        "--host",
        "127.0.0.1",
        "--port",
        &port_str,
    ])
    .current_dir(root)
    .stdout(Stdio::inherit())
    .stderr(Stdio::inherit());

    if let Some(bin) = dolt_bin {
        cmd.env("RUNWAY_DOLT_BIN", bin);
    }

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    cmd.spawn()
        .map_err(|e| format!("Failed to start Python backend ({}): {e}", python.display()))
}

#[tauri::command]
fn get_api_base(state: State<'_, BackendState>) -> Result<String, String> {
    let addr: SocketAddr = format!("127.0.0.1:{}", state.port)
        .parse()
        .map_err(|e| format!("Invalid address: {e}"))?;
    let deadline = Instant::now() + Duration::from_secs(15);

    while Instant::now() < deadline {
        if TcpStream::connect_timeout(&addr, Duration::from_millis(150)).is_ok() {
            return Ok(format!("http://127.0.0.1:{}", state.port));
        }

        if let Ok(mut guard) = state.child.lock() {
            if let Some(child) = guard.as_mut() {
                if let Ok(Some(status)) = child.try_wait() {
                    return Err(format!("Backend exited unexpectedly with status {status}"));
                }
            }
        }

        std::thread::sleep(Duration::from_millis(100));
    }

    Err("Timed out waiting for Runway backend to start.".into())
}

pub fn run() {
    let root = find_project_root().expect("Failed to locate Runway project root");
    let port = pick_free_port().expect("Failed to allocate local port");
    let dolt_bin = find_dolt_binary(&root);
    let dolt_child = ensure_dolt_running(&root, dolt_bin.as_deref());
    let child = spawn_backend(&root, port, dolt_bin.as_deref()).expect("Failed to start Runway backend");

    let app = tauri::Builder::default()
        .manage(BackendState {
            port,
            child: Mutex::new(Some(child)),
            dolt_child: Mutex::new(dolt_child),
        })
        .invoke_handler(tauri::generate_handler![get_api_base])
        .build(tauri::generate_context!())
        .expect("Error building Runway desktop application");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            let state = app_handle.state::<BackendState>();
            if let Ok(mut guard) = state.child.lock() {
                if let Some(mut child) = guard.take() {
                    let _ = child.kill();
                    let _ = child.wait();
                }
            };
            if let Ok(mut guard) = state.dolt_child.lock() {
                if let Some(mut child) = guard.take() {
                    let _ = child.kill();
                    let _ = child.wait();
                }
            };
        }
    });
}
