#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde_json::{json, Value};
mod maintenance;
mod updates;
mod bubble;
mod dev_checkout;
use std::{
    collections::HashMap,
    fs,
    io::{BufRead, BufReader, Read, Write},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc, Mutex,
    },
    thread,
};
use tauri::{Manager, RunEvent, WebviewUrl, WebviewWindowBuilder, WindowEvent};

struct Backend {
    dev_checkout: Option<PathBuf>,
    child: Mutex<Option<Child>>,
    input: Mutex<Option<ChildStdin>>,
    identity: Mutex<Option<(String, String)>>,
    origin: Mutex<Option<String>>,
    shared: AtomicBool,
    closing: AtomicBool,
    allow_exit: AtomicBool,
    launch_done: AtomicBool,
    reader_done: AtomicBool,
    suspended: AtomicBool,
    maintenance_pending: AtomicBool,
    maintenance_busy: AtomicBool,
    update_pending: AtomicBool,
    backup_completed: AtomicBool,
    replies: Mutex<HashMap<String, mpsc::Sender<Value>>>,
}

impl Backend {
    fn new(dev_checkout: Option<PathBuf>) -> Self {
        Self {
            dev_checkout,
            child: Mutex::new(None),
            input: Mutex::new(None),
            identity: Mutex::new(None),
            origin: Mutex::new(None),
            shared: AtomicBool::new(false),
            closing: AtomicBool::new(false),
            allow_exit: AtomicBool::new(false),
            launch_done: AtomicBool::new(false),
            reader_done: AtomicBool::new(true),
            suspended: AtomicBool::new(false),
            maintenance_pending: AtomicBool::new(false),
            maintenance_busy: AtomicBool::new(false),
            update_pending: AtomicBool::new(false),
            backup_completed: AtomicBool::new(false),
            replies: Mutex::new(HashMap::new()),
        }
    }

    fn quit(&self, app: &tauri::AppHandle) {
        if self.maintenance_pending.load(Ordering::SeqCst) || self.maintenance_busy.load(Ordering::SeqCst) {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.set_title("Alice — 正在处理本机数据，请等待完成后退出…");
            }
            return;
        }
        bubble::hide(app);
        // 独立启动 §5：退出界面只是客户端离开；宿主留存至显式停止
        // （菜单「停止 Alice」或 alice stop），已接单轮次由宿主继续收尾。
        self.allow_exit.store(true, Ordering::SeqCst);
        app.exit(0);
    }
}

fn valid_backend_url(url: &tauri::Url) -> bool {
    url.scheme() == "http"
        && url.host_str() == Some("127.0.0.1")
        && url.port().is_some()
        && url.username().is_empty()
        && url.password().is_none()
        && url.query().is_none()
        && url.fragment().is_none()
        && url.path() == "/"
}

#[cfg(unix)]
fn profile_socket(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    use sha2::{Digest, Sha256};
    let root = app
        .path()
        .resolve("Alice", tauri::path::BaseDirectory::LocalData)
        .map_err(|error| format!("无法解析档案目录（{error}）"))?;
    let root = std::fs::canonicalize(&root).map_err(|error| format!("档案目录不可用（{error}）"))?;
    // 与 alice/local_socket.py 同式样：规范绝对路径 SHA-256 的前 24 个十六进制字符。
    let digest = Sha256::digest(root.to_string_lossy().as_bytes());
    let id: String = digest.iter().take(12).map(|byte| format!("{byte:02x}")).collect();
    let home = app.path().home_dir().map_err(|error| format!("无法解析用户目录（{error}）"))?;
    Ok(home.join(".alice").join(format!("tui-{id}.sock")))
}

