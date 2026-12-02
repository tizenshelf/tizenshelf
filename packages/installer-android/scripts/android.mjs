// Makes the Android project: the page for the WebView, the Capacitor project, the plugin; optionally the APK.
// Written for TizenShelf (GPL-3.0).
//
//   node packages/installer-android/scripts/android.mjs [--apk [--release]]
//
// Run `npm run build` first. Needs JDK 17 or newer and an Android SDK (ANDROID_HOME) for --apk.
// --release builds the unsigned release APK for apksigner instead of the debug one.
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildWidget } from "../../store/scripts/build-widget.mjs";
import { buildWeb } from "./bundle.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");
const npx = process.platform === "win32" ? "npx.cmd" : "npx";

function run(command, args, cwd) {
  const result = spawnSync(command, args, {
    cwd,
    stdio: "inherit",
    shell: process.platform === "win32"
  });
  if (result.status !== 0) throw new Error(command + " " + args.join(" ") + " failed");
}

const out = path.join(root, "out");
const widget = await buildWidget({ outDir: path.join(out, "store") });
rmSync(path.join(root, "www"), { recursive: true, force: true });
await buildWeb(path.join(root, "www"), widget.file);

if (!existsSync(path.join(root, "android"))) run(npx, ["cap", "add", "android"], root);
const javaDir = path.join(
  root,
  "android",
  "app",
  "src",
  "main",
  "java",
  "io",
  "github",
  "tizenshelf",
  "tizenshelf",
  "installer"
);
mkdirSync(javaDir, { recursive: true });
for (const name of ["TcpSocketPlugin.java", "MainActivity.java"]) {
  copyFileSync(path.join(root, "android-src", name), path.join(javaDir, name));
}
// The generated manifest is hardened: no backups (the page keeps a certificate in local storage), no cleartext.
const resDir = path.join(root, "android", "app", "src", "main", "res", "xml");
mkdirSync(resDir, { recursive: true });
for (const name of ["network_security_config.xml", "data_extraction_rules.xml"]) {
  copyFileSync(path.join(root, "android-src", "res", "xml", name), path.join(resDir, name));
}
const manifest = path.join(root, "android", "app", "src", "main", "AndroidManifest.xml");
let xml = readFileSync(manifest, "utf8");
xml = xml
  .replace(
    /\sandroid:(allowBackup|fullBackupContent|dataExtractionRules|networkSecurityConfig|usesCleartextTraffic)="[^"]*"/g,
    ""
  )
  .replace(
    "<application",
    '<application android:allowBackup="false" android:fullBackupContent="false" android:dataExtractionRules="@xml/data_extraction_rules" android:networkSecurityConfig="@xml/network_security_config" android:usesCleartextTraffic="false"'
  );
writeFileSync(manifest, xml);
run(npx, ["cap", "sync", "android"], root);

if (process.argv.includes("--apk")) {
  const gradle = path.join(
    root,
    "android",
    process.platform === "win32" ? "gradlew.bat" : "gradlew"
  );
  const variant = process.argv.includes("--release") ? "release" : "debug";
  run(
    gradle,
    [variant === "release" ? "assembleRelease" : "assembleDebug"],
    path.join(root, "android")
  );
  const built = variant === "release" ? "app-release-unsigned.apk" : "app-debug.apk";
  const apk = path.join(root, "android", "app", "build", "outputs", "apk", variant, built);
  const name =
    "tizenshelf-installer-android-" +
    (variant === "release" ? "release-unsigned" : "debug") +
    ".apk";
  mkdirSync(out, { recursive: true });
  copyFileSync(apk, path.join(out, name));
  console.log("apk: " + path.join(out, name));
}
