# Troubleshooting and questions

This page lists common problems and what to do. Short answers to common
questions are at the end.

Start with the health check when the store does not install or update apps:
**Settings** > **Health check**. Each row that is not fine says what to do.

## The first install

**Windows or macOS will not open the installer.** The installers are not
signed with a paid code-signing certificate yet. On Windows, choose **More
info** > **Run anyway**. On macOS, choose **Open Anyway** in **System
Settings** > **Privacy & Security**. See
[When the system warns you](getting-started.md#when-the-system-warns-you).

**"No Samsung TV answered."** Turn the TV on. Connect the computer to the same
network as the TV, Wi-Fi or cable. Then choose **Search again**.

**"This computer has no address on the TV's network."** The computer is on a
different network. Connect it to the same router as the TV.

**"Developer Mode is off."** On the TV, open **Apps** and press `1` `2` `3`
`4` `5`. Turn **Developer mode** on. Enter the address that the installer
shows. Restart the TV.

**"The TV trusts only itself" or "The TV trusts another computer."** Developer
Mode points at another address. Enter the address that the
installer shows, then restart the TV.

**"Developer Mode looks right. Restart the TV."** The TV reads Developer Mode
only when it starts. Hold the power button until the Samsung logo appears.

**"That is not Samsung's answer."** Sign in to Samsung. Then paste the whole
address of the page that opens, or the whole text of that page.

**"This computer's address on the TV's network is not a home-network
address."** The TV takes a certificate only from a home-network address:
10.x.x.x, 172.16.x.x to 172.31.x.x or 192.168.x.x. Connect the computer to the same
router as the TV. Turn off any VPN.

**"Someone else may have taken the certificate."** Another device fetched the
certificate before the store did. The installer throws that certificate away.
Make a new certificate.

**The handoff waits and then stops.** Your computer's firewall may block the
TV. If the computer asks whether to allow incoming connections, allow them.

## The store

**"Another program is using TizenShelf's port."** Another app on the TV uses
the store's port. The store did not trust its answer, so it sent nothing.
Restart the TV, or remove the other app.

**"Another app is using TizenShelf's connection."** Another app on the TV
holds the port that the store needs. Often it is an old copy of TizenShelf. Restart the
TV, or remove the old app, then press OK to try again. The store also takes
the port by itself once the other app lets it go.

**"TizenShelf is not answering."** The store's service did not start within
30 seconds. Press OK to try again. If it still does not start, restart the TV.

**"No apps to show yet."** The store has no catalog yet. Check that the TV is
online, then try again.

**"Close the app first."** The store does not update, undo or remove an app
while it runs. Close the app, then try again.

**Automatic updates do not happen.** Check these points:

- The app's update setting is **Automatic**, not **Ask me** or **Manual**.
- The TV is on during your quiet hours, and the store's service runs.
- No app that the store installed runs during the quiet hours.
- No app on the busy list runs during the quiet hours: live TV, YouTube,
  Netflix, Prime Video, Disney+.
- The TV's clock is set.
- The version is offered to your TV yet. A version that merged without a
  person waits 24 or 72 hours. See
  [Get new versions a day early](using-the-store.md#get-new-versions-a-day-early).

**"It is too late to undo that."** An undo is possible for seven days after
an update. After that, the store deletes the kept version.

**"Connect the TV to the internet to refresh the catalog, then undo."** An
undo needs a fresh catalog. Only then does the store know which versions are
revoked.

**"The earlier version has been withdrawn."** The catalog revoked the previous
version. The store does not install a revoked version.

## The certificate

**"The certificate is for another TV."** Each certificate is made for one TV.
Run the installer again for this TV.

**"The certificate ends on …" or "The certificate has expired."** Run the
installer again to make a new certificate. **Renew** in the store is not
connected yet.

**"No certificate on this TV."** Run the installer again, or let the store use
the certificate that TizenBrew Installer made.

**TizenBrew Installer cannot install any more.** Check **Settings** >
**Certificate**. If the shared copy is gone, this is expected: TizenBrew
Installer, and apps that update themselves, sign with that copy.

**The health check warns about the shared certificate copy.** Any app on the
TV can read that copy and use it to replace your apps. Remove it with **Remove
the copy** unless you still install with TizenBrew Installer.

## The phone page

**The TV refuses the code.** The code changes after each pairing and after 10
minutes. Enter the code that the TV shows now.

**The TV refuses every code for one minute.** After five wrong codes in one
minute, the TV locks your phone's address. Wait, then enter the code that the
TV shows now.

**The page stopped working.** The phone page closes one minute after you
close the store. Open the store and scan the new code.

## Questions

**Does it cost anything?** No. TizenShelf and the tools that check and sign
its catalog are free software under the GPL-3.0.

**Which TVs does it support?** Samsung TVs with Tizen 3.0 or newer. It runs on
a Tizen 9 TV. Tizen 3.0 to 6.5 are not tested on real TVs yet.

**Do I need a Samsung account?** Only to make a certificate for your TV. If
TizenBrew Installer already made one, TizenShelf uses that.

**Do I need a computer for every install?** No. You need the computer or
phone one time, for the first install.

**Does Developer Mode stay pointed at my computer?** No. The last step points
it back at the TV itself (`127.0.0.1`). Then only the TV can install apps.

**Can I keep TizenBrew?** Yes. Both run on the same TV. TizenBrew stays
installed until you remove it. See [TizenBrew modules](tizenbrew.md).

**Will it slow my TV down?** Your apps start without the store. The store
waits with installs and updates while a video app runs.

**Does it track me?** No. The store has no telemetry and no account. The
website has no cookies and no tracking.

**Who is it not for?** People who want paid streaming apps: the catalog holds
open-source apps from GitHub and npm. People who will not turn on Developer
Mode for the one-time setup. Owners of TVs that are not Samsung.

**How do I get my app into the catalog?** Run `tizenshelf submit`. See
[For developers](developers.md#tizenshelf-submit).

**Something is not answered here.** Ask in the
[issues](https://github.com/tizenshelf/tizenshelf/issues).
