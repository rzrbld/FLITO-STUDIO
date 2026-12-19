use std::{
    fs::{self, OpenOptions},
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicBool, AtomicU32, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};

#[cfg(unix)]
use std::os::unix::process::CommandExt;

static BACKEND_PID: AtomicU32 = AtomicU32::new(0);
static INSTALLING: AtomicBool = AtomicBool::new(false);

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, RunEvent, State};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Config {
    pub runtime_dir: String,
    pub flito_dir: String,
    pub data_dir: String,
    pub pixi_path: String,
    /// Interpreter used to run the studio backend. Empty: derive from the pixi runtime layout.
    pub python_path: String,
    pub studio_port: u16,
    pub engine_port: u16,
}

impl Default for Config {
    fn default() -> Self {
        let home = home_dir();
        Self {
            runtime_dir: home.join(".img23d/runtime").to_string_lossy().into(),
            flito_dir: home.join(".img23d/ml-flito").to_string_lossy().into(),
            data_dir: home.join(".img23d/data").to_string_lossy().into(),
            pixi_path: home.join(".pixi/bin/pixi").to_string_lossy().into(),
            python_path: String::new(),
            studio_port: 7317,
            engine_port: 7318,
        }
    }
}

fn home_dir() -> PathBuf {
    std::env::var("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from("."))
}

fn expand_home(path: &str) -> PathBuf {
    let p = Path::new(path);
    if let Ok(stripped) = p.strip_prefix("~") {
        home_dir().join(stripped)
    } else {
        p.to_path_buf()
    }
}

fn config_path() -> PathBuf {
    home_dir().join(".img23d").join("config.json")
}

fn load_config() -> Option<Config> {
    let path = config_path();
    let raw = fs::read_to_string(path).ok()?;
    serde_json::from_str(&raw).ok()
}

fn runtime_python(cfg: &Config) -> PathBuf {
    if !cfg.python_path.trim().is_empty() {
        return expand_home(&cfg.python_path);
    }
    expand_home(&cfg.runtime_dir)
        .join(".pixi/envs/default/bin/python")
}

fn validate_config(cfg: &Config) -> Result<(), String> {
    let flito = expand_home(&cfg.flito_dir);
    let demo = flito.join("demos/flito/fastapi_flito_demo.py");
    if !demo.exists() {
        return Err(format!(
            "FLiTo checkout not found: {} (expected demos/flito/fastapi_flito_demo.py).",
            flito.display()
        ));
    }
    if runtime_python(cfg).exists() {
        return Ok(());
    }
    let manifest = expand_home(&cfg.runtime_dir).join("pixi.toml");
    let pixi = expand_home(&cfg.pixi_path);
    if manifest.exists() && pixi.exists() {
        return Ok(());
    }
    Err(format!(
        "no Python runtime found. Expected {} (or a pixi runtime at {}). Run the engine installer.",
        runtime_python(cfg).display(),
        manifest.display()
    ))
}

#[tauri::command]
fn get_config() -> Option<Config> {
    load_config()
}

#[tauri::command]
fn set_config(mut cfg: Config) -> Result<Config, String> {
    cfg.runtime_dir = expand_home(&cfg.runtime_dir).to_string_lossy().into();
    cfg.flito_dir = expand_home(&cfg.flito_dir).to_string_lossy().into();
    cfg.data_dir = expand_home(&cfg.data_dir).to_string_lossy().into();
    cfg.pixi_path = expand_home(&cfg.pixi_path).to_string_lossy().into();
    cfg.python_path = expand_home(&cfg.python_path).to_string_lossy().into();
    validate_config(&cfg)?;
    let path = config_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let json = serde_json::to_string_pretty(&cfg).map_err(|e| e.to_string())?;
    fs::write(&path, json).map_err(|e| format!("failed to write {}: {e}", path.display()))?;
    Ok(cfg)
}

#[derive(Default)]
struct BackendState {
    child: Mutex<Option<Child>>,
    log: Arc<Mutex<Vec<String>>>,
}

fn log_dir() -> PathBuf {
    let dir = home_dir().join(".img23d").join("logs");
    let _ = fs::create_dir_all(&dir);
    dir
}

fn resolve_backend_dir(app: &AppHandle) -> PathBuf {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join("backend"));
        if let Some(parent) = cwd.parent() {
            candidates.push(parent.join("backend"));
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("backend"));
            candidates.push(dir.join("resources/backend"));
        }
    }
    if let Ok(res) = app.path().resource_dir() {
        candidates.push(res.join("backend"));
        candidates.push(res.join("_up_").join("backend"));
        if let Some(parent) = res.parent() {
            candidates.push(parent.join("backend"));
        }
    }
    candidates
        .into_iter()
        .find(|p| p.join("main.py").exists())
        .unwrap_or_else(|| PathBuf::from("backend"))
}

