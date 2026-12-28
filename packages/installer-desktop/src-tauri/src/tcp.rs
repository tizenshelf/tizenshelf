// SPDX-License-Identifier: GPL-3.0-only
// Raw TCP for the installer page, with the calls of the phone app's plugin
// (packages/installer-android/src/tcp.ts): sockets to the TV's sdbd and its remote control, a
// one-shot server for the
// certificate handoff, the TV's REST answer, Samsung's certificate request, the sign-in callback
// and this computer's addresses. The page may reach only what the installer needs: private
// network addresses on the TV's ports, and Samsung's certificate service over https.

use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use hmac::{Hmac, Mac};
use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::client::WebPkiServerVerifier;
use rustls::pki_types::pem::PemObject;
use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use rustls::{
    CertificateError, ClientConfig, ClientConnection, DigitallySignedStruct, RootCertStore,
    SignatureScheme,
};
use serde::Serialize;
use serde_json::Value;
use sha2::Sha256;
use std::collections::HashMap;
use std::io::{ErrorKind, Read, Write};
use std::net::{IpAddr, Ipv4Addr, Shutdown, SocketAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::thread;
use std::time::{Duration, Instant};

const SDB_PORT: u16 = 26101;
/// The TV's remote control: plain on TVs from before 2018, TLS from then on.
const REMOTE_PORT: u16 = 8001;
const REMOTE_TLS_PORT: u16 = 8002;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
const CLIENT_TIMEOUT: Duration = Duration::from_secs(3);
const MAX_LINE: usize = 2048;
const MAX_HEADERS: usize = 32;
const MAX_ACK_BODY: usize = 256;
const MAX_CSR: usize = 4096;
/// The store's one-time key and its author certificate, in the second exchange.
const MAX_QUESTION: usize = 8192;
const MAX_ANSWER: usize = 8192;
const MAX_TV_ANSWER: usize = 64 * 1024;
const MAX_SAMSUNG_ANSWER: u64 = 1024 * 1024;
/// The one app on the TV that this computer may open (packages/core/src/tv-discovery.ts).
const STORE_APP: &str = "TizenShelf.App";
/// The TV's Apps, which this computer may only ask about (packages/core/src/tv-remote.ts, APPS_IDS).
const APPS_IDS: [&str; 2] = ["org.volt.apps", "com.samsung.tv.store"];
const SAMSUNG_HOST: &str = "svdca.samsungqbe.com";
const SIGN_IN_PATH: &str = "/signin/callback";

/// What an event carries to the page: the socket or server, and the bytes or the failure.
#[derive(Serialize, Clone, Debug, Default, PartialEq)]
pub struct Payload {
    pub id: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub code: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
    /// The certificate request of the store on the TV ("csr").
    #[serde(skip_serializing_if = "Option::is_none")]
    pub csr: Option<String>,
    /// The store's one-time public key and the certificate that it has ("asked").
    #[serde(rename = "pub", skip_serializing_if = "Option::is_none")]
    pub public: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub has: Option<String>,
}

/// A refused call, as the page's Node shims read it: `code` like Node's, and a message.
#[derive(Serialize, Debug)]
pub struct Failure {
    code: &'static str,
    message: String,
}

fn fail(code: &'static str, message: impl ToString) -> Failure {
    Failure {
        code,
        message: message.to_string(),
    }
}

pub type Emit = Arc<dyn Fn(&str, Payload) + Send + Sync>;

/// A listener that stops when asked: the flag is set, then a connection to itself wakes its accept.
struct Listener {
    address: SocketAddr,
    stopped: Arc<Mutex<bool>>,
}

impl Listener {
    fn start(socket: TcpListener, handle: impl Fn(TcpStream) + Send + Sync + 'static) -> Self {
        let address = socket
            .local_addr()
            .expect("a bound listener has an address");
        let stopped = Arc::new(Mutex::new(false));
        let flag = stopped.clone();
        let handle = Arc::new(handle);
        thread::spawn(move || {
            for client in socket.incoming() {
                if *flag.lock().unwrap() {
                    return;
                }
                if let Ok(client) = client {
                    let handle = handle.clone();
                    thread::spawn(move || handle(client));
                }
            }
        });
        Listener { address, stopped }
    }

    fn stop(&self) {
        *self.stopped.lock().unwrap() = true;
        let _ = TcpStream::connect_timeout(&self.address, CLIENT_TIMEOUT);
    }
}

#[derive(Default)]
struct Handoff {
    fetched: bool,
    done: bool,
    contested: bool,
}

/// What the TV gets at its next question in the second exchange: a certificate has the status 200.
struct Answer {
    status: u16,
    body: Vec<u8>,
    ack: String,
}

#[derive(Default)]
struct Asked {
    /// The TV's one-time key: a second one means that two sides ask.
    theirs: Option<String>,
    answer: Option<Arc<Answer>>,
    fetched: bool,
    finished: bool,
    done: bool,
    contested: bool,
    closed: bool,
}

/// The second exchange (docs/handoff.md). It knows no cryptography: the page works out what to answer.
#[derive(Default)]
struct Exchange {
    asked: Mutex<Asked>,
    changed: Condvar,
}

pub struct Tcp {
    emit: Emit,
    ids: AtomicU32,
    sockets: Mutex<HashMap<u32, TcpStream>>,
    /// The TLS state of the sockets that have one; the bytes on the stream are its records.
    tls: Mutex<HashMap<u32, Arc<Mutex<ClientConnection>>>>,
    servers: Mutex<HashMap<u32, Listener>>,
    exchanges: Mutex<HashMap<u32, Arc<Exchange>>>,
    sign_in: Mutex<Vec<Listener>>,
}

/// 10/8, 172.16/12 and 192.168/16 only, written as four numbers: the store's rule (docs/handoff.md).
fn private_host(host: &str) -> Option<Ipv4Addr> {
    let address: Ipv4Addr = host.parse().ok()?;
    address.is_private().then_some(address)
}

/// One line of a request, bounded: nothing a client sends can grow without limit.
fn line(stream: &mut impl Read) -> std::io::Result<String> {
    let mut text = Vec::new();
    let mut byte = [0u8; 1];
    while text.len() < MAX_LINE {
        if stream.read(&mut byte)? == 0 || byte[0] == b'\n' {
            return Ok(String::from_utf8_lossy(&text).replace('\r', ""));
        }
        text.push(byte[0]);
    }
    Err(std::io::Error::new(ErrorKind::InvalidData, "line too long"))
}

struct Request {
    method: String,
    target: String,
    host: String,
    length: usize,
}

fn read_request(stream: &mut TcpStream) -> std::io::Result<Request> {
    stream.set_read_timeout(Some(CLIENT_TIMEOUT))?;
    let first = line(stream)?;
    let mut parts = first.split(' ');
    let mut request = Request {
        method: parts.next().unwrap_or("").to_string(),
        target: parts.next().unwrap_or("").to_string(),
        host: String::new(),
        length: 0,
    };
    for _ in 0..MAX_HEADERS {
        let header = line(stream)?;
        if header.is_empty() {
            break;
        }
        let (name, value) = header.split_once(':').unwrap_or((&header, ""));
        match name.trim().to_ascii_lowercase().as_str() {
            "content-length" => request.length = value.trim().parse().unwrap_or(usize::MAX),
            "host" => request.host = value.trim().to_string(),
            _ => {}
        }
    }
    Ok(request)
}

fn read_body(stream: &mut TcpStream, length: usize) -> Vec<u8> {
    let mut body = Vec::new();
    let _ = stream.take(length as u64).read_to_end(&mut body);
    body
}

fn respond(stream: &mut TcpStream, status: u16, kind: &str, body: &[u8]) {
    let head = format!(
        "HTTP/1.1 {status} X\r\ncontent-type: {kind}\r\nconnection: close\r\ncache-control: no-store\r\ncontent-length: {}\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(head.as_bytes());
    let _ = stream.write_all(body);
    let _ = stream.flush();
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn mac(key: &[u8], text: &str) -> String {
    let mut mac = Hmac::<Sha256>::new_from_slice(key).expect("HMAC takes any key length");
    mac.update(text.as_bytes());
    hex(&mac.finalize().into_bytes())
}

/// The 64 hex digits after `"mac":` in the TV's acknowledgement, or "".
fn given_mac(body: &str) -> &str {
    let Some(at) = body.find("\"mac\"") else {
        return "";
    };
    let rest = body[at + 5..].trim_start();
    let Some(rest) = rest.strip_prefix(':') else {
        return "";
    };
    let rest = rest.trim_start();
    let Some(rest) = rest.strip_prefix('"') else {
        return "";
    };
    match rest.get(..64) {
        Some(value)
            if value
                .bytes()
                .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
                && rest[64..].starts_with('"') =>
        {
            value
        }
        _ => "",
    }
}

/// Equal without telling by its timing where the first difference is.
fn same(a: &str, b: &str) -> bool {
    a.len() == b.len()
        && a.bytes()
            .zip(b.bytes())
            .fold(0u8, |diff, (x, y)| diff | (x ^ y))
            == 0
}

fn hex_bytes(text: &str, length: usize) -> Option<Vec<u8>> {
    let lower = text
        .bytes()
        .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase());
    if text.len() != length * 2 || !lower {
        return None;
    }
    (0..length)
        .map(|i| u8::from_str_radix(&text[2 * i..2 * i + 2], 16).ok())
        .collect()
}

const SIGNED_IN: &str = "<!doctype html><meta charset=utf-8><title>Signed in</title><p>Signed in. You can close this tab and go back to the TizenShelf installer.</p>";
const PASTE_PAGE: &str = "<!doctype html><meta charset=utf-8><title>Samsung sign-in</title><p>Paste Samsung's whole answer here, or into the installer.</p><form method=post><textarea name=code rows=6 cols=60></textarea><p><button>Send</button></p></form>";
const WRONG_PAGE: &str = "<!doctype html><meta charset=utf-8><title>Samsung sign-in</title><p>That is not Samsung's answer. Paste the whole address of the page that Samsung showed after you signed in.</p><form method=post><textarea name=code rows=6 cols=60></textarea><p><button>Send</button></p></form>";

/// Whether the engine can read this as Samsung's answer: JSON, or an address with it in its query
/// (parseAccessInfo in packages/core/src/samsung-cert.ts).
fn is_answer(text: &str) -> bool {
    let named = |has: &dyn Fn(&str) -> bool| {
        (has("access_token") || has("accessToken")) && (has("userId") || has("user_id"))
    };
    let in_json = |json: Value| {
        named(&|name| match &json[name] {
            Value::String(text) => !text.is_empty(),
            value => value.is_number(),
        })
    };
    let text = text.trim();
    if let Ok(json) = serde_json::from_str(text) {
        return in_json(json);
    }
    let query = text.split_once('?').map_or(text, |(_, query)| query);
    let fields: HashMap<_, _> = form_urlencoded::parse(query.as_bytes()).collect();
    let field = |name: &str| fields.get(name).filter(|value| !value.is_empty());
    match field("code") {
        Some(code) => serde_json::from_str(code).is_ok_and(in_json),
        None => named(&|name| field(name).is_some()),
    }
}

/**
 * Checks the TV's chain against the one root the page gave. The TV's certificate names no address,
 * so a certificate that is right in all but its name passes.
 */
#[derive(Debug)]
struct RootOnly(Arc<WebPkiServerVerifier>);

impl ServerCertVerifier for RootOnly {
    fn verify_server_cert(
        &self,
        end_entity: &CertificateDer<'_>,
        intermediates: &[CertificateDer<'_>],
        server_name: &ServerName<'_>,
        ocsp_response: &[u8],
        now: UnixTime,
    ) -> Result<ServerCertVerified, rustls::Error> {
        // The chain is checked before the name: a name error means the chain was good.
        match self
            .0
            .verify_server_cert(end_entity, intermediates, server_name, ocsp_response, now)
        {
            Err(rustls::Error::InvalidCertificate(
                CertificateError::NotValidForName | CertificateError::NotValidForNameContext { .. },
            )) => Ok(ServerCertVerified::assertion()),
            other => other,
        }
    }

    fn verify_tls12_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        signature: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        self.0.verify_tls12_signature(message, cert, signature)
    }

    fn verify_tls13_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        signature: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        self.0.verify_tls13_signature(message, cert, signature)
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.0.supported_verify_schemes()
    }
}

fn provider() -> Arc<rustls::crypto::CryptoProvider> {
    Arc::new(rustls::crypto::aws_lc_rs::default_provider())
}

fn root_only(ca: &str) -> Result<Arc<RootOnly>, Failure> {
    let mut roots = RootCertStore::empty();
    let root =
        CertificateDer::from_pem_slice(ca.as_bytes()).map_err(|error| fail("EINVAL", error))?;
    roots.add(root).map_err(|error| fail("EINVAL", error))?;
    let verifier = WebPkiServerVerifier::builder_with_provider(Arc::new(roots), provider())
        .build()
        .map_err(|error| fail("EINVAL", error))?;
    Ok(Arc::new(RootOnly(verifier)))
}

/// The TLS handshake on a connected stream, trusting the root `ca` (PEM) only.
fn handshake(
    stream: &mut TcpStream,
    address: SocketAddr,
    ca: &str,
) -> Result<ClientConnection, Failure> {
    let refused = |error: &dyn std::fmt::Display| fail("ECONNREFUSED", error);
    let config = ClientConfig::builder_with_provider(provider())
        .with_safe_default_protocol_versions()
        .map_err(|error| refused(&error))?
        .dangerous()
        .with_custom_certificate_verifier(root_only(ca)?)
        .with_no_client_auth();
    let mut tls =
        ClientConnection::new(Arc::new(config), ServerName::IpAddress(address.ip().into()))
            .map_err(|error| refused(&error))?;
    stream
        .set_read_timeout(Some(CONNECT_TIMEOUT))
        .map_err(|error| refused(&error))?;
    while tls.is_handshaking() {
        tls.complete_io(stream).map_err(|error| refused(&error))?;
    }
    stream
        .set_read_timeout(None)
        .map_err(|error| refused(&error))?;
    Ok(tls)
}

/// The plain bytes in the records that arrived; what TLS answers by itself goes out on `writer`.
fn open_records(
    tls: &mut ClientConnection,
    mut records: &[u8],
    writer: &mut TcpStream,
) -> Result<Vec<u8>, String> {
    let mut data = Vec::new();
    while !records.is_empty() {
        tls.read_tls(&mut records)
            .map_err(|error| error.to_string())?;
        tls.process_new_packets()
            .map_err(|error| error.to_string())?;
        match tls.reader().read_to_end(&mut data) {
            Ok(_) => {}
            Err(error) if error.kind() == ErrorKind::WouldBlock => {}
            Err(error) => return Err(error.to_string()),
        }
    }
    while tls.wants_write() {
        tls.write_tls(writer).map_err(|error| error.to_string())?;
    }
    Ok(data)
}

/// Sends `bytes` as TLS records.
fn seal(tls: &mut ClientConnection, bytes: &[u8], stream: &mut TcpStream) -> std::io::Result<()> {
    tls.writer().write_all(bytes)?;
    while tls.wants_write() {
        tls.write_tls(stream)?;
    }
    Ok(())
}

/// One call to the TV's REST port, bounded in length and, as a whole, in time.
fn tv_rest(
    address: SocketAddr,
    method: &str,
    path: &str,
    timeout_ms: u64,
) -> Result<(u16, String), Failure> {
    let unreachable = |error: std::io::Error| fail("EHOSTUNREACH", error);
    let timeout = Duration::from_millis(timeout_ms.max(1));
    let end = Instant::now() + timeout;
    let mut stream = TcpStream::connect_timeout(&address, timeout).map_err(unreachable)?;
    stream
        .write_all(
            format!("{method} {path} HTTP/1.0\r\nHost: {address}\r\nContent-Length: 0\r\n\r\n")
                .as_bytes(),
        )
        .map_err(unreachable)?;
    let mut bytes = Vec::new();
    let mut buffer = [0u8; 4096];
    while bytes.len() < MAX_TV_ANSWER {
        let left = end.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return Err(unreachable(ErrorKind::TimedOut.into()));
        }
        stream.set_read_timeout(Some(left)).map_err(unreachable)?;
        match stream.read(&mut buffer).map_err(unreachable)? {
            0 => break,
            read => bytes.extend_from_slice(&buffer[..read]),
        }
    }
    let text = String::from_utf8_lossy(&bytes);
    let status = text
        .strip_prefix("HTTP/")
        .and_then(|rest| rest.get(4..7))
        .and_then(|code| code.parse().ok());
    let body = text
        .split_once("\r\n\r\n")
        .map(|(_, body)| body)
        .unwrap_or("");
    Ok((status.unwrap_or(0), body.to_string()))
}

