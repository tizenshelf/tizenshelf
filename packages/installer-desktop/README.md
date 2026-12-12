# TizenShelf installer for a computer

The installer as a native app for Linux, macOS and Windows. It is one window.
The page and the engine are the ones of `packages/installer`. They run in the
web view of the system: WebKitGTK on Linux, WebKit on macOS, WebView2 on
Windows. There is no local server and no browser tab. When you close the
window, the program stops.

- `src/app.ts` starts the engine in the page. The page's script
  (`packages/installer/src/ui/client.ts`) asks for `view` and sends to `act`.
  `app.ts` answers these requests in the page itself.
- The engine uses Node's `net`, `fs` and `crypto`. The bundle replaces them
  with the shims of the Android app (`packages/installer-android/src/shims`).
- `src/tcp.ts` gives those shims the `Tcp` plugin of the Android app. Here the
  plugin is the Rust host, `src-tauri/src/tcp.rs`. It gives raw TCP to the
  TV's debug bridge (sdbd), a one-shot server for the certificate handoff, the
  TV's REST answer, Samsung's certificate request, the sign-in callback on
  `localhost:4794` and the network addresses of the computer. It connects only
  to private network addresses on the TV's ports, and to Samsung's
  certificate service over https.
- A second start brings the open window to the front.
- Links to other sites, such as Samsung's sign-in, open in the browser of the
  person.

## Building

Needs Node 24 and Rust (stable, from <https://rustup.rs>). On Linux, it also
needs the WebKitGTK 4.1 development files: on Debian and Ubuntu,
`sudo apt install libwebkit2gtk-4.1-dev`; on Fedora,
`sudo dnf install webkit2gtk4.1-devel`.

```sh
npm ci
npm run build
npm run build:installer-desktop
```

The last step:

1. bundles the page and the engine (`www/`);
2. makes the icons from `packages/installer/assets/mark.svg`;
3. compiles the Rust host with the page in it, and makes the package.

The package is in `src-tauri/target/release/bundle/`. To start the app from
the sources, run `npx tauri dev` in this folder after the first two steps
(`node scripts/build.mjs`).

## Tests

- `npm test` runs `test/e2e.test.mjs`. It runs the page's engine where only
  the globals of a web view exist, from finding the TV to done. A fake TV
  answers. The Rust host is replaced by functions with the names and arguments
  of the commands in `src-tauri/src/main.rs`; the test reads them there.
- `cargo test` in `src-tauri/` tests the host: the address rules, a socket,
  the handoff server and the sign-in callback. Run `node scripts/build.mjs`
  before, because the program carries the page.
