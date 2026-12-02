// Makes the Android project: the page for the WebView, the Capacitor project, the plugin; optionally the APK.
// Written for TizenShelf (GPL-3.0).
//
//   node packages/installer-android/scripts/android.mjs [--apk [--release]]
//
// Run `npm run build` first. Needs JDK 17 or newer and an Android SDK (ANDROID_HOME) for --apk.
// --release builds the unsigned release APK for apksigner instead of the debug one.
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildWidget } from "../../store/scripts/build-widget.mjs";
import { androidVersion, buildWeb } from "./bundle.mjs";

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
// The generated project says 1.0 (code 1): the APK carries the release's version instead.
const version = androidVersion();
const gradleFile = path.join(root, "android", "app", "build.gradle");
writeFileSync(
  gradleFile,
  readFileSync(gradleFile, "utf8")
    .replace(/versionCode \d+/, "versionCode " + version.code)
    .replace(/versionName "[^"]*"/, 'versionName "' + version.name + '"')
);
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
// The theme (window, splash and bars in the page's ground) and the icon replace the generated ones.
cpSync(
  path.join(root, "android-src", "res"),
  path.join(root, "android", "app", "src", "main", "res"),
  {
    recursive: true
  }
);
const manifest = path.join(root, "android", "app", "src", "main", "AndroidManifest.xml");
let xml = readFileSync(manifest, "utf8");
xml = xml
  .replace(
    /\sandroid:(allowBackup|fullBackupContent|dataExtractionRules|networkSecurityConfig|usesCleartextTraffic|enableOnBackInvokedCallback)="[^"]*"/g,
    ""
  )
  .replace(
    "<application",
    '<application android:allowBackup="false" android:fullBackupContent="false" android:dataExtractionRules="@xml/data_extraction_rules" android:networkSecurityConfig="@xml/network_security_config" android:usesCleartextTraffic="false"'
  )
  // Predictive back reaches MainActivity's callback; the keyboard resizes the page instead of covering
  // the answer field; a change of text size keeps the running WebView like the other changes do.
  .replace("<application", '<application android:enableOnBackInvokedCallback="true"')
  .replace(/\sandroid:windowSoftInputMode="[^"]*"/g, "")
  .replace("<activity", '<activity android:windowSoftInputMode="adjustResize"')
  .replace('android:label="@string/title_activity_main"', 'android:label="@string/launcher_label"')
  .replace(
    /android:configChanges="(?![^"]*fontScale)([^"]*)"/,
    'android:configChanges="$1|fontScale"'
  );
writeFileSync(manifest, xml);

// The build trusts only what it can check: Gradle by its published checksum, every dependency
// by the hashes in android-src/gradle/verification-metadata.xml (regenerate them with
// `./gradlew --write-verification-metadata sha256 assembleDebug assembleRelease` after a
// Capacitor update), and no Google services plugin, which the app does not use.
const GRADLE = {
  url: "https\\://services.gradle.org/distributions/gradle-8.14.3-all.zip",
  sha256: "ed1a8d686605fd7c23bdf62c7fc7add1c5b23b2bbc3721e661934ef4a4911d7c"
};
const wrapper = path.join(root, "android", "gradle", "wrapper", "gradle-wrapper.properties");
let properties = readFileSync(wrapper, "utf8");
if (!properties.includes("distributionUrl=" + GRADLE.url + "\n")) {
  throw new Error("The Capacitor template moved to another Gradle: update GRADLE in android.mjs");
}
properties = properties.replace(/^distributionSha256Sum=.*\n/m, "");
writeFileSync(wrapper, properties + "distributionSha256Sum=" + GRADLE.sha256 + "\n");
copyFileSync(
  path.join(root, "android-src", "gradle", "verification-metadata.xml"),
  path.join(root, "android", "gradle", "verification-metadata.xml")
);
const buildFile = path.join(root, "android", "build.gradle");
writeFileSync(
  buildFile,
  readFileSync(buildFile, "utf8").replace(/^.*com\.google\.gms:google-services.*\n/m, "")
);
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