impl Tcp {
    pub fn new(emit: Emit) -> Self {
        Tcp {
            emit,
            ids: AtomicU32::new(1),
            sockets: Mutex::new(HashMap::new()),
            tls: Mutex::new(HashMap::new()),
            servers: Mutex::new(HashMap::new()),
            exchanges: Mutex::new(HashMap::new()),
            sign_in: Mutex::new(Vec::new()),
        }
    }

    fn send(&self, event: &str, payload: Payload) {
        (self.emit)(event, payload);
    }

    /// Connects to the TV's sdbd, or to its remote control (with `ca` on the TLS port); every
    /// piece that arrives goes to the page as "data".
    pub fn connect(
        self: &Arc<Self>,
        host: &str,
        port: u16,
        ca: Option<&str>,
    ) -> Result<u32, Failure> {
        let address = private_host(host);
        match (address, port, ca) {
            (Some(address), SDB_PORT | REMOTE_PORT, None) => {
                self.open(SocketAddr::from((address, port)), None)
            }
            (Some(address), REMOTE_TLS_PORT, Some(ca)) => {
                self.open(SocketAddr::from((address, port)), Some(ca))
            }
            _ => Err(fail(
                "EHOSTUNREACH",
                "Only the TV's sdb and remote control ports can be reached",
            )),
        }
    }

