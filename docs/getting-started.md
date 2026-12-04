# Getting started

This page tells you what you need and how to do the first install. It also
shows what the store asks on its first run. You do the first install one
time only.

> Download the installer for your system from the
> [latest release](https://github.com/tizenshelf/tizenshelf/releases/latest). Take one file from the table below.

## Download

| Your device            | File                                      |
| ---------------------- | ----------------------------------------- |
| Android phone          | `tizenshelf-installer-android.apk`        |
| Windows (most PCs)     | `tizenshelf-installer-windows-x64.exe`    |
| Windows on Arm         | `tizenshelf-installer-windows-arm64.exe`  |
| Mac with Apple silicon | `tizenshelf-installer-macos-arm64.tar.gz` |
| Mac with Intel         | `tizenshelf-installer-macos-x64.tar.gz`   |
| Linux (x64)            | `tizenshelf-installer-linux-x64.tar.gz`   |
| Linux (Arm)            | `tizenshelf-installer-linux-arm64.tar.gz` |

On a Mac or Linux, unpack the `.tar.gz` file and run the file inside it.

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
- A Samsung account. The installer makes a new certificate for the TV with
  it, unless you choose TizenBrew Installer's certificate (see step 3).

## Why the first install needs a computer

A Samsung TV accepts its first app only from a computer that it trusts. You
tell the TV which computer to trust in Developer Mode. The installer uses this
trust one time: it installs the store. After that, the store installs apps
through the TV itself.

## The first install

The installer opens a page in your browser and shows five steps.

1. **Find your TV.** The installer looks for Samsung TVs on your network.
   Choose your TV from the list. If no TV answers, make sure that the TV is on
   and on the same network.
2. **Developer Mode.** On the TV, open **Apps**. On the remote, press `1` `2`
   `3` `4` `5`. Turn **Developer mode** on. Enter the address that the
   installer shows as the Host PC IP. Restart the TV: hold the power button
   on the remote until the TV turns off and on again, about 5 seconds. The
   installer checks the TV every 3 seconds
   and continues when the TV trusts it.
3. **Certificate.** The TV accepts only apps signed with a certificate made for
   that TV. Sign in to your Samsung account. Samsung makes a new certificate
   for TizenShelf. The installer always makes its own certificate and never
   uses the one that TizenBrew Installer made. Apps that TizenBrew installed
   (for example TizenBrew itself) must then be installed again through
   TizenShelf.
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

![First run of TizenShelf: the welcome screen, with TizenBrew found on the TV.](../site/assets/screens/first-run-1600.webp)

1. **Welcome.** If TizenBrew is on the TV, the store tells you that it can
   bring your TizenBrew modules.
2. **Your modules.** Only when the store finds modules in TizenBrew. Read
   [TizenBrew modules](tizenbrew.md) first: packing them as apps from this
   screen is not connected yet.
3. **Certificate.** Only when the store has no certificate and TizenBrew
   Installer left one on the TV. Choose **Use it** or **Not now**. The store
   also takes this certificate by itself shortly after it starts, so this
   screen is often skipped.
4. **Updates.** Choose the update setting for new apps (see
   [Update settings](using-the-store.md#update-settings)) and your quiet hours.
5. **Done.** Go to Home and choose your first app.

## Next steps

- [Using the store](using-the-store.md): install your first app.
- [Troubleshooting](troubleshooting.md): if a step does not work.
