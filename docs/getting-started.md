# Getting started

Set TizenShelf up once, from a computer or an Android phone on the TV's network. After that, you
install apps with the remote.

You need a Samsung TV from 2017 on ([Which TVs work](compatibility.md)) and a free Samsung account.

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

Open the file and install it, then open **TizenShelf Installer**.

<details id="when-the-system-warns-you">
<summary>Your system warns about the file</summary>

The installers have no paid code-signing certificate. Check the file first (below), then:

- **Windows** shows "Windows protected your PC". Choose **More info**, then **Run anyway**.
- **Mac** says the file "cannot be opened" or that Apple "could not verify" it. Drag **TizenShelf
  Installer** to **Applications** first. Then open **System Settings** > **Privacy & Security** and
  choose **Open Anyway** next to its name. Or run
  `xattr -d com.apple.quarantine "/Applications/TizenShelf Installer.app"` in Terminal.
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

<details>
<summary>Install the Linux file with a command</summary>

- **Debian, Ubuntu**: `sudo apt install ./tizenshelf-installer-linux-*.deb`
- **Fedora**: `sudo dnf install ./tizenshelf-installer-linux-*.rpm`
- **Any other**: `flatpak install --user tizenshelf-installer-linux-*.flatpak`

</details>

## 2. Follow the installer

![A TV's Home screen.](../site/assets/product/tv-before.webp)

### Find your TV

Choose your TV from the list. No TV there? Turn it on, and check that it is on the same network.

![Developer mode on the TV: On, and the address of the computer or phone.](../site/assets/product/tv-check.webp)

### Developer mode

The installer opens it on the TV and types the address for you. The first time, the TV asks you to
allow "TizenShelf Installer". Check that the TV shows the same address, then choose OK.

Many TVs trust the installer at once, and it continues. If yours does not, hold the power button on
the remote for about 5 seconds, until the TV turns off and on again.

![The TV's Home screen with TizenShelf in the row of apps.](../site/assets/product/tv-installing.webp)

### Install

Sign in to Samsung. The installer signs the store for this TV and installs it, in about a minute.

### Developer mode back to the TV

The installer types the TV's own address, `127.0.0.1`. Choose OK. Restart the TV if the installer
asks for it. From then on, only the TV itself installs apps.

<details>
<summary>Developer mode by hand</summary>

1. On the TV, open **Apps**. On newer TVs, open **App settings** in it.
2. Press `1` `2` `3` `4` `5`. In **App settings**, press **123**, type the digits, then choose
   **Done**.
3. Turn **Developer mode** on.
4. Enter the address that the installer shows as the Host PC IP, and choose OK.
5. If the installer still waits, hold the power button on the remote for about 5 seconds, until the
   TV turns off and on again.

</details>

If the TV has TizenShelf already, the installer says so. Choose **Open on the TV**: the store
updates itself and keeps its settings and your apps. **It does not work** installs it again, or
renews its certificate ([TizenShelf is already on the TV](troubleshooting.md#tizenshelf-is-already-on-the-tv)).

Apps that TizenBrew installed keep working. The installer makes its own certificate and never uses
the one of TizenBrew Installer.

## 3. Open TizenShelf on the TV

Open it from the home screen. The first run asks one question: when apps may update
([Update settings](using-the-store.md#update-settings)).

A step does not work? See [Troubleshooting](troubleshooting.md).
