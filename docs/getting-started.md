# Getting started

You install TizenShelf once, from a computer or an Android phone. After that,
the TV installs and updates apps by itself. The store asks a few questions
the first time you open it.

## Download

Take the installer for the phone or computer you will use. It is free.

<!-- downloads -->

- **Android phone**: [Download](https://github.com/tizenshelf/tizenshelf/releases/latest/download/tizenshelf-installer-android.apk)
- **Windows**: [Most PCs](https://github.com/tizenshelf/tizenshelf/releases/latest/download/tizenshelf-installer-windows-x64.exe) or
  [Arm](https://github.com/tizenshelf/tizenshelf/releases/latest/download/tizenshelf-installer-windows-arm64.exe)
- **Mac**: [Apple silicon](https://github.com/tizenshelf/tizenshelf/releases/latest/download/tizenshelf-installer-macos-arm64.tar.gz) or
  [Intel](https://github.com/tizenshelf/tizenshelf/releases/latest/download/tizenshelf-installer-macos-x64.tar.gz)
- **Linux**: [Most PCs](https://github.com/tizenshelf/tizenshelf/releases/latest/download/tizenshelf-installer-linux-x64.tar.gz) or
  [Arm](https://github.com/tizenshelf/tizenshelf/releases/latest/download/tizenshelf-installer-linux-arm64.tar.gz)

<!-- /downloads -->

On a Mac or Linux, unpack the file and run the program inside it.

### When the system warns you

The installers are not signed with a paid code-signing certificate yet, so
your system may warn you the first time. Check the file as shown below
first, then:

- **Windows** shows "Windows protected your PC". Choose **More info**, then
  **Run anyway**.
- **macOS** says the file "cannot be opened" or that Apple "could not verify"
  it. Open **System Settings** > **Privacy & Security**, scroll down and
  choose **Open Anyway** next to the installer's name. Or run
  `xattr -d com.apple.quarantine tizenshelf-installer-macos-*` in Terminal,
  in the folder of the file.
- **Android** asks to allow installs from your browser or file app. Allow it
  for this install, then turn it off again.

To check the file, download `SHA256SUMS` from the same release and run this
in the folder of both files:

```sh
sha256sum --check --ignore-missing SHA256SUMS
```

On macOS, use `shasum -a 256 --check --ignore-missing SHA256SUMS`. On
Windows, run `certutil -hashfile <file> SHA256` and compare the result with
the line in `SHA256SUMS`. [SECURITY.md](../SECURITY.md#verify-a-release) shows
how to check the signature and the build provenance as well.

## What you need

- A Samsung TV with Tizen 3.0 or newer. TizenShelf runs on a Tizen 9 TV. Tizen
  3.0 to 6.5 are not tested on real TVs yet.
- A computer with Windows, macOS or Linux, or an Android phone. It must be on
  the same network as the TV.
- A Samsung account. The installer uses it to make a new certificate for the
  TV.

## Why the first install needs a computer

A Samsung TV accepts its first app only from a computer that it trusts. You
tell the TV which computer to trust in Developer Mode. The installer uses this
trust one time: it installs the store. After that, the store installs apps
through the TV itself.

## The first install

On a computer, the installer opens a page in your browser. On an Android phone, it is an app.
Both show the same five steps.

![Three steps of the Android installer: turn on Developer Mode, installing TizenShelf, and pointing Developer Mode back at the TV.](../site/assets/screens/install-1600.jpg)

1. **Find your TV.** The installer looks for Samsung TVs on your network.
   Choose your TV from the list. If no TV answers, make sure that the TV is on
   and on the same network.
2. **Developer Mode.** On the TV, open **Apps**. On the remote, press `1` `2`
   `3` `4` `5`. Turn **Developer mode** on. Enter the address that the
   installer shows as the Host PC IP. Restart the TV: hold the power button
   on the remote until the TV turns off and on again, about 5 seconds. The
   installer checks the TV every 3 seconds
   and continues when the TV trusts it.
3. **Samsung sign-in.** The TV accepts only apps signed with a certificate made for
   that TV. Sign in to your Samsung account. Samsung makes a new certificate
   for TizenShelf. The installer always makes its own certificate and never
   uses the one that TizenBrew Installer made. Apps that TizenBrew installed
   keep working. To have the store update one of them, install it again
   through TizenShelf.
4. **Install TizenShelf.** The installer signs the store and installs it. This
   takes about one minute. The installer then gives the certificate to the
   store over your network. The
   [certificate handoff](handoff.md) page has the details.

5. **Developer Mode back to the TV.** The store installs and updates apps
   through the TV's own address. On the TV, open Developer Mode again, leave
   it on, set the Host PC IP to `127.0.0.1` and restart the TV. The installer
   checks the TV and finishes when it sees both. Now only the TV itself can
   install apps.

## The first run

Open TizenShelf from the home screen. The first run shows a small number of
screens. It skips the screens that do not apply to your TV.

![First run of TizenShelf on a TV: the welcome screen, with the icons of the apps in the store and Continue.](../site/assets/screens/first-run-1600.jpg)

1. **Welcome.** If TizenBrew is on the TV, the store tells you that it can
   bring your TizenBrew modules.
2. **Your modules.** Only when the store finds modules in TizenBrew. Read
   [TizenBrew modules](tizenbrew.md) first: packing them as apps from this
   screen is not connected yet.
3. **Updates.** Choose the update setting for new apps (see
   [Update settings](using-the-store.md#update-settings)) and your quiet hours.
4. **Done.** Go to Home and choose your first app.

## Next steps

- [Using the store](using-the-store.md): install your first app.
- [Troubleshooting](troubleshooting.md): if a step does not work.