    fn open(self: &Arc<Self>, address: SocketAddr, ca: Option<&str>) -> Result<u32, Failure> {
        let mut stream =
            TcpStream::connect_timeout(&address, CONNECT_TIMEOUT).map_err(|error| {
                let code = if error.kind() == ErrorKind::TimedOut {
                    "EHOSTUNREACH"
                } else {
                    "ECONNREFUSED"
                };
                fail(code, error)
            })?;
        let _ = stream.set_nodelay(true);
        let tls = match ca {
            Some(ca) => Some(Arc::new(Mutex::new(handshake(&mut stream, address, ca)?))),
            None => None,
        };
        let mut reader = stream
            .try_clone()
            .map_err(|error| fail("ECONNRESET", error))?;
        let mut writer = stream
            .try_clone()
            .map_err(|error| fail("ECONNRESET", error))?;
        let id = self.ids.fetch_add(1, Ordering::SeqCst);
        self.sockets.lock().unwrap().insert(id, stream);
        if let Some(tls) = &tls {
            self.tls.lock().unwrap().insert(id, tls.clone());
        }
        let tcp = self.clone();
        thread::spawn(move || {
            let mut buffer = [0u8; 8192];
            loop {
                let read = match reader.read(&mut buffer) {
                    Ok(0) => break,
                    Ok(read) => read,
                    Err(error) if error.kind() == ErrorKind::Interrupted => continue,
                    Err(error) => {
                        tcp.broken(id, error.to_string());
                        break;
                    }
                };
                let data = match &tls {
                    None => Ok(buffer[..read].to_vec()),
                    Some(tls) => {
                        open_records(&mut tls.lock().unwrap(), &buffer[..read], &mut writer)
                    }
                };
                match data {
                    Ok(data) if data.is_empty() => {}
                    Ok(data) => tcp.send(
                        "data",
                        Payload {
                            id,
                            data: Some(BASE64.encode(&data)),
                            ..Payload::default()
                        },
                    ),
                    Err(error) => {
                        tcp.broken(id, error);
                        break;
                    }
                }
            }
            tcp.tls.lock().unwrap().remove(&id);
            if let Some(stream) = tcp.sockets.lock().unwrap().remove(&id) {
                let _ = stream.shutdown(Shutdown::Both);
            }
            tcp.send(
                "close",
                Payload {
                    id,
                    ..Payload::default()
                },
            );
        });
        Ok(id)
    }

    /// A socket the page closed is not an error.
    fn broken(&self, id: u32, message: String) {
        if self.sockets.lock().unwrap().contains_key(&id) {
            self.send(
                "error",
                Payload {
                    id,
                    message: Some(message),
                    code: Some("ECONNRESET".into()),
                    ..Payload::default()
                },
            );
        }
    }

    fn stream(&self, id: u32) -> Option<TcpStream> {
        self.sockets.lock().unwrap().get(&id)?.try_clone().ok()
    }

    /// The page sends the writes of one socket one after the other (src/tcp.ts), so they keep their order.
    pub fn write(&self, id: u32, data: &str) -> Result<(), Failure> {
        let bytes = BASE64.decode(data).map_err(|error| fail("EINVAL", error))?;
        let mut stream = self
            .stream(id)
            .ok_or_else(|| fail("ECONNRESET", "closed"))?;
        let tls = self.tls.lock().unwrap().get(&id).cloned();
        let sent = match tls {
            None => stream.write_all(&bytes),
            Some(tls) => seal(&mut tls.lock().unwrap(), &bytes, &mut stream),
        };
        sent.map_err(|error| {
            let _ = stream.shutdown(Shutdown::Both);
            fail("ECONNRESET", error)
        })
    }

    /// Closes this side only; the TV's close comes back as "close".
    pub fn end(&self, id: u32) {
        if let Some(stream) = self.stream(id) {
            let _ = stream.shutdown(Shutdown::Write);
        }
    }

    pub fn close(&self, id: u32) {
        self.tls.lock().unwrap().remove(&id);
        if let Some(stream) = self.sockets.lock().unwrap().remove(&id) {
            let _ = stream.shutdown(Shutdown::Both);
        }
    }

