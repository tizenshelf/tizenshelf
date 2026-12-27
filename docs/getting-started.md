# Getting started

You install TizenShelf once, from a computer or an Android phone. After that,
the TV installs and updates apps by itself.

## What you need

- A Samsung TV with Tizen 3.0 or newer (TVs from 2017 on).
  [Which TVs work](compatibility.md) tells how each version is tested.
- A Windows, Mac or Linux computer, or an Android phone. It must be on
  the same network as the TV.
- A Samsung account. The installer uses it to make a new certificate for the
  TV.

## Download

Take the installer for the phone or computer that you will use. It is free.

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

### When the system warns you

The installers are not signed with a paid code-signing certificate yet, so
your system may warn you the first time. Check the file as shown below
first, then:

- **Windows** shows "Windows protected your PC". Choose **More info**, then
  **Run anyway**.
- **Mac** says the file "cannot be opened" or that Apple "could not verify"
  it. Open **System Settings** > **Privacy & Security**, scroll down and
  choose **Open Anyway** next to the installer's name. Or run
  `xattr -d com.apple.quarantine "/Applications/TizenShelf Installer.app"` in
  Terminal.
- **Android** asks to allow installs from your browser or file app. Allow it
  for this install, then turn it off again.

To check the file, download `SHA256SUMS` from the same release and run this
in the folder of both files:

```sh
sha256sum --check --ignore-missing SHA256SUMS
```

On a Mac, use `shasum -a 256 --check --ignore-missing SHA256SUMS`. On
Windows, run `certutil -hashfile <file> SHA256` and compare the result with
the line in `SHA256SUMS`. [Check a release yourself](trust.md#check-a-release-yourself)
shows how to check the signature and the build provenance as well.

## The first install

A Samsung TV accepts its first app only from a computer or phone that it
trusts. You tell the TV which one in Developer Mode. The installer uses this
trust one time, to install the store.

The installer shows the same five steps on a computer and on an Android
phone.

![Three steps of the Android installer: turn on Developer Mode, installing TizenShelf, and pointing Developer Mode back at the TV.](../site/assets/screens/install-1600.jpg)

1. **Find your TV.** The installer looks for Samsung TVs on your network.
   Choose your TV from the list. If no TV answers, make sure that the TV is on
   and on the same network.
2. **Developer Mode.**
   1. On the TV, open **Apps**.
   2. On the remote, press `1` `2` `3` `4` `5`.
   3. Turn **Developer mode** on.
   4. Enter the address that the installer shows as the Host PC IP, and
      choose OK.

   The buttons **Open Developer mode** and **Type** in the installer do the
   key presses on the TV for you. The first time, the TV asks you to allow
   "TizenShelf Installer".

   The installer checks the TV every 1.5 seconds and continues when the TV
   trusts it. Many TVs trust it at once, and the installer continues without
   a restart. If yours does not, restart the TV: hold the power button on the
   remote until the TV turns off and on again, about 5 seconds.

3. **Samsung sign-in.** Sign in to your Samsung account. Samsung makes a new
   certificate for TizenShelf: the TV accepts only apps that are signed with
   a certificate made for that TV.
4. **Install TizenShelf.** The installer signs the store and installs it. This
   takes about one minute. Then it gives the certificate to the store over
   your network ([certificate handoff](handoff.md)).
5. **Developer Mode back to the TV.** On the TV, open Developer Mode again,
   leave it on, set the Host PC IP to `127.0.0.1` and restart the TV. The
   installer finishes when the store on the TV says that it can install apps.
   On many TVs that is at once, and the installer says that no restart is
   needed.
   The store installs and updates apps through the TV's own address, so now
   only the TV itself can install apps.

If the TV has TizenShelf already, the installer says so after step 1. Choose
**Open on the TV**: the store updates itself there and keeps its settings and
your apps. You do not need Developer Mode or a sign-in for this.
**It does not work** renews its certificate, or installs it again
([TizenShelf is already on the TV](troubleshooting.md#tizenshelf-is-already-on-the-tv)).

If you use TizenBrew: the installer always makes its own certificate and
never uses the one that TizenBrew Installer made. Apps that TizenBrew
installed keep working. To have the store update one of them, install it
again through TizenShelf.

## The first run

Open TizenShelf from the home screen. The first run asks one question: when
apps may update.

![First run of TizenShelf on a TV: the question when apps may update, with its three answers.](../site/assets/screens/first-run-1600.jpg)

1. **Updates.** Choose **Ask me**, **Automatic** or **Manual**. One press answers.
   You can change it in **Settings** (see
   [Update settings](using-the-store.md#update-settings)).
2. **Developer mode.** Only when the TV does not let the store install. The
   screen shows how to point Developer mode back at the TV, and goes on by
   itself when the TV allows installs.

Then Home opens.

## Next steps

- [Using the store](using-the-store.md): install your first app.
- [Troubleshooting](troubleshooting.md): if a step does not work.
