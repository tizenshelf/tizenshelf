# Getting started

This page tells you what you need and how to do the first install. It also
shows what the store asks on its first run. You do the first install one
time only.

> **Not released yet.** There is no installer to download. Until the first
> release, build the installer from source: see
> [Build from source](developers.md#build-from-source).

## What you need

- A Samsung TV with Tizen 3.0 or newer. TizenShelf runs on a Tizen 9 TV. Tizen
  3.0 to 6.5 are not tested on real TVs yet.
- A computer with Windows, macOS or Linux, or an Android phone. It must be on
  the same network as the TV.
- A Samsung account, if your TV has no certificate yet. If TizenBrew Installer
  made a certificate for this TV, the installer uses that one.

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
   - If TizenBrew Installer made a certificate for this TV, the installer uses
     it.
   - If not, sign in to your Samsung account. Samsung makes a new certificate.
     Apps that are signed with a different certificate (for example
     TizenBrew) must then be installed again.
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
