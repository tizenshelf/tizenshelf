// SPDX-License-Identifier: GPL-3.0-only
// The installer for a computer: one window with the installer's page and engine in the system's
// web view, and the sockets the engine needs (tcp.rs). Closing the window ends the program.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod tcp;

use std::collections::HashMap;
use std::sync::Arc;
use tauri::{Emitter, Manager, State, Url, WebviewUrl, WebviewWindowBuilder};
use tcp::{Failure, Interface, Payload, Tcp};

type Host<'a> = State<'a, Arc<Tcp>>;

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
async fn tcp_connect(tcp: Host<'_>, host: String, port: u16) -> Result<u32, Failure> {
    let tcp = tcp.inner().clone();
    off_window(move || tcp.connect(&host, port)).await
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
fn tcp_stop_serving(tcp: Host<'_>, id: u32) {
    tcp.stop_serving(id);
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

/// Samsung's sign-in, the help pages and the releases open in the person's own browser.
fn open_in_browser(url: &Url) {
    if !matches!(url.scheme(), "https" | "http") {
        return;
    }
    let url = url.as_str();
    let command = if cfg!(windows) {
        std::process::Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", url])
            .spawn()
    } else if cfg!(target_os = "macos") {
        std::process::Command::new("open").arg(url).spawn()
    } else {
        std::process::Command::new("xdg-open").arg(url).spawn()
    };
    // No browser to open: the page keeps its paste field for Samsung's answer.
    let _ = command;
}

/// The page's own address: tauri://localhost, or http://tauri.localhost on Windows.
fn own_page(url: &Url) -> bool {
    url.scheme() == "tauri" || url.host_str() == Some("tauri.localhost")
}

fn main() {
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
            app.manage(Arc::new(Tcp::new(emit)));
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
            tcp_stop_serving,
            tcp_listen_sign_in,
            tcp_stop_sign_in,
            tcp_http_get,
            tcp_http_post,
            tcp_interfaces
        ])
        .run(tauri::generate_context!())
        .expect("the installer window opens");
}