    /// Serves the sealed certificate at /handoff/<serveId> to the TV only and takes its
    /// acknowledgement (docs/handoff.md); reports "fetched", "acked", "notneeded" and "contested",
    /// and "csr" with the certificate request the store posts when it is asked for one.
    pub fn serve_once(
        self: &Arc<Self>,
        host: &str,
        tv_ip: &str,
        serve_id: &str,
        key: &str,
        body: &str,
        ack_wait_ms: u64,
    ) -> Result<(u32, u16), Failure> {
        let bad = || fail("EINVAL", "bad handoff request");
        let host = private_host(host).ok_or_else(bad)?;
        let tv = private_host(tv_ip).ok_or_else(bad)?;
        hex_bytes(serve_id, 16).ok_or_else(bad)?;
        let key = hex_bytes(key, 32).ok_or_else(bad)?;
        let body = BASE64.decode(body).map_err(|_| bad())?;
        self.serve(host, tv, serve_id, key, body, ack_wait_ms)
    }

    fn serve(
        self: &Arc<Self>,
        host: Ipv4Addr,
        tv: Ipv4Addr,
        serve_id: &str,
        key: Vec<u8>,
        body: Vec<u8>,
        ack_wait_ms: u64,
    ) -> Result<(u32, u16), Failure> {
        let socket = TcpListener::bind((host, 0)).map_err(|error| fail("EADDRINUSE", error))?;
        let port = socket
            .local_addr()
            .map_err(|error| fail("EADDRINUSE", error))?
            .port();
        let id = self.ids.fetch_add(1, Ordering::SeqCst);
        let state = Arc::new(Mutex::new(Handoff::default()));
        let base = format!("/handoff/{serve_id}");
        let ack = mac(&key, &format!("ack{serve_id}"));
        let not_needed = mac(&key, &format!("notneeded{serve_id}"));
        let serve_id = serve_id.to_string();
        let tcp = self.clone();
        let contest = move |tcp: &Tcp, state: &mut Handoff| {
            if !state.contested && !state.done {
                state.contested = true;
                tcp.send(
                    "contested",
                    Payload {
                        id,
                        ..Payload::default()
                    },
                );
            }
        };
        let listener = Listener::start(socket, move |mut client| {
            let Ok(request) = read_request(&mut client) else {
                return;
            };
            let from_tv = client
                .peer_addr()
                .is_ok_and(|peer| peer.ip() == IpAddr::V4(tv));
            let mut status = 404;
            let mut payload: &[u8] = &[];
            let mut event = None;
            let mut csr = None;
            if request.method == "GET" && request.target == base {
                let mut handoff = state.lock().unwrap();
                if !from_tv || handoff.fetched {
                    status = if from_tv { 410 } else { 403 };
                    contest(&tcp, &mut handoff);
                } else {
                    status = 200;
                    payload = &body;
                }
            } else if request.method == "POST" && request.target == base.clone() + "/ack" {
                // The body is read even when refused, so the client gets the answer, not a reset.
                let text = if request.length <= MAX_ACK_BODY {
                    String::from_utf8_lossy(&read_body(&mut client, request.length)).into_owned()
                } else {
                    String::new()
                };
                let mut handoff = state.lock().unwrap();
                let given = if from_tv && handoff.fetched {
                    given_mac(&text)
                } else {
                    ""
                };
                if !given.is_empty() && same(given, &ack) {
                    status = 204;
                    handoff.done = true;
                    event = Some("acked");
                } else if !given.is_empty() && same(given, &not_needed) {
                    status = 204;
                    handoff.done = true;
                    event = Some("notneeded");
                } else {
                    status = 403;
                    contest(&tcp, &mut handoff);
                }
            } else if let Some(given) = request
                .target
                .strip_prefix(&format!("{base}/csr/"))
                .filter(|_| request.method == "POST")
            {
                // The store's certificate request for a renewal; the MAC in the path covers the body.
                // It is read even when refused, as the acknowledgement is.
                status = 403;
                if request.length <= MAX_CSR {
                    let body = read_body(&mut client, request.length);
                    let text = String::from_utf8_lossy(&body).into_owned();
                    if from_tv && same(given, &mac(&key, &format!("csr{serve_id}{text}"))) {
                        status = 204;
                        event = Some("csr");
                        csr = Some(text);
                    }
                }
            }
            respond(&mut client, status, "application/json", payload);
            // Fetched means the TV got all of it: only then is a second fetch a second fetch.
            if status == 200 {
                let mut handoff = state.lock().unwrap();
                if !handoff.fetched {
                    handoff.fetched = true;
                    drop(handoff);
                    tcp.send(
                        "fetched",
                        Payload {
                            id,
                            ..Payload::default()
                        },
                    );
                    let (tcp, state) = (tcp.clone(), state.clone());
                    thread::spawn(move || {
                        thread::sleep(Duration::from_millis(ack_wait_ms));
                        contest(&tcp, &mut state.lock().unwrap());
                    });
                }
            }
            if let Some(event) = event {
                tcp.send(
                    event,
                    Payload {
                        id,
                        csr,
                        ..Payload::default()
                    },
                );
            }
        });
        self.servers.lock().unwrap().insert(id, listener);
        Ok((id, port))
    }

    /// Serves the second exchange at /handoff/<serveId> to the TV only: gives it `public`, reports
    /// "asked" with what it sent, and gives it the answer of `answer_exchange`; reports "shown" when it
    /// shows the number, "told" when it got a refusal, "acked" and "contested".
    pub fn serve_exchange(
        self: &Arc<Self>,
        host: &str,
        tv_ip: &str,
        serve_id: &str,
        public: &str,
        ack_wait_ms: u64,
    ) -> Result<(u32, u16), Failure> {
        let bad = || fail("EINVAL", "bad handoff request");
        let host = private_host(host).ok_or_else(bad)?;
        let tv = private_host(tv_ip).ok_or_else(bad)?;
        hex_bytes(serve_id, 16).ok_or_else(bad)?;
        hex_bytes(public, 65).ok_or_else(bad)?;
        self.exchange(host, tv, serve_id, public, ack_wait_ms)
    }

    fn exchange(
        self: &Arc<Self>,
        host: Ipv4Addr,
        tv: Ipv4Addr,
        serve_id: &str,
        public: &str,
        ack_wait_ms: u64,
    ) -> Result<(u32, u16), Failure> {
        let taken = |error| fail("EADDRINUSE", error);
        let socket = TcpListener::bind((host, 0)).map_err(taken)?;
        let port = socket.local_addr().map_err(taken)?.port();
        let id = self.ids.fetch_add(1, Ordering::SeqCst);
        let exchange = Arc::new(Exchange::default());
        self.exchanges.lock().unwrap().insert(id, exchange.clone());
        let base = format!("/handoff/{serve_id}");
        let (shown_path, ack_path) = (format!("{base}/shown"), format!("{base}/ack"));
        let own_key = format!("{{\"pub\":\"{public}\"}}");
        let tcp = self.clone();
        let listener = Listener::start(socket, move |mut client| {
            let Ok(request) = read_request(&mut client) else {
                return;
            };
            let target = request.target.as_str();
            let (get, post) = (request.method == "GET", request.method == "POST");
            let known = target == base && (get || post)
                || [&shown_path, &ack_path].contains(&&request.target) && post;
            if !known {
                respond(&mut client, 404, "application/json", &[]);
                return;
            }
            // Read before it is judged, so the client gets the answer, not a reset.
            let text = if request.length <= MAX_QUESTION {
                read_body(&mut client, request.length)
            } else {
                Vec::new()
            };
            let from_tv = client
                .peer_addr()
                .is_ok_and(|peer| peer.ip() == IpAddr::V4(tv));
            if !from_tv {
                tcp.contest(id, &exchange);
                respond(&mut client, 403, "application/json", &[]);
            } else if get {
                tcp.give(id, &exchange, &mut client, ack_wait_ms);
            } else if target == base {
                let status = tcp.ask(id, &exchange, &text);
                let body = if status == 200 {
                    own_key.as_bytes()
                } else {
                    &[]
                };
                respond(&mut client, status, "application/json", body);
            } else if target == shown_path {
                respond(&mut client, 204, "application/json", &[]);
                tcp.tell("shown", id);
            } else {
                tcp.acknowledge(id, &exchange, &mut client, &text);
            }
        });
        self.servers.lock().unwrap().insert(id, listener);
        Ok((id, port))
    }

