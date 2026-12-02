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

The installer opens a page in your browser and shows four steps.

1. **Find your TV.** The installer looks for Samsung TVs on your network.
   Choose your TV from the list. If no TV answers, make sure that the TV is on
   and on the same network.
2. **Developer Mode.** On the TV, open **Apps**. On the remote, press `1` `2`
   `3` `4` `5`. Turn **Developer mode** on. Enter the address that the
   installer shows as the Host PC IP. Restart the TV: hold the power button
   until the Samsung logo appears. The installer checks the TV every 3 seconds
   and continues when the TV trusts it.
3. **Certificate.** The TV accepts only apps signed with a certificate made for
   that TV.
   - Sign in to your Samsung account. Samsung makes a new certificate. Apps
     that are signed with a different certificate (for example TizenBrew)
     must then be installed again.
   - If TizenBrew Installer made a certificate for this TV, the installer
     offers **Use TizenBrew's certificate anyway**. Your TizenBrew apps then
     keep working, but TizenBrew Installer keeps a copy of that certificate in
     a folder that every app on the TV can read. Any app could use it to
     replace the apps signed with it. A new certificate is the safer choice.
   - Some TVs do not let the installer read TizenBrew Installer's file (they
     answer "You cannot pull files from this path"). The installer then goes
     straight to the Samsung sign-in.
4. **Install TizenShelf.** The installer signs the store and installs it. This
   takes about one minute. If the installer made a new certificate, it gives
   the certificate to the store over your network. The
   [certificate handoff](handoff.md) page has the details.

When the installer is done, close the door that step 2 opened:

1. On the TV, open Developer Mode again.
2. Set the Host PC IP to `127.0.0.1`.
3. Restart the TV.

Now only the TV itself can install apps. Keep Developer Mode on: the store
installs apps through it.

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
