# Getting started

TizenShelf is set up once, from a computer or an Android phone on the TV's network. After that, the
TV installs and updates apps by itself.

**You need** a Samsung TV from 2017 on (Tizen 3.0 or newer, see
[Which TVs work](compatibility.md)) and a free Samsung account.

## 1. Download the installer

<!-- downloads -->

- **Android phone**: [Download](https://github.com/tizenshelf/tizenshelf/releases/latest/download/tizenshelf-installer-android.apk)
- **Windows**: [Most PCs](https://github.com/tizenshelf/tizenshelf/releases/latest/download/tizenshelf-installer-windows-x64.msi) or
  [Arm](https://github.com/tizenshelf/tizenshelf/releases/latest/download/tizenshelf-installer-windows-arm64.msi)
- **Mac**: [Apple silicon](https://github.com/tizenshelf/tizenshelf/releases/latest/download/tizenshelf-installer-macos-arm64.dmg) or
  [Intel](https://github.com/tizenshelf/tizenshelf/releases/latest/download/tizenshelf-installer-macos-x64.dmg)
- **Linux**: [Debian, Ubuntu](https://github.com/tizenshelf/tizenshelf/releases/latest/download/tizenshelf-installer-linux-x64.deb),
  [Fedora](https://github.com/tizenshelf/tizenshelf/releases/latest/download/tizenshelf-installer-linux-x64.rpm) or
  [Flatpak](https://github.com/tizenshelf/tizenshelf/releases/latest/download/tizenshelf-installer-linux-x64.flatpak)
- **Linux on Arm**: [Debian, Ubuntu](https://github.com/tizenshelf/tizenshelf/releases/latest/download/tizenshelf-installer-linux-arm64.deb),
  [Fedora](https://github.com/tizenshelf/tizenshelf/releases/latest/download/tizenshelf-installer-linux-arm64.rpm) or
  [Flatpak](https://github.com/tizenshelf/tizenshelf/releases/latest/download/tizenshelf-installer-linux-arm64.flatpak)

<!-- /downloads -->

Install the package, then open **TizenShelf Installer**:

- **Windows**: open the `.msi` file.
- **Mac**: open the `.dmg` file and drag **TizenShelf Installer** to **Applications**.
- **Linux**: open the `.deb` or `.rpm` file in your software app, or run
  `sudo apt install ./tizenshelf-installer-linux-*.deb` or
  `sudo dnf install ./tizenshelf-installer-linux-*.rpm`. For the Flatpak, run
  `flatpak install --user tizenshelf-installer-linux-*.flatpak`.

<details id="when-the-system-warns-you">
<summary>Your system warns about the file</summary>

The installers have no paid code-signing certificate yet. Check the file first (below), then:

- **Windows** shows "Windows protected your PC". Choose **More info**, then **Run anyway**.
- **Mac** says the file "cannot be opened" or that Apple "could not verify" it. Open
  **System Settings** > **Privacy & Security** and choose **Open Anyway** next to the installer's
  name. Or run `xattr -d com.apple.quarantine "/Applications/TizenShelf Installer.app"` in
  Terminal.
- **Android** asks to allow installs from your browser or file app. Allow it for this install, then
  turn it off again.

To check the file, download `SHA256SUMS` from the same release and run this in the folder of both
files:

```sh
sha256sum --check --ignore-missing SHA256SUMS
```

On a Mac, use `shasum -a 256 --check --ignore-missing SHA256SUMS`. On Windows, run
`certutil -hashfile <file> SHA256` and compare the result with the line in `SHA256SUMS`.
[Check a release yourself](trust.md#check-a-release-yourself) also checks the signature and the
build provenance.

</details>

## 2. Follow the installer

The installer shows the same five steps on a computer and on an Android phone. A Samsung TV accepts
its first app only from a computer or phone that it trusts in Developer Mode; the installer uses
this trust once, to install the store.

![The Android installer: turn on Developer Mode, installing TizenShelf, and pointing Developer Mode back at the TV.](../site/assets/screens/install-1600.jpg)

1. **Find your TV.** Choose your TV from the list. If no TV answers, check that the TV is on and on
   the same network.
2. **Developer Mode.** On the TV, open **Apps** and press `1` `2` `3` `4` `5` on the remote. Turn
   **Developer mode** on, enter the address that the installer shows as the Host PC IP, and choose
   OK. The buttons **Open Developer mode** and **Type** do these key presses for you; the first
   time, the TV asks you to allow "TizenShelf Installer".

   The installer checks the TV every 1.5 seconds and goes on when the TV trusts it. If the TV does
   not trust it within 10 seconds, the installer asks you to restart the TV: hold the power button
   on the remote for about 5 seconds, until the TV turns off and on again.

3. **Samsung sign-in.** Samsung makes a certificate for this TV. The TV accepts only apps signed
   with a certificate made for it.
4. **Install TizenShelf.** The installer signs the store and installs it, in about one minute. Then
   it gives the certificate to the store over your network ([certificate handoff](handoff.md)).
5. **Developer Mode back to the TV.** On the TV, open Developer Mode again, leave it on, set the
   Host PC IP to `127.0.0.1` and restart the TV. The installer finishes when it sees both. From now
   on only the TV itself can install apps.

If the TV has TizenShelf already, the installer says so after step 1. Choose **Open on the TV**:
the store updates itself and keeps its settings and your apps, with no Developer Mode and no
sign-in. **It does not work** goes on with the steps above.

The installer always makes its own certificate, never the one of TizenBrew Installer. Apps that
TizenBrew installed keep working; to have the store update one, install it again through
TizenShelf.

## 3. Open TizenShelf on the TV

Open it from the home screen. The first run asks one question: when apps may update. Choose your
quiet hours and the setting for new apps ([Update settings](using-the-store.md#update-settings)),
then **Continue**. Only when the TV does not let the store install does a second screen show how to
point Developer mode back at the TV. Then Home opens.

![First run of TizenShelf on a TV: the question when apps may update, with the quiet hours, the setting for new apps and Continue.](../site/assets/screens/first-run-1600.jpg)

Next: [Using the store](using-the-store.md) to install your first app, or
[Troubleshooting](troubleshooting.md) when a step does not work.