#[cfg(unix)]
fn socket_json(sock: &Path, method: &str, target: &str, body: Option<&str>) -> Result<Value, String> {
    use std::os::unix::net::UnixStream;
    let mut stream = UnixStream::connect(sock).map_err(|_| "宿主端点无法连接".to_string())?;
    let payload = body.unwrap_or("");
    let request = format!(
        "{method} {target} HTTP/1.0\r\nHost: localhost\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{payload}",
        payload.len());
    stream.write_all(request.as_bytes()).map_err(|_| "控制请求未能送达".to_string())?;
    let mut response = Vec::new();
    stream.read_to_end(&mut response).map_err(|_| "控制响应读取失败".to_string())?;
    let text = String::from_utf8_lossy(&response);
    let mut sections = text.split("\r\n\r\n");
    let head = sections.next().unwrap_or("");
    let payload_text = sections.next().unwrap_or("").trim();
    if !head.starts_with("HTTP/1.0 200") && !head.starts_with("HTTP/1.1 200") {
        let code = head.split_whitespace().nth(1).unwrap_or("异常响应");
        return Err(format!("宿主返回 HTTP {code}"));
    }
    serde_json::from_str(payload_text).map_err(|_| "宿主响应无法解析".to_string())
}

fn attach_shared(app: &tauri::AppHandle, state: &Arc<Backend>, url: &tauri::Url) -> bool {
    if !valid_backend_url(url) {
        return false;
    }
    state.shared.store(true, Ordering::SeqCst);
    state.launch_done.store(true, Ordering::SeqCst);
    *state.origin.lock().unwrap() = Some(url.origin().ascii_serialization());
    if bubble::authorize_origin(app, &url.origin().ascii_serialization()).is_err() {
        failure(app, "Alice 桌面气泡授权失败，请退出后重试");
    }
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.navigate(url.clone());
        let _ = window.show();
        let _ = window.set_focus();
    }
    true
}

#[cfg(unix)]
fn shared_url(app: &tauri::AppHandle) -> Option<tauri::Url> {
    let sock = profile_socket(app).ok()?;
    let value = socket_json(&sock, "GET", "/api/tui/v1/gui", None).ok()?;
    let url = tauri::Url::parse(value["url"].as_str()?).ok()?;
    valid_backend_url(&url).then_some(url)
}

#[cfg(unix)]
fn try_attach(app: &tauri::AppHandle, state: &Arc<Backend>) -> bool {
    state.dev_checkout.is_none()
        && shared_url(app).is_some_and(|url| attach_shared(app, state, &url))
}

fn stop_host(app: &tauri::AppHandle) {
    let state = app.state::<Arc<Backend>>();
    if state.maintenance_pending.load(Ordering::SeqCst) || state.maintenance_busy.load(Ordering::SeqCst) {
        return;
    }
    if state.shared.load(Ordering::SeqCst) {
        // 共享宿主：经档案 socket 控制面停止，等待同一份收尾结果（与 alice stop 相同）。
        #[cfg(unix)]
        {
            let handle = app.clone();
            thread::spawn(move || {
                let outcome = (|| -> Result<(), String> {
                    let sock = profile_socket(&handle)?;
                    socket_json(&sock, "POST", "/api/tui/v1/stop", Some("{}"))?;
                    Ok(())
                })();
                match outcome {
                    Ok(()) => {
                        if let Some(window) = handle.get_webview_window("main") {
                            let _ = window.set_title("Alice — 已停止");
                        }
                        handle.exit(0);
                    }
                    Err(error) => failure(&handle, &format!("停止失败：{error}")),
                }
            });
        }
        return;
    }
    let identity = state.identity.lock().unwrap().clone();
    if let Some((instance, nonce)) = identity {
        if !state.closing.swap(true, Ordering::SeqCst) {
            let frame = json!({"protocol":1,"instance_id":instance,"nonce":nonce,
                "request_id":uuid::Uuid::new_v4().simple().to_string(),"op":"shutdown","reason":"quit"});
            if let Some(input) = state.input.lock().unwrap().as_mut() {
                let _ = writeln!(input, "{}", frame);
                let _ = input.flush();
            }
        }
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.set_title("Alice — 正在停止，请稍候…");
        }
    } else {
        // 没有在管的宿主：退出即可。
        state.allow_exit.store(true, Ordering::SeqCst);
        app.exit(0);
    }
}

fn failure(app: &tauri::AppHandle, message: &str) {
    bubble::show_main(app);
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.set_title(message);
        // Fixed function + JSON string; never insert backend text as HTML or script.
        let _ = window.eval(&format!(
            "window.showState && window.showState({})",
            json!(message)
        ));
    }
}

