# TizenShelf installer for Android

The same installer as on a computer, as an Android app. The screens are
native: Jetpack Compose and Material 3, in `android-src/*.kt`. The engine is
the one of `packages/installer`, unchanged, running in a WebView that is
never shown.

- `src/app.ts` starts the engine in the WebView. It sends the engine's state
  as JSON to the screens on every change (`Engine.kt`), and runs the actions
  the screens send back. `test/contract.test.mjs` checks the names on both
  sides.
- `src/shims` and a small Kotlin plugin replace Node's `net`, `fs`, `os` and
  the HTTP calls. The plugin is `android-src/TcpSocketPlugin.kt`.
- The plugin gives the engine raw TCP to the TV's debug bridge (sdbd), a
  connection to the TV's remote control (TLS on port 8002 that trusts only
  Samsung's Smart View root, or plain on port 8001), a one-shot server for the
  certificate handoff, plain HTTP calls without CORS (the TV's REST answer, and
  whether it has TizenShelf, which it can open there), and the phone's network
  addresses.
- `src/kept-keys.ts` keeps the signing key of each TV for its next setup.
  `android-src/KeyLockPlugin.kt` seals it with a key of the Android Keystore,
  and shows the phone's lock prompt before it opens one. On a phone without a
  screen lock nothing is kept.
- The core's zlib comes from `browserify-zlib`.
- The core's crypto comes from `src/shims/crypto.ts`. It gives only the calls
  that the engine makes: hashes, PBKDF2, AES, 3DES decryption, RSA-SHA512
  signatures and their check, and ECDSA checks. It builds on `@noble/hashes`, `@noble/ciphers` and `des.js`.
- While the install writes to the TV, `InstallService.kt` runs as a
  foreground service with a progress notification.

The phone and the TV must be on the same Wi-Fi. In Developer Mode, set the
TV's Host PC IP to the phone's address. The app shows the address.

From Android 17, an app can reach devices on the Wi-Fi only with the
"Nearby devices" permission (`ACCESS_LOCAL_NETWORK`). The find step asks
for it when it opens (`android-src/LocalNetwork.kt`). Without it, every
connection to the TV times out.

The link `tizenshelf://tv/<address>` opens the app at the TV with that
address. TizenShelf shows it on the TV as a QR code. Any page or app can send
such a link, so the engine takes only a private IPv4 address from it
(`linkedTv` in `packages/installer/src/engine/lan.ts`). It opens a page and
waits for the person there: it sends no keys and installs nothing. While work
runs, a link does nothing.

Samsung's sign-in opens in a Custom Tab and sends it back to
`localhost:4794`. The plugin listens there, on 127.0.0.1 and ::1, only while
the sign-in step waits. It takes the form post with the answer and brings
the app back in front of the tab. If the port is taken, or the browser
cannot reach it, you paste the answer.

Like the desktop installer, the app looks at the latest GitHub release at
most once a day (`src/app.ts`). When it is newer, the app bar links to its
release page, which has the new APK. The app does not install it itself.

## Building

Needs Node 24, JDK 21 and an Android SDK with platform 37
(`ANDROID_HOME`).

```sh
npm ci
npm run build
npm run build:installer-android
```

The last step:

1. bundles the engine's page (`www/`);
2. creates the Capacitor project in `android/`, which the repository does not
   keep;
3. adds Kotlin and Compose to it, and copies the screens and the plugin;
4. runs `gradlew assembleDebug`.

The APK is `out/tizenshelf-installer-android-debug.apk`. It is a debug build,
signed with the debug key, for trying the app. It is not a release.
`node packages/installer-android/scripts/android.mjs` without `--apk` stops
after preparing the project, for opening it in Android Studio.

`node packages/installer-android/scripts/android.mjs --apk --release` builds
the release, without a signature. R8 shrinks it: `android-src/proguard-rules.pro`
says what stays, and `android-src/res/raw/keep.xml` keeps the sentences, which
the engine names only while the app runs. A missing rule breaks the release and
not the debug build. So sign a release with a debug key and go through a setup
with it after a change to the plugin, to the rules or to a library.

A debug build takes a state by hand, for looking at every screen without a
TV: `adb shell am start -n io.github.tizenshelf.tizenshelf.installer/.MainActivity --es fake <base64 of the state JSON>`.

`npm test` checks the bundle without a phone. The core runs in a context
without Node modules. It must give the same signatures, certificate reads and
sdb traffic as under Node.
