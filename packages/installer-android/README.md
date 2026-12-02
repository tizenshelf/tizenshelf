# TizenShelf installer for Android

The same installer as on a computer, in an Android app. The page and the
engine of `packages/installer` run in a WebView.

- `src/shims` and a small Java plugin replace Node's `net`, `fs`, `os` and
  the HTTP calls. The plugin is `android-src/TcpSocketPlugin.java`.
- The plugin gives the page raw TCP to the TV's debug bridge (sdbd), a
  one-shot server for the certificate handoff, plain HTTP calls without CORS,
  and the phone's network addresses.
- The core's zlib comes from `browserify-zlib`.
- The core's crypto comes from `src/shims/crypto.ts`. It gives only the calls
  that the engine makes: hashes, PBKDF2, AES, 3DES decryption and RSA-SHA512
  signatures. It builds on `@noble/hashes`, `@noble/ciphers` and `des.js`.

The phone and the TV must be on the same Wi-Fi. In Developer Mode, set the
TV's Host PC IP to the phone's address. The app shows the address.

Samsung's sign-in sends the phone's browser back to `localhost:4794`. The
plugin listens there, on 127.0.0.1 and ::1, only while the sign-in step
waits. It takes the form post with the answer. If the port is taken, or the
browser cannot reach it, you paste the answer. There is no "new installer"
line on the phone.

## Building

Needs Node 22, JDK 17 or newer and an Android SDK with platform 34
(`ANDROID_HOME`).

```sh
npm ci
npm run build
npm run build:installer-android
```

The last step:

1. bundles the page (`www/`);
2. creates the Capacitor project in `android/`, which the repository does not
   keep;
3. copies the plugin into it;
4. runs `gradlew assembleDebug`.

The APK is `out/tizenshelf-installer-android-debug.apk`. It is a debug build,
signed with the debug key, for trying the app. It is not a release.
`node packages/installer-android/scripts/android.mjs` without `--apk` stops
after preparing the project, for opening it in Android Studio.

`npm test` checks the bundle without a phone. The core runs in a context
without Node modules. It must give the same signatures, certificate reads and
sdb traffic as under Node.
