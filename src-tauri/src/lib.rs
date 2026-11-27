use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{Manager, RunEvent, State};

struct BackendState {
    port: u16,
    child: Mutex<Option<Child>>,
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

fn ensure_dolt_running(root: &Path) {
    let dolt_addr: SocketAddr = "127.0.0.1:3307".parse().unwrap();
    if TcpStream::connect_timeout(&dolt_addr, Duration::from_millis(250)).is_ok() {
        return;
    }
    if root.join("docker-compose.yml").is_file() {
        let _ = Command::new("docker")
            .args(["compose", "up", "-d"])
            .current_dir(root)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
}

fn spawn_backend(root: &Path, port: u16) -> Result<Child, String> {
    ensure_dolt_running(root);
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
    let child = spawn_backend(&root, port).expect("Failed to start Runway backend");

    let app = tauri::Builder::default()
        .manage(BackendState {
            port,
            child: Mutex::new(Some(child)),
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
        }
    });
}
