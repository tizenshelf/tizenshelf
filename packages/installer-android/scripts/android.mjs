// SPDX-License-Identifier: GPL-3.0-only
// Makes the Android project: the engine's page for the hidden WebView, the Capacitor project, the
// native screens (Kotlin, Compose) and the plugin (Kotlin); optionally the APK.
//
//   node packages/installer-android/scripts/android.mjs [--apk [--release]]
//
// Run `npm run build` first. Needs JDK 21 and an Android SDK (ANDROID_HOME) for --apk.
// --release builds the unsigned release APK for apksigner instead of the debug one.
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildWidget } from "../../store/scripts/build-widget.mjs";
import { androidStringsXml, INSTALLER_LANGUAGES } from "../../core/dist/installer-strings.js";
import { androidVersion, buildWeb } from "./bundle.mjs";
import { notices, npmPackages } from "../../../scripts/notices.mjs";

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
// The generated project says 1.0 (code 1): the APK carries the release's version instead. R8 shrinks
// the release (the template turns it on), its unused resources too.
const version = androidVersion();
const gradleFile = path.join(root, "android", "app", "build.gradle");
let appGradle = readFileSync(gradleFile, "utf8")
  .replace(/versionCode \d+/, "versionCode " + version.code)
  .replace(/versionName "[^"]*"/, 'versionName "' + version.name + '"')
  .replace(
    /minifyEnabled true\n(?!\s*shrinkResources)/,
    "minifyEnabled true\n            shrinkResources true\n"
  );
