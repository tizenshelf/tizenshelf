// SPDX-License-Identifier: GPL-3.0-only
// Makes the desktop app: the page (www/: the installer's page, its script and the engine, with
// Node's modules replaced as in the phone app), the icons, and with --bundle the packages.
//
//   node packages/installer-desktop/scripts/build.mjs [--bundle [--target <rust target>] [--flatpak]]
//
// Run `npm run build` first. --bundle needs Rust and, on Linux, the WebKitGTK 4.1 development
// files (README.md). It makes this system's packages (.deb and .rpm, .dmg, .msi) for this machine
// or for --target, with the release version (TIZENSHELF_VERSION), into out/ under the names a
// release gives them. --flatpak also makes the Flatpak bundle on Linux; it needs flatpak and the
// GNOME runtime (README.md). On Linux, --target aarch64-apple-darwin or x86_64-apple-darwin makes
// the .dmg with the tools of scripts/mac-tools.sh (README.md).
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync
} from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { buildWidget, widgetVersion } from "../../store/scripts/build-widget.mjs";
import { bundleOptions } from "../../installer-android/scripts/bundle.mjs";
import { cargoPackages, notices, npmPackages } from "../../../scripts/notices.mjs";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");

/** The esbuild options of the page's engine: the phone app's, with the Rust host for Capacitor. */
export function engineOptions(outfile) {
  const options = bundleOptions(path.join(root, "src", "app.ts"), outfile);
  options.alias["@capacitor/core"] = path.join(root, "src", "tcp.ts");
  options.minify = true;
  // The update check compares the releases with this version (update-check.ts).
  options.define["process.env.TIZENSHELF_VERSION"] = JSON.stringify(widgetVersion());
  // A test build trusts the root of a local fake release (README.md, "Test an update").
  if (process.env.TIZENSHELF_TEST_ROOT) {
    const root = readFileSync(process.env.TIZENSHELF_TEST_ROOT, "utf8");
    options.define.TIZENSHELF_TEST_ROOT = JSON.stringify(root);
  }
  return options;
}

/** Writes www/: the first view, the page's script and style, the engine and the store's widget. */
export async function buildWeb(wwwDir, widgetFile) {
  const { renderPage, CLIENT_SCRIPT, stylesheet } = require("@tizenshelf/installer/build/ui/page");
  const { initialState } = require("@tizenshelf/installer/build/engine/types");
  rmSync(wwwDir, { recursive: true, force: true });
  mkdirSync(wwwDir, { recursive: true });
  await build(engineOptions(path.join(wwwDir, "engine.js")));
  // The engine answers the page's requests, so it loads before the page's script.
  const page = renderPage(initialState("computer"), { update: null }).replace(
    '<script src="app.js">',
    '<script src="engine.js"></script><script src="app.js">'
  );
  if (!page.includes('src="engine.js"'))
    throw new Error("The page moved its script: update build.mjs");
  writeFileSync(path.join(wwwDir, "index.html"), page);
  writeFileSync(path.join(wwwDir, "app.js"), CLIENT_SCRIPT);
  writeFileSync(path.join(wwwDir, "style.css"), stylesheet());
  copyFileSync(widgetFile, path.join(wwwDir, "widget.bin"));
}

function run(command, args, cwd = root, env = {}) {
  const result = spawnSync(command, args, {
    cwd,
    stdio: "inherit",
    env: { ...process.env, ...env }
  });
  if (result.status !== 0) throw new Error(command + " " + args.join(" ") + " failed");
}

function tauri(args) {
  run(process.execPath, [require.resolve("@tauri-apps/cli/tauri.js"), ...args]);
}

const NAME = "TizenShelf Installer";
const ID = "io.github.tizenshelf.installer";
const BINARY = "tizenshelf-installer";
/** The GNOME runtime the Flatpak runs on: it carries WebKitGTK 4.1. */
const GNOME = "51";
/** The packages each system makes, by Tauri's name for them. */
const KINDS = { linux: ["deb", "rpm"], darwin: ["dmg"], win32: ["msi"] };
const SYSTEMS = { linux: "linux", darwin: "macos", win32: "windows" };
const NOTICES = "THIRD-PARTY-NOTICES.txt";

/** A package's name in a release: tizenshelf-installer-<system>-<arch>.<kind>. */
export function packageName(platform, arch, kind) {
  return "tizenshelf-installer-" + SYSTEMS[platform] + "-" + arch + "." + kind;
}

/** The architecture of a Rust target, or of this machine, as the release names it. */
export function archOf(target, machine = process.arch) {
  if (!target) return machine;
  if (target.startsWith("aarch64-")) return "arm64";
  if (target.startsWith("x86_64-")) return "x64";
  throw new Error("No release name for the target " + target);
}

