// SPDX-License-Identifier: GPL-3.0-only
// The installer for a computer: one window with the installer's page and engine in the system's
// web view, and the sockets the engine needs (tcp.rs). Closing the window ends the program.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod tcp;
mod update;

use std::collections::HashMap;
use std::path::PathBuf;
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{Emitter, Manager, State, Url, WebviewUrl, WebviewWindowBuilder};
use tcp::{Failure, Interface, Payload, Tcp};

type Host<'a> = State<'a, Arc<Tcp>>;

const NETWORK_POLL: Duration = Duration::from_secs(2);
const SELF_CHECK_WAIT: Duration = Duration::from_secs(60);

/// The blocking socket work runs beside the window, never on it.
async fn off_window<T: Send + 'static>(work: impl FnOnce() -> T + Send + 'static) -> T {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .expect("socket work does not panic")
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct Served {
    id: u32,
    port: u16,
}

#[derive(serde::Serialize)]
struct Answer {
    status: u16,
    body: String,
}

#[tauri::command]
async fn tcp_connect(
    tcp: Host<'_>,
    host: String,
    port: u16,
    ca: Option<String>,
) -> Result<u32, Failure> {
    let tcp = tcp.inner().clone();
    off_window(move || tcp.connect(&host, port, ca.as_deref())).await
}

#[tauri::command]
async fn tcp_write(tcp: Host<'_>, id: u32, data: String) -> Result<(), Failure> {
    let tcp = tcp.inner().clone();
    off_window(move || tcp.write(id, &data)).await
}

#[tauri::command]
fn tcp_end(tcp: Host<'_>, id: u32) {
    tcp.end(id);
}

#[tauri::command]
fn tcp_close(tcp: Host<'_>, id: u32) {
    tcp.close(id);
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn tcp_serve_once(
    tcp: Host<'_>,
    host: String,
    tv_ip: String,
    serve_id: String,
    key: String,
    body: String,
    ack_wait_ms: u64,
) -> Result<Served, Failure> {
    let (id, port) = tcp.serve_once(&host, &tv_ip, &serve_id, &key, &body, ack_wait_ms)?;
    Ok(Served { id, port })
}

#[tauri::command]
fn tcp_serve_exchange(
    tcp: Host<'_>,
    host: String,
    tv_ip: String,
    serve_id: String,
    public: String,
    ack_wait_ms: u64,
) -> Result<Served, Failure> {
    let (id, port) = tcp.serve_exchange(&host, &tv_ip, &serve_id, &public, ack_wait_ms)?;
    Ok(Served { id, port })
}

#[tauri::command]
fn tcp_answer_exchange(
    tcp: Host<'_>,
    id: u32,
    status: u16,
    body: String,
    ack: String,
) -> Result<(), Failure> {
    tcp.answer_exchange(id, status, body, ack)
}

#[tauri::command]
fn tcp_stop_serving(tcp: Host<'_>, id: u32) -> bool {
    tcp.stop_serving(id)
}

#[tauri::command]
fn tcp_listen_sign_in(tcp: Host<'_>, path: String, port: u16) -> Result<(), Failure> {
    tcp.listen_sign_in(&path, port)
}

#[tauri::command]
fn tcp_stop_sign_in(tcp: Host<'_>) {
    tcp.stop_sign_in();
}

#[tauri::command]
async fn tcp_http_get(tcp: Host<'_>, url: String, timeout_ms: u64) -> Result<Answer, Failure> {
    let tcp = tcp.inner().clone();
    let (status, body) = off_window(move || tcp.http_get(&url, timeout_ms)).await?;
    Ok(Answer { status, body })
}

#[tauri::command]
async fn tcp_tv_app(
    tcp: Host<'_>,
    host: String,
    id: String,
    method: String,
    timeout_ms: u64,
) -> Result<Answer, Failure> {
    let tcp = tcp.inner().clone();
    let (status, body) = off_window(move || tcp.tv_app(&host, &id, &method, timeout_ms)).await?;
    Ok(Answer { status, body })
}

#[tauri::command]
async fn tcp_http_post(
    tcp: Host<'_>,
    url: String,
    headers: HashMap<String, String>,
    body: String,
) -> Result<Answer, Failure> {
    let tcp = tcp.inner().clone();
    let (status, body) = off_window(move || tcp.http_post(&url, &headers, &body)).await?;
    Ok(Answer { status, body })
}

#[tauri::command]
fn tcp_interfaces() -> Vec<Interface> {
    tcp::interfaces()
}

/// Opens an address with what the system has for it: a page in the browser, a settings pane.
/// Nothing happens when there is nothing to open it with.
fn open(target: &str) {
    let _ = if cfg!(windows) {
        Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", target])
            .spawn()
    } else if cfg!(target_os = "macos") {
        Command::new("open").arg(target).spawn()
    } else {
        Command::new("xdg-open").arg(target).spawn()
    };
}

/// Samsung's sign-in, the help pages and the releases open in the person's own browser.
fn open_in_browser(url: &Url) {
    if matches!(url.scheme(), "https" | "http") {
        open(url.as_str());
    }
}

const HELP_URL: &str = "https://tizenshelf.github.io/tizenshelf/docs/troubleshooting.html";

/// The system's network settings, for "Network settings" on the find step. A Linux desktop has no
/// common address for them: GNOME's and KDE's open, any other gets the help page.
#[tauri::command]
fn open_network_settings() {
    if cfg!(windows) {
        open("ms-settings:network");
    } else if cfg!(target_os = "macos") {
        open("x-apple.systempreferences:com.apple.preference.network");
    } else {
        let desktop = std::env::var("XDG_CURRENT_DESKTOP").unwrap_or_default();
        let opened = if desktop.contains("GNOME") {
            // By D-Bus, so it works from the Flatpak too (--talk-name=org.gnome.Settings).
            Command::new("gdbus")
                .args([
                    "call",
                    "--session",
                    "--dest",
                    "org.gnome.Settings",
                    "--object-path",
                    "/org/gnome/Settings",
                    "--method",
                    "org.freedesktop.Application.ActivateAction",
                    "launch-panel",
                    "[<('wifi', @av [])>]",
                    "{}",
                ])
                .status()
                .is_ok_and(|status| status.success())
        } else if desktop.contains("KDE") {
            Command::new("systemsettings")
                .arg("kcm_networkmanagement")
                .spawn()
                .is_ok()
        } else {
            false
        };
        if !opened {
            open(HELP_URL);
        }
    }
}

#[tauri::command]
async fn update_latest() -> Result<String, String> {
    off_window(update::latest).await
}

#[tauri::command]
async fn update_checks(tag: String, file: String) -> Result<String, String> {
    off_window(move || update::checks(&tag, &file)).await
}

#[tauri::command]
fn update_package() -> String {
    update::package()
}

/// The package that update_download checked, for update_install: the page never names a file.
type Package = Mutex<Option<PathBuf>>;

/// Downloads this system's package of `tag` and checks its hash against `sha256` from the signed
/// list.
#[tauri::command]
async fn update_download(app: tauri::AppHandle, tag: String, sha256: String) -> Result<(), String> {
    let file = off_window(move || update::download(&tag, &sha256)).await?;
    *app.state::<Package>().lock().unwrap() = Some(file);
    Ok(())
}

/// Hands the downloaded package to what installs it. On Windows and macOS the app ends for it.
#[tauri::command]
async fn update_install(app: tauri::AppHandle) -> Result<(), String> {
    let package = app.state::<Package>().lock().unwrap().take();
    let file = package.ok_or("No package was downloaded")?;
    match off_window(move || update::install(&file)).await {
        Ok(true) => app.exit(0),
        Ok(false) => {}
        Err(error) => {
            update::clean(&std::env::temp_dir(), "");
            return Err(error);
        }
    }
    Ok(())
}

/// The page drew its first view. A run with --self-check (the packages' check in CI) ends here,
/// once, as Done does: it closes the window, and the app ends when the web view is gone. Ending
/// with the web view alive, or a second time while it ends, sometimes aborted on Linux.
#[tauri::command]
fn page_ready(app: tauri::AppHandle) {
    static ENDING: AtomicBool = AtomicBool::new(false);
    if std::env::args().any(|arg| arg == "--self-check") && !ENDING.swap(true, Ordering::SeqCst) {
        println!("self-check ok");
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.close();
        }
    }
}

/// The page's own address: tauri://localhost, or http://tauri.localhost on Windows.
fn own_page(url: &Url) -> bool {
    url.scheme() == "tauri" || url.host_str() == Some("tauri.localhost")
}

fn main() {
    // GDK_BACKEND=x11 without an X display (the Flatpak on Wayland gets none) stops GTK before a
    // window opens. GTK then picks the display there is.
    if cfg!(target_os = "linux")
        && std::env::var_os("DISPLAY").is_none()
        && std::env::var_os("GDK_BACKEND").is_some()
    {
        std::env::remove_var("GDK_BACKEND");
    }
    tauri::Builder::default()
        // A second start brings the running installer to the front: two would fight for the TV's
        // single sdb connection and the sign-in port.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .setup(|app| {
            let handle = app.handle().clone();
            let emit: tcp::Emit = Arc::new(move |event: &str, payload: Payload| {
                let _ = handle.emit(&format!("tcp:{event}"), payload);
                // Back from Samsung's sign-in in the browser: the installer comes to the front.
                if event == "signin" {
                    if let Some(window) = handle.get_webview_window("main") {
                        let _ = window.set_focus();
                    }
                }
            });
            // The computer joined or left a network: the page searches again on the find step.
            let network = emit.clone();
            std::thread::spawn(move || {
                let addresses = || {
                    tcp::interfaces()
                        .iter()
                        .map(|entry| entry.address.clone())
                        .collect::<Vec<_>>()
                };
                let mut before = addresses();
                loop {
                    std::thread::sleep(NETWORK_POLL);
                    let now = addresses();
                    if now != before {
                        before = now;
                        network("network", Payload::default());
                    }
                }
            });
            if std::env::args().any(|arg| arg == "--self-check") {
                std::thread::spawn(|| {
                    std::thread::sleep(SELF_CHECK_WAIT);
                    eprintln!("self-check failed: no view after {SELF_CHECK_WAIT:?}");
                    std::process::exit(1);
                });
            }
            // The package that installed this version.
            let tag = format!("v{}", app.package_info().version);
            update::clean(&std::env::temp_dir(), &tag);
            app.manage(Arc::new(Tcp::new(emit)));
            app.manage(Package::default());
            WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
                .title("TizenShelf Installer")
                .inner_size(960.0, 680.0)
                .min_inner_size(400.0, 560.0)
                .on_navigation(|url| {
                    let own = own_page(url);
                    if !own {
                        open_in_browser(url);
                    }
                    own
                })
                .on_new_window(|url, _| {
                    open_in_browser(&url);
                    tauri::webview::NewWindowResponse::Deny
                })
                .build()?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            tcp_connect,
            tcp_write,
            tcp_end,
            tcp_close,
            tcp_serve_once,
            tcp_serve_exchange,
            tcp_answer_exchange,
            tcp_stop_serving,
            tcp_listen_sign_in,
            tcp_stop_sign_in,
            tcp_http_get,
            tcp_tv_app,
            tcp_http_post,
            tcp_interfaces,
            open_network_settings,
            page_ready,
            update_latest,
            update_checks,
            update_package,
            update_download,
            update_install
        ])
        .run(tauri::generate_context!())
        .expect("the installer window opens");
}
