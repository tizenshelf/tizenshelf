# TizenShelf installer for a computer

The installer as a native app for Linux, macOS and Windows. It is one window.
The page and the engine are the ones of `packages/installer`. They run in the
web view of the system: WebKitGTK on Linux, WebKit on macOS, WebView2 on
Windows. There is no local server and no browser tab. When you close the
window, or press Done on the last screen, the program stops.

- `src/app.ts` starts the engine in the page. The page's script
  (`packages/installer/src/ui/client.ts`) asks for `view` and sends to `act`.
  `app.ts` answers these requests in the page itself.
- The engine uses Node's `net`, `fs` and `crypto`. The bundle replaces them
  with the shims of the Android app (`packages/installer-android/src/shims`).
- `src/tcp.ts` gives those shims the `Tcp` plugin of the Android app. Here the
  plugin is the Rust host, `src-tauri/src/tcp.rs`. It gives raw TCP to the
  TV's debug bridge (sdbd), a connection to the TV's remote control (TLS on
  port 8002 that trusts only Samsung's Smart View root), a one-shot server for the certificate handoff, the
  TV's REST answer, TizenShelf on the TV over the same port (asked for, or
  opened), Samsung's certificate request, the sign-in callback on
  `localhost:4794` and the network addresses of the computer. It connects only
  to private network addresses on the TV's ports, and to Samsung's
  certificate service over https.
- `packages/installer-android/src/host.ts` starts the engine for both apps:
  the network addresses, a new search when the network changes, and the
  sign-in callback.
- Work that ends within 400 ms does not change the page (`HOLD_MS` in
  `src/app.ts`). A new step fades out and in; nothing slides or grows.
- Once a day the app asks GitHub for the latest release. "Update to ..."
  updates the app itself (`src/update.ts`, `src-tauri/src/update.rs`): the
  release's `SHA256SUMS` must carry a Sigstore signature by the release
  workflow of that tag, checked as the store checks its catalog, and the
  package must have the hash that list gives. Then Windows runs the new `.msi`,
  macOS replaces the app from the `.dmg` and starts it again, and on Linux the
  system's software app installs the `.deb`, `.rpm` or Flatpak. The new version
  deletes the downloaded package at its start. When a check
  fails, the page links to the release instead. The app does not install its
  update while it works on a TV.
- "Network settings" opens the settings of the system: on Linux, those of
  GNOME or KDE, else the help page.
- A second start brings the open window to the front.
- Links to other sites, such as Samsung's sign-in, open in the browser of the
  person.

## Building

Needs Node.js 22 or newer and Rust (stable, from <https://rustup.rs>). On Linux, it also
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

### The `.dmg` on Linux

Linux makes the two `.dmg` files too, as Firefox's builds do: zig links the
program against Apple's macOS SDK, `rcodesign` signs it, and libdmg-hfsplus
writes the `.dmg`. This works on x86_64 Linux only. It needs `mkfs.hfsplus`
(Debian and Ubuntu: `sudo apt install hfsprogs`; Fedora:
`sudo dnf install hfsplus-tools`), and to make the tools once, `git`, `cmake`,
a C compiler and the zlib, bzip2, lzma and OpenSSL development files.

```sh
bash scripts/mac-tools.sh ~/mac-tools
export PATH="$HOME/mac-tools/bin:$PATH" SDKROOT="$HOME/mac-tools/sdk"
rustup target add aarch64-apple-darwin x86_64-apple-darwin
node scripts/build.mjs --bundle --target aarch64-apple-darwin
node scripts/build.mjs --bundle --target x86_64-apple-darwin
```

`scripts/mac-tools.sh` downloads the SDK from Apple and checks each download
against its hash. The tools take about 1.3 GB. The program is built for macOS
10.13 and newer on Intel, and for macOS 11 and newer on Apple silicon.

## Test an update

A test build trusts a fake release instead of GitHub's: set
`TIZENSHELF_TEST_ROOT` to a Sigstore trusted root file (for the page) and
`TIZENSHELF_TEST_RELEASES` to the address of the fake release, for example
`http://127.0.0.1:48731/` (for the Rust host, at compile time). The fake
release has `latest.json` (GitHub's answer, with `tag_name`) and
`download/<tag>/` with the package, `SHA256SUMS` and
`SHA256SUMS.sigstore.json`. `localSigstore()` of `packages/catalog-tools`
makes the trusted root and signs the list, with the identity
`https://github.com/tizenshelf/tizenshelf/.github/workflows/release.yml@refs/tags/<tag>`.
Set `TIZENSHELF_VERSION` to a release older than the fake one: a build without
a release version (0.0.x) does not look for updates. A release build sets
neither of the first two variables.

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