/** Builds this system's packages and copies them to out/ under their release names. */
function bundle(target) {
  // The licences of the JavaScript packages and Rust crates in the program, next to it.
  const noticesFile = path.join(root, "out", NOTICES);
  mkdirSync(path.dirname(noticesFile), { recursive: true });
  writeFileSync(
    noticesFile,
    notices("TizenShelf Installer includes the following third-party software.", [
      ...npmPackages(["packages/installer-desktop"]),
      ...cargoPackages(path.join(root, "src-tauri"), target)
    ])
  );
  // Tauri reads the source relative to src-tauri.
  const config = {
    version: widgetVersion(),
    bundle: { resources: { ["../out/" + NOTICES]: NOTICES } }
  };
  if (process.platform !== "darwin" && target?.endsWith("-apple-darwin")) {
    macOnLinux(target, config);
    return;
  }
  const kinds = KINDS[process.platform];
  tauri(
    ["build", "--bundles", kinds.join(","), "--config", JSON.stringify(config)].concat(
      target ? ["--target", target] : []
    )
  );
  const release = path.join(root, "src-tauri", "target", target ?? "", "release");
  const out = path.join(root, "out");
  mkdirSync(out, { recursive: true });
  for (const kind of kinds) {
    const dir = path.join(release, "bundle", kind);
    const [file] = readdirSync(dir).filter((name) => name.endsWith("." + kind));
    copyFileSync(
      path.join(dir, file),
      path.join(out, packageName(process.platform, archOf(target), kind))
    );
  }
  return path.join(release, BINARY);
}

/** The lowest macOS for each processor, as Rust and Tauri set it: Apple silicon starts at 11. */
const MAC_MINIMUM = { x64: "10.13", arm64: "11.0" };

/**
 * The .dmg on Linux, as Firefox's builds make theirs (Tauri makes a .dmg only on a Mac): the
 * program linked by cargo-zigbuild against Apple's SDK (SDKROOT), the .app with the files and the
 * Info.plist Tauri gives it, an ad hoc signature, and the volume written by libdmg-hfsplus.
 */
function macOnLinux(target, config) {
  const arch = archOf(target);
  run(
    "cargo",
    [
      "zigbuild",
      "--locked",
      "--release",
      "--features",
      "tauri/custom-protocol",
      "--target",
      target
    ],
    path.join(root, "src-tauri"),
    { TAURI_CONFIG: JSON.stringify(config), MACOSX_DEPLOYMENT_TARGET: MAC_MINIMUM[arch] }
  );
  const stage = path.join(root, "out", "dmg-" + arch);
  rmSync(stage, { recursive: true, force: true });
  const volume = path.join(stage, NAME);
  const app = path.join(volume, NAME + ".app");
  const contents = path.join(app, "Contents");
  mkdirSync(path.join(contents, "MacOS"), { recursive: true });
  mkdirSync(path.join(contents, "Resources"));
  const icon = path.join(root, "src-tauri", "icons", "icon.icns");
  copyFileSync(
    path.join(root, "src-tauri", "target", target, "release", BINARY),
    path.join(contents, "MacOS", BINARY)
  );
  copyFileSync(icon, path.join(contents, "Resources", "icon.icns"));
  copyFileSync(path.join(root, "out", NOTICES), path.join(contents, "Resources", NOTICES));
  // Tauri's keys, then the app's own from src-tauri/Info.plist.
  const own = readFileSync(path.join(root, "src-tauri", "Info.plist"), "utf8");
  const plist = (key, value) => `  <key>${key}</key>\n  ${value}\n`;
  const string = (key, value) => plist(key, `<string>${value}</string>`);
  writeFileSync(
    path.join(contents, "Info.plist"),
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n' +
      '<plist version="1.0">\n<dict>\n' +
      string("CFBundleDevelopmentRegion", "English") +
      string("CFBundleDisplayName", NAME) +
      string("CFBundleExecutable", BINARY) +
      string("CFBundleIdentifier", ID) +
      string("CFBundleInfoDictionaryVersion", "6.0") +
      string("CFBundleName", NAME) +
      string("CFBundlePackageType", "APPL") +
      string("CFBundleShortVersionString", config.version) +
      string("CFBundleVersion", config.version) +
      plist("CSResourcesFileMapped", "<true/>") +
      string("LSApplicationCategoryType", "public.app-category.utilities") +
      string("LSMinimumSystemVersion", MAC_MINIMUM.x64) +
      string("CFBundleIconFile", "icon.icns") +
      plist("LSRequiresCarbon", "<true/>") +
      plist("NSHighResolutionCapable", "<true/>") +
      own.slice(own.indexOf("<dict>") + "<dict>\n".length, own.indexOf("</dict>")) +
      "</dict>\n</plist>\n"
  );
  // Seals the program, Info.plist and Resources.
  run("rcodesign", ["sign", app]);
  // The volume as Tauri's: the app, a link to /Applications and the volume's icon.
  symlinkSync("/Applications", path.join(volume, "Applications"));
  copyFileSync(icon, path.join(volume, ".VolumeIcon.icns"));
  // An empty HFS+ volume 2 % and 2 MB larger than the files, the files added, the flag that
  // shows the volume's icon, then the compressed image (Firefox's mozpack/dmg.py).
  let bytes = 0;
  for (const name of readdirSync(volume, { recursive: true })) {
    bytes += lstatSync(path.join(volume, name)).size;
  }
  const hfs = path.join(stage, "volume.hfs");
  writeFileSync(hfs, "");
  truncateSync(hfs, Math.ceil((bytes * 1.02) / 2 ** 20 + 2) * 2 ** 20);
  run("mkfs.hfsplus", ["-v", NAME, hfs]);
  // The link to /Applications goes in as a link, not as the folder it points to on this system.
  run("hfsplus", [hfs, "--symlinks", "clone_link", "addall", volume]);
  run("hfsplus", [hfs, "attr", "/", "C"]);
  run("dmg", [
    "-c",
    "zlib",
    "build",
    hfs,
    path.join(root, "out", packageName("darwin", arch, "dmg"))
  ]);
  rmSync(stage, { recursive: true, force: true });
}