    fn contest(&self, id: u32, exchange: &Exchange) {
        let mut asked = exchange.asked.lock().unwrap();
        if !asked.contested && !asked.done {
            asked.contested = true;
            drop(asked);
            self.tell("contested", id);
        }
    }

    fn tell(&self, event: &str, id: u32) {
        self.send(
            event,
            Payload {
                id,
                ..Payload::default()
            },
        );
    }

    /// The TV's one-time key; answered once the page has an answer to follow it.
    fn ask(&self, id: u32, exchange: &Exchange, text: &[u8]) -> u16 {
        let question: Value = serde_json::from_slice(text).unwrap_or_default();
        let (Some(theirs), Some(has)) = (question["pub"].as_str(), question["has"].as_str()) else {
            return 400;
        };
        if hex_bytes(theirs, 65).is_none() {
            return 400;
        }
        let mut asked = exchange.asked.lock().unwrap();
        match &asked.theirs {
            Some(known) if known != theirs => {
                drop(asked);
                self.contest(id, exchange);
                return 403;
            }
            Some(_) => {}
            None => {
                asked.theirs = Some(theirs.to_string());
                self.send(
                    "asked",
                    Payload {
                        id,
                        public: Some(theirs.to_string()),
                        has: Some(has.to_string()),
                        ..Payload::default()
                    },
                );
            }
        }
        let asked = exchange
            .changed
            .wait_while(asked, |asked| asked.answer.is_none() && !asked.closed)
            .unwrap();
        if asked.closed {
            410
        } else {
            200
        }
    }

    /// The page's answer; a certificate is given once, and its acknowledgement is awaited.
    fn give(&self, id: u32, exchange: &Arc<Exchange>, client: &mut TcpStream, ack_wait_ms: u64) {
        let mut asked = exchange.asked.lock().unwrap();
        let answer = asked.answer.clone().filter(|_| !asked.closed);
        let status = answer.as_ref().map_or(404, |answer| answer.status);
        if status == 200 {
            if asked.finished {
                drop(asked);
                self.contest(id, exchange);
                respond(client, 410, "application/json", &[]);
                return;
            }
            // From here on a part of it may have been read.
            asked.fetched = true;
        }
        drop(asked);
        let body = answer.map_or_else(Vec::new, |answer| answer.body.clone());
        respond(client, status, "application/json", &body);
        if status == 204 || status == 410 {
            self.tell("told", id);
        }
        if status != 200 {
            return;
        }
        let mut asked = exchange.asked.lock().unwrap();
        if asked.finished {
            return;
        }
        asked.finished = true;
        let _ = client.shutdown(Shutdown::Both);
        let late = exchange
            .changed
            .wait_timeout_while(asked, Duration::from_millis(ack_wait_ms), |asked| {
                !asked.done && !asked.closed
            })
            .unwrap()
            .1
            .timed_out();
        if late {
            self.contest(id, exchange);
        }
    }

    fn acknowledge(&self, id: u32, exchange: &Exchange, client: &mut TcpStream, text: &[u8]) {
        let mut asked = exchange.asked.lock().unwrap();
        let text = String::from_utf8_lossy(text);
        let given = given_mac(&text);
        // The right MAC proves that the TV opened it, also when it comes before this side saw the end.
        let wanted = asked.answer.as_ref().map_or("", |answer| &answer.ack);
        let right = !given.is_empty() && same(given, wanted);
        if !right {
            drop(asked);
            self.contest(id, exchange);
            respond(client, 403, "application/json", &[]);
            return;
        }
        asked.done = true;
        drop(asked);
        exchange.changed.notify_all();
        respond(client, 204, "application/json", &[]);
        self.tell("acked", id);
    }

    /// Sets what the TV gets from now on; `body` as it goes out, `ack` the MAC that proves that it was opened.
    pub fn answer_exchange(
        &self,
        id: u32,
        status: u16,
        body: String,
        ack: String,
    ) -> Result<(), Failure> {
        if !matches!(status, 200 | 202 | 204 | 410) {
            return Err(fail("EINVAL", "no such answer"));
        }
        let exchanges = self.exchanges.lock().unwrap();
        let exchange = exchanges.get(&id).ok_or_else(|| fail("EINVAL", "closed"))?;
        exchange.asked.lock().unwrap().answer = Some(Arc::new(Answer {
            status,
            body: body.into_bytes(),
            ack,
        }));
        exchange.changed.notify_all();
        Ok(())
    }

    /// True when a certificate of the second exchange was read, or a part of it: none is read after this.
    pub fn stop_serving(&self, id: u32) -> bool {
        if let Some(listener) = self.servers.lock().unwrap().remove(&id) {
            listener.stop();
        }
        let Some(exchange) = self.exchanges.lock().unwrap().remove(&id) else {
            return false;
        };
        let mut asked = exchange.asked.lock().unwrap();
        asked.closed = true;
        exchange.changed.notify_all();
        asked.fetched
    }

    /// Catches Samsung's sign-in redirect on 127.0.0.1 and ::1 for one answer; reports "signin".
    /// Refuses when another program holds the port, since that program would get the answer.
    pub fn listen_sign_in(self: &Arc<Self>, path: &str, port: u16) -> Result<(), Failure> {
        if path != SIGN_IN_PATH {
            return Err(fail("EINVAL", "bad path"));
        }
        self.stop_sign_in();
        for host in [IpAddr::from(Ipv4Addr::LOCALHOST), "::1".parse().unwrap()] {
            let socket = match TcpListener::bind((host, port)) {
                Ok(socket) => socket,
                // A computer without ::1 is fine; a port another program holds is not.
                Err(error) if host.is_ipv6() && error.kind() != ErrorKind::AddrInUse => continue,
                Err(_) => {
                    self.stop_sign_in();
                    return Err(fail(
                        "EADDRINUSE",
                        format!("port {port} is taken by another program"),
                    ));
                }
            };
            let tcp = self.clone();
            let listener = Listener::start(socket, move |mut client| {
                tcp.answer_sign_in(&mut client, port)
            });
            self.sign_in.lock().unwrap().push(listener);
        }
        Ok(())
    }

    pub fn stop_sign_in(&self) {
        for listener in self.sign_in.lock().unwrap().drain(..) {
            listener.stop();
        }
    }