fn resolve_resource_file(app: &AppHandle, relative: &str) -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join(relative));
        if let Some(parent) = cwd.parent() {
            candidates.push(parent.join(relative));
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join(relative));
            candidates.push(dir.join("resources").join(relative));
        }
    }
    if let Ok(res) = app.path().resource_dir() {
        candidates.push(res.join(relative));
        candidates.push(res.join("_up_").join(relative));
        if let Some(parent) = res.parent() {
            candidates.push(parent.join(relative));
        }
    }
    candidates.into_iter().find(|path| path.exists())
}

fn spawn_log_thread(reader: Box<dyn std::io::Read + Send>, log: Arc<Mutex<Vec<String>>>) {
    std::thread::spawn(move || {
        let file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(log_dir().join("studio-backend.log"));
        let mut file = file.ok();
        let buf = BufReader::new(reader);
        for line in buf.lines().map_while(Result::ok) {
            if let Ok(mut guard) = log.lock() {
                if guard.len() >= 500 {
                    guard.remove(0);
                }
                guard.push(line.clone());
            }
            if let Some(f) = file.as_mut() {
                let _ = writeln!(f, "{line}");
            }
        }
    });
}

fn stop_backend_locked(state: &BackendState) {
    BACKEND_PID.store(0, Ordering::SeqCst);
    if let Ok(mut guard) = state.child.lock() {
        if let Some(mut child) = guard.take() {
            let pid = child.id();
            #[cfg(unix)]
            {
                // pixi run spawns python, which spawns the engine: signal the whole group.
                let _ = Command::new("kill").arg("-TERM").arg(format!("-{pid}")).status();
            }
            #[cfg(not(unix))]
            {
                let _ = child.kill();
            }
            for _ in 0..50 {
                if matches!(child.try_wait(), Ok(Some(_))) {
                    return;
                }
                std::thread::sleep(Duration::from_millis(200));
            }
            #[cfg(unix)]
            {
                let _ = Command::new("kill").arg("-KILL").arg(format!("-{pid}")).status();
            }
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

fn start_backend(app: &AppHandle, cfg: &Config) -> Result<u32, String> {
    validate_config(cfg)?;
    let state = app.state::<BackendState>();
    stop_backend_locked(&state);

    let backend_dir = resolve_backend_dir(app);
    let main_py = backend_dir.join("main.py");
    if !main_py.exists() {
        return Err(format!("studio backend not found: {}", main_py.display()));
    }

    let python = runtime_python(cfg);
    let mut cmd = Command::new(python.clone());
    #[cfg(unix)]
    {
        cmd.process_group(0);
    }
    if python.exists() {
        // Installed runtime: run its interpreter directly (no pixi needed at app runtime).
        cmd.arg(&main_py)
            .arg("--port")
            .arg(cfg.studio_port.to_string())
            .arg("--engine-port")
            .arg(cfg.engine_port.to_string())
            .arg("--flito-dir")
            .arg(expand_home(&cfg.flito_dir))
            .arg("--data-dir")
            .arg(expand_home(&cfg.data_dir));
    } else {
        // Legacy fallback: a pixi-managed runtime that has not been recorded in the config yet.
        let pixi = expand_home(&cfg.pixi_path);
        if !pixi.exists() {
            return Err(format!("no Python runtime at {} and no pixi at {}", python.display(), pixi.display()));
        }
        cmd = Command::new(pixi);
        #[cfg(unix)]
        {
            cmd.process_group(0);
        }
        cmd.arg("run")
            .arg("--manifest-path")
            .arg(expand_home(&cfg.runtime_dir).join("pixi.toml"))
            .arg("python")
            .arg(&main_py)
            .arg("--port")
            .arg(cfg.studio_port.to_string())
            .arg("--engine-port")
            .arg(cfg.engine_port.to_string())
            .arg("--flito-dir")
            .arg(expand_home(&cfg.flito_dir))
            .arg("--data-dir")
            .arg(expand_home(&cfg.data_dir));
    }
    cmd.env("PYTHONUNBUFFERED", "1")
        .current_dir(&backend_dir)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("failed to start studio backend with {}: {e}", python.display()))?;
    let pid = child.id();
    if let Some(stdout) = child.stdout.take() {
        spawn_log_thread(Box::new(stdout), state.log.clone());
    }
    if let Some(stderr) = child.stderr.take() {
        spawn_log_thread(Box::new(stderr), state.log.clone());
    }
    if let Ok(mut guard) = state.child.lock() {
        *guard = Some(child);
    }
    BACKEND_PID.store(pid, Ordering::SeqCst);
    Ok(pid)
}

#[tauri::command]
fn backend_start(app: AppHandle) -> Result<u32, String> {
    let cfg = load_config().ok_or("img23d is not configured yet")?;
    start_backend(&app, &cfg)
}

#[tauri::command]
fn backend_stop(state: State<'_, BackendState>) {
    stop_backend_locked(&state);
}

#[tauri::command]
fn backend_restart(app: AppHandle) -> Result<u32, String> {
    let cfg = load_config().ok_or("img23d is not configured yet")?;
    start_backend(&app, &cfg)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct BackendStatus {
    running: bool,
    pid: Option<u32>,
    port: u16,
}

#[tauri::command]
fn backend_status(state: State<'_, BackendState>) -> BackendStatus {
    let mut running = false;
    let mut pid = None;
    if let Ok(mut guard) = state.child.lock() {
        if let Some(child) = guard.as_mut() {
            running = matches!(child.try_wait(), Ok(None));
            pid = Some(child.id());
            if !running {
                *guard = None;
            }
        }
    }
    let port = load_config().map(|c| c.studio_port).unwrap_or(7317);
    BackendStatus { running, pid, port }
}

#[tauri::command]
fn env_flag(name: String) -> bool {
    std::env::var(&name)
        .map(|value| value == "1" || value.eq_ignore_ascii_case("true"))
        .unwrap_or(false)
}

fn runtime_archive_source() -> Option<String> {
    let from_env = std::env::var("IMG23D_RUNTIME_ARCHIVE")
        .ok()
        .filter(|value| !value.trim().is_empty());
    if from_env.is_some() {
        return from_env;
    }
    let path = home_dir().join(".img23d").join("runtime-archive");
    fs::read_to_string(path)
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
}

#[tauri::command]
fn install_source() -> String {
    if runtime_archive_source().is_some() {
        "archive".into()
    } else {
        "build".into()
    }
}

#[tauri::command]
fn backend_log(state: State<'_, BackendState>) -> Vec<String> {
    state.log.lock().map(|g| g.clone()).unwrap_or_default()
}

#[tauri::command]
fn install_engine(app: AppHandle, archive: Option<String>) -> Result<(), String> {
    if INSTALLING.swap(true, Ordering::SeqCst) {
        return Err("engine installation is already running".into());
    }
    let script = resolve_resource_file(&app, "scripts/setup-runtime.sh")
        .ok_or_else(|| "scripts/setup-runtime.sh not found in the app bundle".to_string())?;
    let archive = archive
        .filter(|value| !value.trim().is_empty())
        .or_else(runtime_archive_source);
    let home = home_dir();

    let mut cmd = Command::new("bash");
    #[cfg(unix)]
    {
        cmd.process_group(0);
    }
    cmd.arg(&script)
        .arg("--flito-dir")
        .arg(home.join(".img23d/ml-flito"))
        .arg("--runtime-dir")
        .arg(home.join(".img23d/runtime"))
        .arg("--data-dir")
        .arg(home.join(".img23d/data"))
        .arg("--yes");
    if let Some(archive) = archive.as_deref() {
        cmd.arg("--from-archive").arg(archive);
    }
    cmd.stdout(Stdio::piped()).stderr(Stdio::piped());

    let mut child = cmd
        .spawn()
        .map_err(|error| format!("failed to start the installer: {error}"))?;
    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    if let Some(stream) = stdout {
        let handle = app.clone();
        std::thread::spawn(move || {
            let _ = handle.emit("install-log", "[img23d] installer started");
            for line in BufReader::new(stream).lines().map_while(Result::ok) {
                let _ = handle.emit("install-log", line);
            }
        });
    }
    if let Some(stream) = stderr {
        let handle = app.clone();
        std::thread::spawn(move || {
            for line in BufReader::new(stream).lines().map_while(Result::ok) {
                let _ = handle.emit("install-log", line);
            }
        });
    }
    std::thread::spawn(move || {
        let status = child.wait();
        INSTALLING.store(false, Ordering::SeqCst);
        match status {
            Ok(status) if status.success() => {
                let _ = app.emit("install-done", ());
            }
            Ok(status) => {
                let _ = app.emit("install-error", format!("installer exited with {status}"));
            }
            Err(error) => {
                let _ = app.emit("install-error", format!("installer failed: {error}"));
            }
        }
    });
    Ok(())
}

#[tauri::command]
fn copy_file(src: String, dst: String) -> Result<(), String> {
    let src = expand_home(&src);
    let dst = expand_home(&dst);
    if let Some(parent) = dst.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::copy(&src, &dst).map_err(|e| format!("copy failed: {e}"))?;
    Ok(())
}

#[tauri::command]
fn write_data_url(path: String, data_url: String) -> Result<(), String> {
    use base64::Engine as _;
    let (_, payload) = data_url
        .split_once(",")
        .ok_or_else(|| "invalid data URL".to_string())?;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(payload.trim())
        .map_err(|e| e.to_string())?;
    let path = expand_home(&path);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(&path, bytes).map_err(|e| format!("write failed: {e}"))?;
    Ok(())
}

#[tauri::command]
fn reveal_path(path: String) -> Result<(), String> {
    let path = expand_home(&path);
    if !path.exists() {
        return Err(format!("path does not exist: {}", path.display()));
    }
    open_in_file_manager(&path)
}

#[cfg(target_os = "macos")]
fn open_in_file_manager(path: &Path) -> Result<(), String> {
    Command::new("open")
        .arg("-R")
        .arg(path)
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

#[cfg(not(target_os = "macos"))]
fn open_in_file_manager(path: &Path) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        Command::new("xdg-open")
            .arg(dir)
            .spawn()
            .map(|_| ())
            .map_err(|e| e.to_string())
    } else {
        Err("no parent directory".into())
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(unix)]
    {
        use signal_hook::consts::{SIGINT, SIGTERM};
        use signal_hook::iterator::Signals;
        match Signals::new([SIGTERM, SIGINT]) {
            Ok(mut signals) => {
                eprintln!("[img23d] signal handler registered");
                std::thread::spawn(move || {
                    for signal in signals.forever() {
                        let pid = BACKEND_PID.load(Ordering::SeqCst);
                        eprintln!("[img23d] signal {signal} received, stopping backend group {pid}");
                        if pid != 0 {
                            let _ = Command::new("kill").arg("-TERM").arg(format!("-{pid}")).status();
                        }
                        std::process::exit(0);
                    }
                });
            }
            Err(error) => eprintln!("[img23d] signal handler unavailable: {error}"),
        }
    }

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(BackendState::default())
        .invoke_handler(tauri::generate_handler![
            get_config,
            set_config,
            backend_start,
            backend_stop,
            backend_restart,
            backend_status,
            backend_log,
            env_flag,
            install_source,
            install_engine,
            copy_file,
            write_data_url,
            reveal_path
        ])
        .setup(|app| {
            if let Some(cfg) = load_config() {
                let handle = app.handle().clone();
                // A missing runtime must not stop the window from opening: the UI shows setup.
                let _ = start_backend(&handle, &cfg);
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building img23d");

    app.run(|app: &AppHandle, event| {
        if let RunEvent::Exit = event {
            let state = app.state::<BackendState>();
            stop_backend_locked(&state);
        }
    });
}
