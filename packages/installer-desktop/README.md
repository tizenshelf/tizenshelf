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
- `packages/installer-android/src/host.ts` starts the engine for both apps:
  the network addresses, a new search when the network changes, and the
  sign-in callback.
- Work that ends within 400 ms does not change the page (`HOLD_MS` in
  `src/app.ts`). A new step fades out and in; nothing slides or grows.
- Once a day the app asks GitHub for the latest release, and the page links to
  a newer installer.
- "Network settings" opens the settings of the system: on Linux, those of
  GNOME or KDE, else the help page.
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
3. compiles the Rust host with the page in it, and makes the packages of this
   system: `.deb` and `.rpm` on Linux, `.dmg` on macOS, `.msi` on Windows.

The packages are in `out/`, with the names of the release. The version is
`TIZENSHELF_VERSION` (0.0.1 when it is not set). Other arguments of
`scripts/build.mjs`:

- `--target <Rust target>` builds for another processor, for example
  `--target x86_64-apple-darwin` on an Apple silicon Mac.
- `--flatpak` also makes a Flatpak bundle (Linux). It needs `flatpak` and the
  GNOME 51 runtime:
  `flatpak install flathub org.gnome.Platform//51`.

To start the app from the sources, run `npx tauri dev` in this folder after
the first two steps (`node scripts/build.mjs`). To check that a build starts,
run the program with `--self-check`: it prints `self-check ok` and stops
when the page shows its first view, or fails after 60 seconds.

The packages are not signed yet. macOS and Windows ask before the first start.

## Tests

- `npm test` runs `test/e2e.test.mjs`. It runs the page's engine where only
  the globals of a web view exist, from finding the TV to done. A fake TV
  answers. The Rust host is replaced by functions with the names and arguments
  of the commands in `src-tauri/src/main.rs`; the test reads them there.
- `test/frames.test.mjs` opens the built page in Chromium and records each
  frame while "Search again" runs, once quick and once slow. Without Chromium
  it is skipped: `npx playwright-core install chromium`.
- `cargo test` in `src-tauri/` tests the host: the address rules, a socket,
  the handoff server and the sign-in callback. Run `node scripts/build.mjs`
  before, because the program carries the page.