fn backend_command(app: &tauri::AppHandle) -> Result<Command, Box<dyn std::error::Error>> {
    let mut command;
    let state = app.state::<Arc<Backend>>();
    if let Some(checkout) = &state.dev_checkout {
        let repo = dev_checkout::validate(checkout)?;
        command = Command::new(dev_checkout::python(&repo));
        command.current_dir(repo).args(["-m", "alice"]);
    } else if cfg!(debug_assertions) {
        let repo = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../..").canonicalize()?;
        command = Command::new(dev_checkout::python(&repo));
        command.current_dir(repo).args(["-m", "alice"]);
    } else {
        let suffix = if cfg!(windows) { ".exe" } else { "" };
        command = Command::new(app.path().resource_dir()?.join(format!("backend/alice-backend{suffix}")));
    }
    command.env_remove("ALICE_DESKTOP_DEV_CHECKOUT")
        .env_remove("ALICE_DESKTOP_DEV_REOPEN")
        .env("PYTHONIOENCODING", "utf-8");
    Ok(command)
}

fn reopen_checkout_app(app: &tauri::AppHandle, checkout: &Path) -> tauri::Result<()> {
    let mut env = app.env();
    env.args_os.truncate(1);
    env.args_os.push("--alice-dev-checkout".into());
    env.args_os.push(checkout.as_os_str().to_owned());
    let handle = app.clone();
    app.run_on_main_thread(move || {
        handle.cleanup_before_exit();
        tauri::process::restart(&env);
    })
}

