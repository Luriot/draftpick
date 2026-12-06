use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::Manager;

const LOCAL_URL: &str = "http://127.0.0.1:4711";

struct ServerProcess(Mutex<Option<Child>>);

fn project_root(app: &tauri::App) -> Option<PathBuf> {
    // Développement / lancement depuis le dépôt : le serveur est à côté de src-tauri.
    let manifest_root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .map(Path::to_path_buf);
    if let Some(root) = manifest_root {
        if root.join("server.mjs").is_file() {
            return Some(root);
        }
    }

    // Lancement portable : fichiers à côté de l'exécutable.
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            if dir.join("server.mjs").is_file() {
                return Some(dir.to_path_buf());
            }
        }
    }

    // Installation empaquetée : ressources Tauri.
    if let Ok(resources) = app.path().resource_dir() {
        for candidate in [resources.clone(), resources.join("resources")] {
            if candidate.join("server.mjs").is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

fn port_open() -> bool {
    let addr = std::net::SocketAddr::from(([127, 0, 0, 1], 4711));
    TcpStream::connect_timeout(&addr, Duration::from_millis(250)).is_ok()
}

fn resolve_node() -> String {
    if let Ok(path) = std::env::var("DRAFTPICK_NODE") {
        if Path::new(&path).is_file() {
            return path;
        }
    }
    for base in ["ProgramFiles", "LOCALAPPDATA", "ProgramFiles(x86)"] {
        if let Ok(dir) = std::env::var(base) {
            let suffix = if base == "LOCALAPPDATA" {
                "Programs/nodejs/node.exe"
            } else {
                "nodejs/node.exe"
            };
            let candidate = Path::new(&dir).join(suffix);
            if candidate.is_file() {
                return candidate.to_string_lossy().to_string();
            }
        }
    }
    "node".to_string()
}

fn start_server(root: &Path) -> Option<Child> {
    if port_open() {
        return None;
    }

    let log_path = std::env::temp_dir().join("draftpick-server.log");
    let stdout = std::fs::File::create(&log_path).ok();
    let stderr = stdout.as_ref().and_then(|file| file.try_clone().ok());

    let mut command = Command::new(resolve_node());
    command
        .arg("server.mjs")
        .current_dir(root)
        .env("DRAFTPICK_DESKTOP", "1")
        .stdin(Stdio::null())
        .stdout(stdout.map(Stdio::from).unwrap_or_else(Stdio::null))
        .stderr(stderr.map(Stdio::from).unwrap_or_else(Stdio::null));

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }

    let child = match command.spawn() {
        Ok(child) => child,
        Err(error) => {
            let _ = std::fs::write(&log_path, format!("Impossible de lancer Node.js : {error}\n"));
            return None;
        }
    };

    let deadline = Instant::now() + Duration::from_secs(12);
    while Instant::now() < deadline {
        if port_open() {
            return Some(child);
        }
        std::thread::sleep(Duration::from_millis(150));
    }
    Some(child)
}

fn create_window(app: &mut tauri::App, external: bool) -> tauri::Result<()> {
    let window = if external {
        let url = LOCAL_URL.parse().expect("URL locale invalide");
        tauri::WebviewWindowBuilder::new(app, "main", tauri::WebviewUrl::External(url))
    } else {
        tauri::WebviewWindowBuilder::new(app, "main", tauri::WebviewUrl::App("index.html".into()))
    };

    window
        .title("DraftPick")
        .theme(Some(tauri::Theme::Dark))
        .inner_size(1200.0, 720.0)
        .min_inner_size(980.0, 620.0)
        .center()
        .build()?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .setup(|app| {
            let root = project_root(app);
            let child = root.as_deref().and_then(start_server);
            app.manage(ServerProcess(Mutex::new(child)));
            create_window(app, port_open())?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("échec de la construction de DraftPick");

    app.run(|app_handle, event| {
        if let tauri::RunEvent::Exit = event {
            if let Some(state) = app_handle.try_state::<ServerProcess>() {
                if let Ok(mut child) = state.0.lock() {
                    if let Some(mut process) = child.take() {
                        let _ = process.kill();
                    }
                }
            }
        }
    });
}
