use std::collections::hash_map::RandomState;
use std::hash::{BuildHasher, Hasher};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::Manager;

struct ServerProcess(Mutex<Option<Child>>);

struct ServerInfo {
    child: Child,
    url: String,
}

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

fn free_loopback_port() -> Option<u16> {
    TcpListener::bind(("127.0.0.1", 0))
        .ok()?
        .local_addr()
        .ok()
        .map(|address| address.port())
}

fn random_token() -> String {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let mut token = String::with_capacity(32);
    for _ in 0..2 {
        let mut hasher = RandomState::new().build_hasher();
        hasher.write_u128(nanos);
        hasher.write_u32(std::process::id());
        hasher.write_u128(Instant::now().elapsed().as_nanos());
        token.push_str(&format!("{:016x}", hasher.finish()));
    }
    token
}

fn start_server(root: &Path) -> Option<ServerInfo> {
    let port = free_loopback_port()?;
    let token = random_token();
    let handshake = std::env::temp_dir().join(format!("draftpick-{token}.handshake"));
    let log_path = std::env::temp_dir().join("draftpick-server.log");
    let stdout = std::fs::File::create(&log_path).ok();
    let stderr = stdout.as_ref().and_then(|file| file.try_clone().ok());
    let port_arg = port.to_string();

    let mut command = Command::new(resolve_node());
    command
        .args(["server.mjs", "--port", &port_arg, "--host", "127.0.0.1"])
        .current_dir(root)
        .env("DRAFTPICK_DESKTOP", "1")
        .env("DRAFTPICK_TOKEN", &token)
        .env("DRAFTPICK_HANDSHAKE", &handshake)
        .stdin(Stdio::null())
        .stdout(stdout.map(Stdio::from).unwrap_or_else(Stdio::null))
        .stderr(stderr.map(Stdio::from).unwrap_or_else(Stdio::null));

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }

    let mut child = match command.spawn() {
        Ok(child) => child,
        Err(error) => {
            let _ = std::fs::write(&log_path, format!("Impossible de lancer Node.js : {error}\n"));
            return None;
        }
    };

    // The server writes the per-launch nonce only after it successfully listens.
    // A stale/foreign listener cannot know it, so it is never loaded as the UI.
    let deadline = Instant::now() + Duration::from_secs(12);
    while Instant::now() < deadline {
        if let Ok(value) = std::fs::read_to_string(&handshake) {
            if value.trim() == token {
                let _ = std::fs::remove_file(&handshake);
                return Some(ServerInfo {
                    child,
                    url: format!("http://127.0.0.1:{port}/#token={token}"),
                });
            }
        }
        std::thread::sleep(Duration::from_millis(150));
    }

    let _ = child.kill();
    let _ = std::fs::remove_file(&handshake);
    None
}

fn create_window(app: &mut tauri::App, external_url: Option<String>) -> tauri::Result<()> {
    let window = if let Some(url) = external_url.and_then(|value| value.parse().ok()) {
        tauri::WebviewWindowBuilder::new(app, "main", tauri::WebviewUrl::External(url))
    } else {
        tauri::WebviewWindowBuilder::new(app, "main", tauri::WebviewUrl::App("index.html".into()))
    };

    let window = window
        .title("DraftPick")
        .theme(Some(tauri::Theme::Dark))
        .inner_size(1200.0, 720.0)
        .min_inner_size(980.0, 620.0)
        .visible(true)
        .center()
        .build();
    window?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .setup(|app| {
            let root = project_root(app);
            let server = root.as_deref().and_then(start_server);
            let external_url = server.as_ref().map(|info| info.url.clone());
            let child = server.map(|info| info.child);
            app.manage(ServerProcess(Mutex::new(child)));
            create_window(app, external_url)?;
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