fn start(
    app: tauri::AppHandle,
    state: Arc<Backend>,
    launch_nonce: Option<String>,
    restart_port: Option<u16>,
) -> Result<(), Box<dyn std::error::Error>> {
    let root = app
        .path()
        .resolve("Alice", tauri::path::BaseDirectory::LocalData)?;
    // 独立启动 §6.2：先发现同档案宿主；已在线则作为客户端附接，不接管、不重复启动。
    #[cfg(unix)]
    if restart_port.is_none() {
        if state.dev_checkout.is_some() && shared_url(&app).is_some() {
            state.shared.store(true, Ordering::SeqCst);
            failure(&app, "本地热更新需要单独启动。请选择「数据与更新 → 停止 Alice」，然后重新启动热更新。");
            return Ok(());
        }
        if try_attach(&app, &state) {
            return Ok(());
        }
    }
    fs::create_dir_all(root.join("logs"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&root, fs::Permissions::from_mode(0o700))?;
        fs::set_permissions(root.join("logs"), fs::Permissions::from_mode(0o700))?;
    }
    let log = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(root.join("logs/desktop.log"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        log.set_permissions(fs::Permissions::from_mode(0o600))?;
    }
    let nonce = launch_nonce.unwrap_or_else(|| uuid::Uuid::new_v4().simple().to_string());
    let mut command = backend_command(&app)?;
    if let Some(checkout) = &state.dev_checkout {
        command.env("ALICE_DESKTOP_DEV_CHECKOUT", checkout);
        command.env("ALICE_DESKTOP_DEV_REOPEN", "1");
        // A same-length save within one second must still load the new Python source.
        command.env("PYTHONDONTWRITEBYTECODE", "1");
        command.env("PYTHONPYCACHEPREFIX", std::env::temp_dir().join(format!("alice-hot-{nonce}")));
    }
    command
        .arg("--user-dir")
        .arg(&root)
        .arg("desktop-host")
        .env("ALICE_DESKTOP_NONCE", &nonce)
        .env("PYTHONIOENCODING", "utf-8")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::from(log));
    if let Some(port) = restart_port {
        command.arg("--port").arg(port.to_string());
    }
    let mut child = command.spawn()?;
    let output = child.stdout.take().ok_or("missing backend pipe")?;
    *state.input.lock().unwrap() = child.stdin.take();
    *state.child.lock().unwrap() = Some(child);
    state.reader_done.store(false, Ordering::SeqCst);
    if state.closing.load(Ordering::SeqCst) {
        state.input.lock().unwrap().take();
        state.replies.lock().unwrap().clear();
    }
    thread::spawn(move || {
        let mut reader = BufReader::new(output);
        let mut reload_port = None;
        let mut reopen_after_exit = false;
        let mut ready_received = false;
        loop {
            // Bound memory before decoding, including a malicious/accidental long line.
            let mut raw = Vec::new();
            let count = reader.by_ref().take(16385).read_until(b'\n', &mut raw);
            if !matches!(count, Ok(n) if n > 0 && n <= 16384) || raw.last() != Some(&b'\n') {
                break;
            }
            let Ok(frame) = serde_json::from_slice::<Value>(&raw) else {
                break;
            };
            if frame["protocol"] != 1 || frame["nonce"] != nonce {
                break;
            }
            if let Some(id) = frame["request_id"].as_str() {
                if let Some(sender) = state.replies.lock().unwrap().remove(id) {
                    let _ = sender.send(frame.clone());
                }
            }
            match frame["event"].as_str() {
                Some("ready") => {
                    let Some(instance) = frame["instance_id"].as_str() else {
                        break;
                    };
                    let Some(url) = frame["url"]
                        .as_str()
                        .and_then(|s| tauri::Url::parse(s).ok())
                    else {
                        break;
                    };
                    if !valid_backend_url(&url) || restart_port.is_some_and(|port| url.port() != Some(port)) {
                        break;
                    }
                    ready_received = true;
                    *state.identity.lock().unwrap() = Some((instance.to_owned(), nonce.clone()));
                    *state.origin.lock().unwrap() = Some(url.origin().ascii_serialization());
                    if restart_port.is_none() && bubble::authorize_origin(&app,&url.origin().ascii_serialization()).is_err() {
                        failure(&app,"Alice 桌面气泡授权失败，请退出后重试");
                    }
                    if restart_port.is_none() && !state.closing.load(Ordering::SeqCst) {
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.navigate(url);
                            let _ = window.show();
                            let _ = window.set_focus();
                        }
                    }
                    maintenance::notify(&app, &frame);
                }
                Some("maintenance_required") => {
                    state.suspended.store(true, Ordering::SeqCst);
                    failure(&app, "Alice 等待确认更新或恢复，请打开备份与恢复窗口");
                    maintenance::open(&app);
                }
                Some("failed") => {
                    if restart_port.is_some() && !ready_received {
                        break;
                    }
                    // 并发启动竞态：spawn 输给了别的启动者时，宿主其实已在线，直接附接。
                    #[cfg(unix)]
                    let recovered = try_attach(&app, &state);
                    #[cfg(not(unix))]
                    let recovered = false;
                    if !recovered {
                        state.suspended.store(true, Ordering::SeqCst);
                        failure(&app, "Alice 未能启动，可在备份与恢复窗口核对恢复点");
                        maintenance::open(&app);
                    }
                }
                Some("backup_started" | "backup_complete" | "backup_failed") => {
                    if frame["event"] == "backup_complete" { state.backup_completed.store(true,Ordering::SeqCst); }
                    if frame["event"] == "backup_failed" {
                        state.suspended.store(true, Ordering::SeqCst);
                        maintenance::open(&app);
                    }
                    maintenance::notify(&app, &frame);
                }
                Some("closed") => {
                    // Release the backend's reader before Python finalization.
                    // Keep reading output and wait for the actual process status.
                    state.input.lock().unwrap().take();
                    let clean = frame["clean"] == true;
                    if clean && state.dev_checkout.is_some() && frame["reason"] == "dev_reopen" {
                        reopen_after_exit = true;
                        continue;
                    }
                    if clean && state.dev_checkout.is_some()
                        && frame["reason"] == "dev_reload" {
                        reload_port = state.origin.lock().unwrap().as_deref()
                            .and_then(|origin| tauri::Url::parse(origin).ok())
                            .and_then(|url| url.port());
                        if reload_port.is_some() {
                            continue;
                        }
                    }
                    if frame["reason"] == "recovery" {
                        state.suspended.store(true, Ordering::SeqCst);
                    }
                    state.closing.store(clean && !state.suspended.load(Ordering::SeqCst), Ordering::SeqCst);
                    if !clean {
                        failure(&app, "Alice 收尾有警告，请核对本机日志；可关闭窗口退出");
                    }
                }
                _ => {}
            }
        }
        // EOF is not itself proof of process exit. Never kill an unverified PID.
        if state.shared.load(Ordering::SeqCst) {
            // 已附接共享宿主；本次 spawn 尝试的退出不再处理。
            state.reader_done.store(true, Ordering::SeqCst);
            state.launch_done.store(true, Ordering::SeqCst);
            return;
        }
        state.input.lock().unwrap().take();
        let exit_status = loop {
            let result = state.child.lock().unwrap().as_mut().map(|p| p.try_wait());
            match result {
                Some(Ok(Some(status))) => break Some(status),
                Some(Ok(None)) => thread::sleep(std::time::Duration::from_millis(100)),
                _ => break None,
            }
        };
        if restart_port.is_some() && !ready_received && !state.suspended.load(Ordering::SeqCst) {
            state.reader_done.store(true, Ordering::SeqCst);
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.set_title("Alice · 后端启动失败，请检查桌面日志");
            }
            return;
        }
        let can_restart = exit_status.as_ref().is_some_and(|status| status.success())
            && !state.closing.load(Ordering::SeqCst) && !state.allow_exit.load(Ordering::SeqCst)
            && !state.suspended.load(Ordering::SeqCst) && !state.maintenance_pending.load(Ordering::SeqCst)
            && !state.update_pending.load(Ordering::SeqCst);
        if can_restart {
            if let Some(checkout) = state.dev_checkout.as_deref().filter(|_| reopen_after_exit) {
                state.reader_done.store(true, Ordering::SeqCst);
                if reopen_checkout_app(&app, checkout).is_err() {
                    failure(&app, "Alice 已停止，请手动重新打开");
                }
                return;
            }
            if let Some(port) = reload_port {
                // Reuse the origin so the webviews keep their draft, focus, and scroll position.
                // The old child has exited and released the profile lease before the new spawn.
                state.identity.lock().unwrap().take();
                state.replies.lock().unwrap().clear();
                state.launch_done.store(false, Ordering::SeqCst);
                let result = start(app.clone(), state.clone(), None, Some(port));
                state.launch_done.store(true, Ordering::SeqCst);
                if result.is_err() {
                    state.reader_done.store(true, Ordering::SeqCst);
                    failure(&app, "Alice 本地后端重新启动失败，请检查本机日志");
                }
                return;
            }
        }
        if !state.update_pending.load(Ordering::SeqCst) { state.maintenance_pending.store(false, Ordering::SeqCst); }
        if state.update_pending.load(Ordering::SeqCst) {
            state.reader_done.store(true,Ordering::SeqCst);
            let clean=exit_status.is_some_and(|status| status.success()) && state.backup_completed.load(Ordering::SeqCst)
                && state.closing.load(Ordering::SeqCst) && !state.suspended.load(Ordering::SeqCst);
            updates::finish(app.clone(),state.clone(),clean);
            return;
        }
        if state.closing.load(Ordering::SeqCst) && exit_status.is_some_and(|status| status.success()) {
            state.allow_exit.store(true, Ordering::SeqCst);
            app.exit(0);
        } else if state.suspended.load(Ordering::SeqCst) {
            *state.origin.lock().unwrap() = None;
            if let Some(window) = app.get_webview_window("main") {
                let bootstrap = if cfg!(windows) { "http://tauri.localhost/index.html?maintenance=1" }
                    else { "tauri://localhost/index.html?maintenance=1" };
                if let Ok(url) = tauri::Url::parse(bootstrap) { let _ = window.navigate(url); }
            }
            maintenance::open(&app);
            maintenance::notify(&app, &json!({"event":"maintenance_stopped"}));
        } else {
            failure(&app, "Alice 后端未能正常退出，请关闭窗口并检查本机日志");
            maintenance::open(&app);
        }
        state.reader_done.store(true, Ordering::SeqCst);
    });
    Ok(())
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let initial_nonce = args.windows(2).find(|pair| pair[0]=="--alice-update-nonce")
        .map(|pair|pair[1].clone()).filter(|value| value.len()==32 && value.bytes().all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c)));
    let requested_checkout = args.windows(2).find(|pair| pair[0] == "--alice-dev-checkout")
        .map(|pair| PathBuf::from(&pair[1]));
    let checkout = match requested_checkout {
        Some(path) => dev_checkout::validate(&path).map(Some),
        None => dev_checkout::bundled_checkout(),
    };
    let (checkout, checkout_error) = match checkout {
        Ok(path) => (path, None),
        Err(error) => (None, Some(error)),
    };
    let state = Arc::new(Backend::new(checkout));
    let setup_state = state.clone();
    let app = tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![maintenance::maintenance_action,updates::update_action,bubble::bubble_action])
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(Arc::new(updates::Updates::default()))
        .manage(Arc::new(bubble::Bubble::default()))
        .menu(|app| {
            use tauri::menu::{Menu, MenuItem, Submenu};
            let menu = Menu::default(app)?;
            let item = MenuItem::with_id(app, "alice_maintenance", "备份与恢复…", true, None::<&str>)?;
            let check = MenuItem::with_id(app, "alice_updates", "检查更新…", true, None::<&str>)?;
            let stop = MenuItem::with_id(app, "alice_stop", "停止 Alice…", true, None::<&str>)?;
            menu.append(&Submenu::with_items(app, "数据与更新", true, &[&stop,&check,&item])?)?;
            let bubbles = MenuItem::with_id(app,"bubble_settings","桌面气泡设置…",cfg!(target_os="macos"),None::<&str>)?;
            menu.append(&Submenu::with_items(app,"桌面",true,&[&bubbles])?)?;
            Ok(menu)
        })
        .on_menu_event(|app, event| {
            if event.id().as_ref() == "alice_stop" { stop_host(app); }
            if event.id().as_ref() == "alice_maintenance" { maintenance::open(app); }
            if event.id().as_ref() == "alice_updates" { updates::open(app); }
            bubble::menu(app,event.id().as_ref());
        })
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            bubble::show_main(app);
        }))
        .manage(state)
        .setup(move |app| {
            bubble::initialize(app.handle())?;
            let navigation = setup_state.clone();
            let title = if cfg!(debug_assertions) && setup_state.dev_checkout.is_some() { "Alice · 本地热更新" } else { "Alice" };
            WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title(title)
                .background_throttling(tauri::utils::config::BackgroundThrottlingPolicy::Disabled)
                .inner_size(1100.0, 780.0)
                .min_inner_size(760.0, 560.0)
                .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
                .on_navigation(move |url| {
                    let origin = navigation.origin.lock().unwrap();
                    match origin.as_ref() {
                        Some(expected) => url.origin().ascii_serialization() == *expected,
                        None => {
                            url.scheme() == "tauri" || url.host_str() == Some("tauri.localhost")
                        }
                    }
                })
                .build()?;
            if let Some(error) = checkout_error.as_deref() {
                failure(app.handle(), error);
                setup_state.launch_done.store(true, Ordering::SeqCst);
                return Ok(());
            }
            updates::start_scheduler(app.handle().clone(),setup_state.clone());
            let handle = app.handle().clone();
            let backend = setup_state.clone();
            thread::spawn(move || {
                if start(handle.clone(), backend.clone(), initial_nonce, None).is_err() {
                    failure(&handle, "Alice 启动失败，请检查运行环境与日志后关闭窗口");
                }
                backend.launch_done.store(true, Ordering::SeqCst);
                if backend.closing.load(Ordering::SeqCst) {
                    backend.quit(&handle);
                }
            });
            Ok(())
        })
        .on_window_event(|window, event| {
            if matches!(window.label(),"bubble-anchor"|"bubble-chat") {
                if let WindowEvent::Moved(position)=event {bubble::moved(window.app_handle(),window.label(),*position);}
            }
            if matches!(window.label(),"bubble-anchor"|"bubble-actions"|"bubble-preview"|"bubble-chat") {
                if let WindowEvent::CloseRequested {api,..}=event {
                    api.prevent_close();bubble::collapse(window.app_handle());
                }
            }
            if window.label()=="bubble-actions" && matches!(event,WindowEvent::Focused(false)) {
                bubble::dismiss_actions(window.app_handle());
            }
            if window.label() != "main" { return; }
            if let WindowEvent::CloseRequested { api, .. } = event {
                let state = window.state::<Arc<Backend>>();
                if !state.allow_exit.load(Ordering::SeqCst) {
                    api.prevent_close();
                    if !bubble::close_main_to_background(window.app_handle()) {state.quit(window.app_handle());}
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("Alice desktop initialization failed");
    app.run(|app, event| {
        if let RunEvent::ExitRequested { api, .. } = event {
            let state = app.state::<Arc<Backend>>();
            if !state.allow_exit.load(Ordering::SeqCst) {
                api.prevent_exit();
                state.quit(app);
            }
        }
    });
}