    fn answer_sign_in(&self, client: &mut TcpStream, port: u16) {
        let Ok(request) = read_request(client) else {
            return;
        };
        let own = [
            format!("localhost:{port}"),
            format!("127.0.0.1:{port}"),
            format!("[::1]:{port}"),
        ]
        .contains(&request.host);
        let (path, query) = match request.target.split_once('?') {
            Some((path, _)) => (path, true),
            None => (request.target.as_str(), false),
        };
        let mut answer = None;
        let (status, page) = if !own || path != SIGN_IN_PATH {
            (404, "not found")
        } else if request.method == "GET" && query {
            answer = Some(format!("http://localhost:{port}{}", request.target));
            (200, SIGNED_IN)
        } else if request.method == "GET" {
            (200, PASTE_PAGE)
        } else if request.method == "POST" && request.length > 0 && request.length <= MAX_ANSWER {
            let body = read_body(client, request.length);
            answer = form_urlencoded::parse(&body)
                .find(|(name, _)| name == "code")
                .map(|(_, value)| value.into_owned());
            if answer.is_some() {
                (200, SIGNED_IN)
            } else {
                (400, "bad request")
            }
        } else {
            (400, "bad request")
        };
        // Any page can send the browser here: another text must not end the wait for the answer.
        let (status, page) = if answer.as_deref().is_some_and(|text| !is_answer(text)) {
            answer = None;
            (400, WRONG_PAGE)
        } else {
            (status, page)
        };
        respond(client, status, "text/html; charset=utf-8", page.as_bytes());
        if let Some(answer) = answer {
            self.stop_sign_in();
            self.send(
                "signin",
                Payload {
                    id: 0,
                    data: Some(answer),
                    ..Payload::default()
                },
            );
        }
    }

    /// The TV's REST answer, or what TizenShelf on it says of itself (docs/handoff.md, "Ready"):
    /// plain HTTP to a private address, on their two ports and paths only.
    pub fn http_get(&self, url: &str, timeout_ms: u64) -> Result<(u16, String), Failure> {
        let refused = || fail("EACCES", "Only the TV's own answers can be read");
        let rest = url.strip_prefix("http://").ok_or_else(refused)?;
        let (host, port, path) = [(8001, "/api/v2/"), (2792, "/ready")]
            .into_iter()
            .find_map(|(port, path)| {
                let host = rest.strip_suffix(&format!(":{port}{path}"))?;
                Some((host, port, path))
            })
            .ok_or_else(refused)?;
        let address = private_host(host).ok_or_else(refused)?;
        tv_rest((address, port).into(), "GET", path, timeout_ms)
    }

    /// TizenShelf on the TV, by the same port: asked for (GET) or opened (POST). The TV's Apps can be
    /// asked for only; no other app and no other path.
    pub fn tv_app(
        &self,
        host: &str,
        id: &str,
        method: &str,
        timeout_ms: u64,
    ) -> Result<(u16, String), Failure> {
        let refused = || {
            fail(
                "EACCES",
                "Only TizenShelf and Apps on a TV on the home network can be asked",
            )
        };
        let address = private_host(host).ok_or_else(refused)?;
        let allowed = match method {
            "GET" => id == STORE_APP || APPS_IDS.contains(&id),
            "POST" => id == STORE_APP,
            _ => false,
        };
        if !allowed {
            return Err(refused());
        }
        let path = format!("/api/v2/applications/{id}");
        tv_rest((address, 8001).into(), method, &path, timeout_ms)
    }

    /// Samsung's certificate request: https to their service only; the answer comes back as base64.
    pub fn http_post(
        &self,
        url: &str,
        headers: &HashMap<String, String>,
        body: &str,
    ) -> Result<(u16, String), Failure> {
        let parsed = tauri::Url::parse(url).map_err(|error| fail("EINVAL", error))?;
        if parsed.scheme() != "https" || parsed.host_str() != Some(SAMSUNG_HOST) {
            return Err(fail(
                "EACCES",
                "Only Samsung's certificate service can be called",
            ));
        }
        let body = BASE64.decode(body).map_err(|error| fail("EINVAL", error))?;
        let agent: ureq::Agent = ureq::Agent::config_builder()
            .http_status_as_error(false)
            .timeout_connect(Some(Duration::from_secs(30)))
            .timeout_global(Some(Duration::from_secs(90)))
            .build()
            .into();
        let mut request = agent.post(url);
        for (name, value) in headers {
            request = request.header(name, value);
        }
        let mut answer = request
            .send(&body[..])
            .map_err(|error| fail("EHOSTUNREACH", error))?;
        let status = answer.status().as_u16();
        let bytes = answer
            .body_mut()
            .with_config()
            .limit(MAX_SAMSUNG_ANSWER)
            .read_to_vec()
            .map_err(|error| fail("EHOSTUNREACH", error))?;
        Ok((status, BASE64.encode(bytes)))
    }
}

/// This computer's IPv4 addresses with their netmasks, so the page can tell which one the TV can reach.
#[derive(Serialize)]
pub struct Interface {
    family: &'static str,
    internal: bool,
    pub address: String,
    netmask: String,
    name: String,
}