if (!appGradle.includes("shrinkResources true")) {
  throw new Error("The Capacitor template no longer shrinks the release: update android.mjs");
}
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
rmSync(javaDir, { recursive: true, force: true });
mkdirSync(javaDir, { recursive: true });
for (const name of readdirSync(path.join(root, "android-src"))) {
  if (name.endsWith(".kt")) {
    copyFileSync(path.join(root, "android-src", name), path.join(javaDir, name));
  }
}
// The JVM screenshot tests (android-src/screenshots.gradle) sit beside the app's sources. The
// template's example tests (Java) go: nothing of the app is tested by them.
const testDir = javaDir.replace(path.join("src", "main"), path.join("src", "test"));
rmSync(testDir, { recursive: true, force: true });
for (const example of [path.join("test", "java", "com"), "androidTest"]) {
  rmSync(path.join(root, "android", "app", "src", example), { recursive: true, force: true });
}
cpSync(path.join(root, "android-src", "test"), testDir, { recursive: true });
// The screens are Compose: the Compose compiler joins the generated Gradle project. Android's Gradle
// plugin compiles Kotlin itself, with the Kotlin plugin it finds on the classpath.
const KOTLIN = "2.5.0";
const ROBORAZZI = "1.82.0";
const rootGradle = path.join(root, "android", "build.gradle");
// Capacitor's template lags Android's Gradle plugin too: the build takes the current one.
const AGP = "9.5.3";
let rootText = readFileSync(rootGradle, "utf8").replace(
  /classpath 'com\.android\.tools\.build:gradle:[^']*'/,
  "classpath 'com.android.tools.build:gradle:" + AGP + "'"
);
if (!rootText.includes("kotlin-gradle-plugin")) {
  rootText = rootText.replace(
    /(classpath 'com\.android\.tools\.build:gradle:[^']*')/,
    "$1\n        classpath 'org.jetbrains.kotlin:kotlin-gradle-plugin:" +
      KOTLIN +
      "'\n        classpath 'org.jetbrains.kotlin:compose-compiler-gradle-plugin:" +
      KOTLIN +
      "'\n        classpath 'io.github.takahirom.roborazzi:roborazzi-gradle-plugin:" +
      ROBORAZZI +
      "'"
  );
  if (!rootText.includes("kotlin-gradle-plugin")) {
    throw new Error("The Capacitor template moved its classpath: update android.mjs");
  }
}
writeFileSync(rootGradle, rootText);
const COMPOSE_LIBS = [
  "platform('androidx.compose:compose-bom:2026.12.00')",
  "'androidx.compose.material3:material3'",
  "'androidx.compose.animation:animation'",
  "'androidx.activity:activity-compose:1.13.1'",
  "'androidx.browser:browser:1.10.0'"
];
if (!appGradle.includes("kotlin.plugin.compose")) {
  appGradle = appGradle
    .replace(
      "apply plugin: 'com.android.application'",
      "apply plugin: 'com.android.application'\napply plugin: 'org.jetbrains.kotlin.plugin.compose'"
    )
    .replace(/\nandroid \{\n/, "\nandroid {\n    buildFeatures {\n        compose true\n    }\n")
    .replace(
      /\ndependencies \{\n/,
      "\ndependencies {\n" + COMPOSE_LIBS.map((lib) => "    implementation " + lib + "\n").join("")
    );
}
// Compose 1.13 needs Android 37.1's APIs at compile time; Capacitor's template names 37.0. The
// target stays 37.
appGradle = appGradle.replace(
  /^ {4}compileSdk = rootProject\.ext\.compileSdkVersion$/m,
  "    compileSdk {\n        version = release(37) { minorApiLevel = 2 }\n    }"
);
for (const script of ["screenshots.gradle", "notices.gradle"]) {
  if (!appGradle.includes(script)) appGradle += "\napply from: '" + script + "'\n";
  copyFileSync(path.join(root, "android-src", script), path.join(root, "android", "app", script));
}
writeFileSync(gradleFile, appGradle);
copyFileSync(
  path.join(root, "android-src", "proguard-rules.pro"),
  path.join(root, "android", "app", "proguard-rules.pro")
);
// The JavaScript part of the APK's licence notices; notices.gradle adds the Maven modules.
writeFileSync(
  path.join(root, "android", "app", "third-party-notices-npm.txt"),
  notices(
    "The TizenShelf Android installer includes the following third-party software.",
    npmPackages(["packages/installer-android"])
  )
);
// The generated manifest is hardened: no backups (the page keeps a certificate in local storage), no cleartext.
// The theme (window and splash in the screens' surface, light or dark) and the icon replace the generated ones.
cpSync(
  path.join(root, "android-src", "res"),
  path.join(root, "android", "app", "src", "main", "res"),
  {
    recursive: true
  }
);
// The words are the ones the computer's installer shows too, from one table in the core.
// One folder per language of the store: values-it, values-pt-rBR, values-b+sr+Latn.
for (const code of ["en", ...INSTALLER_LANGUAGES.map((language) => language.code)]) {
  const qualifier =
    code === "en"
      ? ""
      : code.endsWith("-Latn")
        ? "-b+" + code.replace("-", "+")
        : "-" + code.replace(/-([A-Z]{2})$/, "-r$1");
  const dir = path.join(root, "android", "app", "src", "main", "res", "values" + qualifier);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "installer_strings.xml"), androidStringsXml(code));
}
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
  // Predictive back reaches the screens; the keyboard resizes them instead of covering the answer
  // field; a change of text size keeps the running engine like the other changes do.
  .replace("<application", '<application android:enableOnBackInvokedCallback="true"')
  .replace(/\sandroid:windowSoftInputMode="[^"]*"/g, "")
  .replace("<activity", '<activity android:windowSoftInputMode="adjustResize"')
  .replace('android:label="@string/title_activity_main"', 'android:label="@string/launcher_label"')
  .replace(
    /android:configChanges="(?![^"]*fontScale)([^"]*)"/,
    'android:configChanges="$1|fontScale"'
  )
  // The code that TizenShelf shows on the TV opens the app at that TV: tizenshelf://tv/<its address>.
  .replace(
    "</activity>",
    '<intent-filter><action android:name="android.intent.action.VIEW" /><category android:name="android.intent.category.DEFAULT" /><category android:name="android.intent.category.BROWSABLE" /><data android:scheme="tizenshelf" android:host="tv" /></intent-filter>\n        </activity>'
  )
  // The install runs in a foreground service with a progress notification, so Android does not
  // stop it when the person leaves the app; it holds Wi-Fi awake while it writes to the TV.
  .replace(
    "</application>",
    '<service android:name=".InstallService" android:exported="false" android:foregroundServiceType="dataSync" />\n    </application>'
  )
  .replace(
    '<uses-permission android:name="android.permission.INTERNET" />',
    [
      "INTERNET",
      "ACCESS_NETWORK_STATE",
      "ACCESS_LOCAL_NETWORK",
      "FOREGROUND_SERVICE",
      "FOREGROUND_SERVICE_DATA_SYNC",
      "POST_NOTIFICATIONS",
      "WAKE_LOCK"
    ]
      .map((name) => '<uses-permission android:name="android.permission.' + name + '" />')
      .join("\n    ")
  );
writeFileSync(manifest, xml);

// The build trusts only what it can check: Gradle by its published checksum, every dependency
// by the hashes in android-src/gradle/verification-metadata.xml (regenerate them with
// `./gradlew --write-verification-metadata sha256 assembleDebug assembleRelease robolectricSdk
// compileDebugUnitTestSources verifyRoborazziDebug` after a Capacitor, Kotlin or floor change),
// and no Google services plugin, which the app does not use.
const GRADLE = {
  url: "https\\://services.gradle.org/distributions/gradle-9.9.4-all.zip",
  sha256: "69da9326e9172e435e986b750a438985ebd0b5ba2b908150f4e04b3be18f15d1"
};
const wrapper = path.join(root, "android", "gradle", "wrapper", "gradle-wrapper.properties");
let properties = readFileSync(wrapper, "utf8");
// Capacitor's template lags Gradle's releases: the build takes the current one.
properties = properties
  .replace(/^distributionUrl=.*\n/m, "distributionUrl=" + GRADLE.url + "\n")
  .replace(/^distributionSha256Sum=.*\n/m, "");
writeFileSync(wrapper, properties + "distributionSha256Sum=" + GRADLE.sha256 + "\n");
copyFileSync(
  path.join(root, "android-src", "gradle", "verification-metadata.xml"),
  path.join(root, "android", "gradle", "verification-metadata.xml")
);
// Every dependency from Google's mirror of Maven Central first (android-src/gradle/mirror.gradle)
// and no build tool below its fixed version (android-src/gradle/fixed-versions.gradle), applied by
// the settings so no project of the build, generated or not, can leave them out.
const settingsFile = path.join(root, "android", "settings.gradle");
let settings = readFileSync(settingsFile, "utf8");
for (const script of ["fixed-versions.gradle", "mirror.gradle"]) {
  copyFileSync(
    path.join(root, "android-src", "gradle", script),
    path.join(root, "android", "gradle", script)
  );
  const apply = "apply from: 'gradle/" + script + "'\n";
  if (!settings.includes(apply)) settings = apply + settings;
}
writeFileSync(settingsFile, settings);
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