/** The Flatpak bundle of the built program, on the GNOME runtime (installed from Flathub). */
function flatpak(binary, arch) {
  const work = path.join(root, "out", "flatpak");
  rmSync(work, { recursive: true, force: true });
  const app = path.join(work, "app");
  run("flatpak", ["build-init", app, ID, "org.gnome.Platform", "org.gnome.Platform", GNOME]);
  const files = path.join(app, "files");
  mkdirSync(path.join(files, "bin"), { recursive: true });
  copyFileSync(binary, path.join(files, "bin", BINARY));
  const licences = path.join(files, "share", "licenses", ID);
  mkdirSync(licences, { recursive: true });
  copyFileSync(path.join(root, "out", NOTICES), path.join(licences, NOTICES));
  const icons = path.join(files, "share", "icons", "hicolor", "128x128", "apps");
  mkdirSync(icons, { recursive: true });
  copyFileSync(path.join(root, "src-tauri", "icons", "128x128.png"), path.join(icons, ID + ".png"));
  const desktop = path.join(files, "share", "applications");
  mkdirSync(desktop, { recursive: true });
  writeFileSync(
    path.join(desktop, ID + ".desktop"),
    "[Desktop Entry]\nType=Application\nName=TizenShelf Installer\n" +
      "Comment=Installs the TizenShelf store on a Samsung TV\nExec=" +
      BINARY +
      "\nIcon=" +
      ID +
      "\nCategories=Utility;\n"
  );
  // The name and summary software centres and `flatpak list` show.
  const metainfo = path.join(files, "share", "metainfo");
  mkdirSync(metainfo, { recursive: true });
  writeFileSync(
    path.join(metainfo, ID + ".metainfo.xml"),
    '<?xml version="1.0" encoding="UTF-8"?>\n<component type="desktop-application">\n' +
      `  <id>${ID}</id>\n  <name>TizenShelf Installer</name>\n` +
      "  <summary>Installs the TizenShelf store on a Samsung TV</summary>\n" +
      "  <description><p>Finds your Samsung TV on the network, installs the TizenShelf store on it" +
      " and signs it for the TV.</p></description>\n" +
      "  <metadata_license>CC0-1.0</metadata_license>\n  <project_license>GPL-3.0-only</project_license>\n" +
      `  <launchable type="desktop-id">${ID}.desktop</launchable>\n</component>\n`
  );
  // Composed as flatpak-builder does, so `flatpak list` and the software app read it.
  run("appstreamcli", [
    "compose",
    "--prefix=/",
    "--origin=" + ID,
    "--result-root=" + files,
    "--data-dir=" + path.join(files, "share", "app-info", "xmls"),
    files
  ]);
  run("flatpak", [
    "build-finish",
    app,
    "--command=" + BINARY,
    // Sockets to the TV and the sign-in callback on localhost.
    "--share=network",
    "--share=ipc",
    "--socket=wayland",
    "--socket=fallback-x11",
    "--device=dri",
    // GNOME's network settings, for "Network settings" on the find step.
    "--talk-name=org.gnome.Settings",
    // The interface font and look that other desktops (KDE) keep for GTK programs.
    "--filesystem=xdg-config/gtk-3.0:ro"
  ]);
  const repo = path.join(work, "repo");
  run("flatpak", ["build-export", repo, app]);
  run("flatpak", [
    "build-bundle",
    "--runtime-repo=https://dl.flathub.org/repo/flathub.flatpakrepo",
    repo,
    path.join(root, "out", packageName("linux", arch, "flatpak")),
    ID
  ]);
  rmSync(work, { recursive: true, force: true });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const widget = await buildWidget({ outDir: path.join(root, "out", "store") });
  await buildWeb(path.join(root, "www"), widget.file);
  // The icons come from the installer's mark, the same as the Windows file's.
  tauri([
    "icon",
    path.join(root, "..", "installer", "assets", "mark.svg"),
    "-o",
    path.join(root, "src-tauri", "icons")
  ]);
  if (process.argv.includes("--bundle")) {
    const at = process.argv.indexOf("--target");
    const target = at > 0 ? process.argv[at + 1] : undefined;
    const binary = bundle(target);
    if (process.argv.includes("--flatpak")) flatpak(binary, archOf(target));
  }
}