pub fn interfaces() -> Vec<Interface> {
    if_addrs::get_if_addrs()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|entry| match entry.addr {
            if_addrs::IfAddr::V4(ref v4) => Some(Interface {
                family: "IPv4",
                internal: entry.is_loopback(),
                address: v4.ip.to_string(),
                netmask: v4.netmask.to_string(),
                name: entry.name.clone(),
            }),
            _ => None,
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;

    fn tcp() -> (Arc<Tcp>, mpsc::Receiver<(String, Payload)>) {
        let (sender, events) = mpsc::channel();
        let sender = Mutex::new(sender);
        let emit: Emit = Arc::new(move |event, payload| {
            let _ = sender.lock().unwrap().send((event.to_string(), payload));
        });
        (Arc::new(Tcp::new(emit)), events)
    }

    fn next(events: &mpsc::Receiver<(String, Payload)>) -> (String, Payload) {
        events
            .recv_timeout(Duration::from_secs(5))
            .expect("an event")
    }

    fn http(address: SocketAddr, request: &str) -> String {
        let mut stream = TcpStream::connect(address).unwrap();
        stream.write_all(request.as_bytes()).unwrap();
        let mut text = String::new();
        stream.read_to_string(&mut text).unwrap();
        text
    }

    #[test]
    fn only_private_addresses_and_the_sdb_port_are_reached() {
        let (tcp, _) = tcp();
        for (host, port) in [
            ("8.8.8.8", SDB_PORT),
            ("127.0.0.1", SDB_PORT),
            ("10.0.0.1", 22),
            ("tv.local", SDB_PORT),
            ("10.0.0.1", REMOTE_TLS_PORT),
        ] {
            assert_eq!(
                tcp.connect(host, port, None).unwrap_err().code,
                "EHOSTUNREACH"
            );
        }
        assert!(tcp.http_get("http://8.8.8.8:8001/api/v2/", 100).is_err());
        for url in [
            "http://10.0.0.1:8001/other",
            "http://10.0.0.1:8001/ready",
            "http://10.0.0.1:2792/123456/",
            "http://8.8.8.8:2792/ready",
        ] {
            assert_eq!(tcp.http_get(url, 100).unwrap_err().code, "EACCES", "{url}");
        }
        for host in ["8.8.8.8", "127.0.0.1", "tv.local", "10.0.0.1:8001/other?"] {
            assert_eq!(
                tcp.tv_app(host, "TizenShelf.App", "POST", 100)
                    .unwrap_err()
                    .code,
                "EACCES"
            );
        }
        for (id, method) in [
            ("com.samsung.tv.store", "POST"),
            ("org.volt.apps", "POST"),
            ("org.tizen.browser", "GET"),
            ("TizenShelf.App", "DELETE"),
        ] {
            assert_eq!(
                tcp.tv_app("10.0.0.1", id, method, 100).unwrap_err().code,
                "EACCES"
            );
        }
        let none = HashMap::new();
        assert_eq!(
            tcp.http_post("https://example.com/x", &none, "")
                .unwrap_err()
                .code,
            "EACCES"
        );
        assert_eq!(
            tcp.http_post("http://svdca.samsungqbe.com/x", &none, "")
                .unwrap_err()
                .code,
            "EACCES"
        );
    }

    #[test]
    fn the_tv_remote_certificate_passes_with_its_root_only() {
        // As a Samsung TV sent it on port 8002: its certificate, then the root that signed it.
        let chain = include_str!("../../../core/test/fixtures/smart-view-tv-chain.pem");
        let root = &chain[chain.rfind("-----BEGIN").unwrap()..];
        let leaf = CertificateDer::from_pem_slice(chain.as_bytes()).unwrap();
        let tv = ServerName::IpAddress(Ipv4Addr::new(10, 0, 0, 9).into());
        let check = |ca: &str| {
            root_only(ca)
                .unwrap()
                .verify_server_cert(&leaf, &[], &tv, &[], UnixTime::now())
        };
        assert!(check(root).is_ok());
        let other = include_str!("../../../core/ca/vd_tizen_dev_author_ca.cer");
        assert!(check(other).is_err());
    }

    #[test]
    fn the_handoff_serves_the_tv_once_and_takes_its_signed_acknowledgement() {
        // The TV is this machine here: 127.0.0.1 at both ends, past the private-address check.
        let (tcp, events) = tcp();
        let key = vec![7u8; 32];
        let serve = "0123456789abcdef0123456789abcdef";
        let loopback = Ipv4Addr::LOCALHOST;
        let (id, port) = tcp
            .serve(
                loopback,
                loopback,
                serve,
                key.clone(),
                b"sealed".to_vec(),
                60_000,
            )
            .unwrap();
        let at = SocketAddr::from((loopback, port));
        let base = format!("/handoff/{serve}");
        // An acknowledgement before the fetch is someone else's.
        assert!(http(
            at,
            &format!("POST {base}/ack HTTP/1.1\r\ncontent-length: 2\r\n\r\n{{}}")
        )
        .starts_with("HTTP/1.1 403"));
        assert_eq!(
            next(&events),
            (
                "contested".into(),
                Payload {
                    id,
                    ..Payload::default()
                }
            )
        );
        let first = http(at, &format!("GET {base} HTTP/1.1\r\n\r\n"));
        assert!(first.starts_with("HTTP/1.1 200") && first.ends_with("sealed"));
        assert_eq!(next(&events).0, "fetched");
        assert!(http(at, &format!("GET {base} HTTP/1.1\r\n\r\n")).starts_with("HTTP/1.1 410"));
        let body = format!("{{\"mac\":\"{}\"}}", mac(&key, &format!("ack{serve}")));
        let ack = format!(
            "POST {base}/ack HTTP/1.1\r\ncontent-length: {}\r\n\r\n{body}",
            body.len()
        );
        assert!(http(at, &ack).starts_with("HTTP/1.1 204"));
        assert_eq!(next(&events).0, "acked");
        tcp.stop_serving(id);
        thread::sleep(Duration::from_millis(100));
        TcpListener::bind(at).expect("the handoff port is closed after stopping");
    }

    /// The server answers the recorded exchange as handoff-server.ts and the phone app do.
    #[test]
    fn the_second_exchange_answers_as_recorded() {
        let recorded: Value = serde_json::from_str(include_str!(
            "../../../core/test/fixtures/handoff-exchange.json"
        ))
        .unwrap();
        let text = |value: &Value| value.as_str().unwrap_or_default().to_string();
        for case in recorded["cases"].as_array().unwrap() {
            let (tcp, events) = tcp();
            let loopback = Ipv4Addr::LOCALHOST;
            let (id, port) = tcp
                .exchange(
                    loopback,
                    loopback,
                    recorded["serveId"].as_str().unwrap(),
                    recorded["installer"]["public"].as_str().unwrap(),
                    60_000,
                )
                .unwrap();
            let at = SocketAddr::from((loopback, port));
            let mut fetched = false;
            for step in case["steps"].as_array().unwrap() {
                let request = &step["request"];
                let answered = request.is_object().then(|| {
                    let body = text(&request["body"]);
                    let raw = format!(
                        "{} {} HTTP/1.1\r\ncontent-length: {}\r\n\r\n{body}",
                        text(&request["method"]),
                        text(&request["path"]),
                        body.len()
                    );
                    thread::spawn(move || http(at, &raw))
                });
                let event = &step["event"];
                fetched |= event["type"] == "fetched";
                if event.is_object() && event["type"] != "fetched" {
                    let (name, payload) = next(&events);
                    assert_eq!(name, text(&event["type"]), "{}", case["name"]);
                    assert_eq!(payload.public.as_deref(), event["pub"].as_str());
                    assert_eq!(payload.has.as_deref(), event["has"].as_str());
                }
                let answer = &step["answer"];
                if answer.is_object() {
                    let status = answer["status"].as_u64().unwrap() as u16;
                    tcp.answer_exchange(id, status, text(&answer["body"]), text(&answer["ack"]))
                        .unwrap();
                }
                if let Some(answered) = answered {
                    let response = answered.join().unwrap();
                    let status = format!("HTTP/1.1 {} ", step["response"]["status"]);
                    assert!(
                        response.starts_with(&status),
                        "{}: {response}",
                        case["name"]
                    );
                    let (_, body) = response.split_once("\r\n\r\n").unwrap();
                    assert_eq!(body, text(&step["response"]["body"]), "{}", case["name"]);
                }
            }
            assert_eq!(tcp.stop_serving(id), fetched, "{}", case["name"]);
        }
    }

    #[test]
    fn the_second_exchange_is_for_the_tv_alone_and_wants_its_acknowledgement() {
        let (tcp, events) = tcp();
        let loopback = Ipv4Addr::LOCALHOST;
        let serve = "0123456789abcdef0123456789abcdef";
        let get = format!("GET /handoff/{serve} HTTP/1.1\r\n\r\n");
        let elsewhere = Ipv4Addr::new(10, 0, 0, 9);
        let (id, port) = tcp
            .exchange(loopback, elsewhere, serve, "04", 60_000)
            .unwrap();
        assert!(http((loopback, port).into(), &get).starts_with("HTTP/1.1 403"));
        assert_eq!(next(&events).0, "contested");
        assert!(!tcp.stop_serving(id));

        let (id, port) = tcp.exchange(loopback, loopback, serve, "04", 10).unwrap();
        tcp.answer_exchange(id, 200, "sealed".into(), "00".into())
            .unwrap();
        assert!(http((loopback, port).into(), &get).ends_with("sealed"));
        assert_eq!(next(&events).0, "contested");
        assert!(tcp.stop_serving(id));
    }

    #[test]
    fn the_handoff_takes_the_stores_certificate_request_with_its_mac_only() {
        let key = vec![7u8; 32];
        let serve = "0123456789abcdef0123456789abcdef";
        let loopback = Ipv4Addr::LOCALHOST;
        let post = |port: u16, mac: &str, body: &str| {
            let head = format!("POST /handoff/{serve}/csr/{mac} HTTP/1.1\r\ncontent-length: ");
            let request = format!("{head}{}\r\n\r\n{body}", body.len());
            http(SocketAddr::from((loopback, port)), &request)[..12].to_string()
        };
        let right = |body: &str| mac(&key, &format!("csr{serve}{body}"));
        let pem = "-----BEGIN CERTIFICATE REQUEST-----\nQQ==\n-----END CERTIFICATE REQUEST-----\n";

        let (tcp, events) = tcp();
        let serving = |tv| {
            tcp.serve(loopback, tv, serve, key.clone(), vec![], 60_000)
                .unwrap()
        };
        let (id, port) = serving(loopback);
        assert_eq!(post(port, &right("another body"), pem), "HTTP/1.1 403");
        assert_eq!(post(port, "", pem), "HTTP/1.1 403");
        let long = format!(
            "POST /handoff/{serve}/csr/{} HTTP/1.1\r\ncontent-length: {}\r\n\r\n",
            right(&"x".repeat(MAX_CSR + 1)),
            MAX_CSR + 1
        );
        let refused = http(SocketAddr::from((loopback, port)), &long);
        assert!(refused.starts_with("HTTP/1.1 403"));
        // None of these says that the certificate was taken: the first event is the right request.
        assert_eq!(post(port, &right(pem), pem), "HTTP/1.1 204");
        let (event, payload) = next(&events);
        assert_eq!(
            (event.as_str(), payload.id, payload.csr.as_deref()),
            ("csr", id, Some(pem))
        );
        // A store without a certificate, or on a TV that cannot renew, sends an empty one.
        assert_eq!(post(port, &right(""), ""), "HTTP/1.1 204");
        assert_eq!(next(&events).1.csr.as_deref(), Some(""));

        let (_, other) = serving(Ipv4Addr::new(10, 0, 0, 9));
        assert_eq!(post(other, &right(pem), pem), "HTTP/1.1 403");
    }

    #[test]
    fn the_tv_is_asked_for_the_store_and_a_slow_or_long_answer_ends() {
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = server.local_addr().unwrap();
        thread::spawn(move || {
            for client in server.incoming() {
                let mut client = client.unwrap();
                let request = read_request(&mut client).unwrap();
                match request.target.as_str() {
                    "/slow" => {
                        // A byte now and then: each read is quick, the whole is not.
                        while client.write_all(b"x").is_ok() {
                            thread::sleep(Duration::from_millis(20));
                        }
                    }
                    "/long" => while client.write_all(&[b'x'; 4096]).is_ok() {},
                    target => {
                        let said = format!("{} {target}", request.method);
                        respond(&mut client, 200, "application/json", said.as_bytes());
                    }
                }
            }
        });
        for method in ["GET", "POST"] {
            let (status, body) =
                tv_rest(address, method, "/api/v2/applications/TizenShelf.App", 2000).unwrap();
            assert_eq!(status, 200);
            assert_eq!(
                body,
                format!("{method} /api/v2/applications/TizenShelf.App")
            );
        }
        assert!(tv_rest(address, "GET", "/slow", 200).is_err());
        let (_, body) = tv_rest(address, "GET", "/long", 5000).unwrap();
        assert!(body.len() <= MAX_TV_ANSWER);
    }

    #[test]
    fn a_socket_carries_bytes_both_ways_and_reports_the_close() {
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = server.local_addr().unwrap();
        thread::spawn(move || {
            let (mut peer, _) = server.accept().unwrap();
            let mut got = Vec::new();
            peer.read_to_end(&mut got).unwrap();
            peer.write_all(&got).unwrap();
        });
        let (tcp, events) = tcp();
        let id = tcp.open(address, None).unwrap();
        tcp.write(id, &BASE64.encode(b"hello")).unwrap();
        // Half closed: the peer sees the end, answers, and closes its side.
        tcp.end(id);
        let (event, payload) = next(&events);
        assert_eq!(
            (event.as_str(), payload.data),
            ("data", Some(BASE64.encode(b"hello")))
        );
        assert_eq!(
            next(&events),
            (
                "close".into(),
                Payload {
                    id,
                    ..Payload::default()
                }
            )
        );
        assert_eq!(tcp.write(id, "").unwrap_err().code, "ECONNRESET");
    }

    #[test]
    fn the_sign_in_answer_is_taken_once_from_the_form_post() {
        let (tcp, events) = tcp();
        let port = TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        tcp.listen_sign_in(SIGN_IN_PATH, port).unwrap();
        let at = SocketAddr::from(([127, 0, 0, 1], port));
        let host = format!("Host: localhost:{port}");
        assert!(
            http(at, &format!("GET /other HTTP/1.1\r\n{host}\r\n\r\n")).starts_with("HTTP/1.1 404")
        );
        assert!(http(
            at,
            &format!("GET {SIGN_IN_PATH} HTTP/1.1\r\nHost: evil:{port}\r\n\r\n")
        )
        .starts_with("HTTP/1.1 404"));
        let post = |body: &str| {
            let head = format!("POST {SIGN_IN_PATH} HTTP/1.1\r\n{host}\r\ncontent-length: ");
            http(at, &format!("{head}{}\r\n\r\n{body}", body.len()))
        };
        // Any other text, as a link in another page could send, is not taken, and ends nothing.
        let link = format!("GET {SIGN_IN_PATH}?x=1 HTTP/1.1\r\n{host}\r\n\r\n");
        for page in [http(at, &link), post("code=%7B%22error%22%3A1%7D")] {
            assert!(page.starts_with("HTTP/1.1 400"), "{page}");
            assert!(page.contains("That is not Samsung's answer"), "{page}");
        }
        let answer = post("code=%7B%22access_token%22%3A%22T%22%2C%22userId%22%3A7%7D+");
        assert!(answer.starts_with("HTTP/1.1 200"));
        let (event, payload) = next(&events);
        assert_eq!(
            (event.as_str(), payload.data.as_deref()),
            ("signin", Some("{\"access_token\":\"T\",\"userId\":7} "))
        );
        // One answer only: the port is free again.
        thread::sleep(Duration::from_millis(100));
        TcpListener::bind(at).expect("the sign-in port is closed after the answer");
    }

    #[test]
    fn samsungs_answer_is_known_in_each_form_the_engine_reads() {
        for text in [
            r#"{"access_token":"T","userId":"U"}"#,
            r#" {"accessToken":"T","user_id":7} "#,
            "http://localhost:4794/signin/callback?access_token=T&userId=U",
            "access_token=T&user_id=U",
            "http://localhost:4794/signin/callback?code=%7B%22access_token%22%3A%22T%22%2C%22userId%22%3A%22U%22%7D",
        ] {
            assert!(is_answer(text), "{text}");
        }
        for text in [
            "",
            "null",
            "7",
            "[]",
            r#"{"access_token":"T"}"#,
            r#"{"access_token":"","userId":"U"}"#,
            "http://localhost:4794/signin/callback?x=1",
            "http://localhost:4794/signin/callback?access_token=T&userId=",
            "http://localhost:4794/signin/callback?code=x&access_token=T&userId=U",
        ] {
            assert!(!is_answer(text), "{text}");
        }
    }

    #[test]
    fn a_taken_sign_in_port_is_refused() {
        let (tcp, _) = tcp();
        let taken = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = taken.local_addr().unwrap().port();
        assert_eq!(
            tcp.listen_sign_in(SIGN_IN_PATH, port).unwrap_err().code,
            "EADDRINUSE"
        );
        assert_eq!(
            tcp.listen_sign_in("/elsewhere", port).unwrap_err().code,
            "EINVAL"
        );
    }

    #[test]
    fn the_acknowledgement_mac_is_read_strictly() {
        let good = "a".repeat(64);
        assert_eq!(given_mac(&format!("{{\"mac\": \"{good}\"}}")), good);
        assert_eq!(
            given_mac(&format!("{{\"mac\":\"{}\"}}", "A".repeat(64))),
            ""
        );
        assert_eq!(given_mac(&format!("{{\"mac\":\"{good}0\"}}")), "");
        assert_eq!(given_mac("{}"), "");
    }
}
