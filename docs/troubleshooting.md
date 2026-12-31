# Troubleshooting and questions

Find the message on your screen, in bold, and do what its entry says.

| Where you see the message            | Go to                                           |
| ------------------------------------ | ----------------------------------------------- |
| In the installer on a computer       | [The first install](#the-first-install)         |
| In the installer on an Android phone | [The Android installer](#the-android-installer) |
| In TizenShelf on the TV              | [The store](#the-store)                         |
| On the TV, about the certificate     | [The certificate](#the-certificate)             |
| On the phone page                    | [The phone page](#the-phone-page)               |
| Nowhere: you have a question         | [Questions](#questions)                         |

When the store does not install or update apps, start with the health check:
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

**"The TV trusts only itself" or "The TV trusts another address."** Developer
Mode points at another address. Enter the address that the
installer shows, then restart the TV.

**"Developer mode looks right."** The TV reads Developer mode only when it
starts. Restart the TV: hold the power button on the remote until the TV turns
off and on again, about 5 seconds.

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

## The Android installer

The **?** button and **Get help** in the Android installer open the part of
this section for the screen you are on.

### Find your TV

**"No TV found."** Check these points, then choose **Search again**:

- The TV is on, not in standby. Wake it with its remote.
- The phone is on the same Wi-Fi as the TV, not on a guest network.
- No VPN is on on the phone.

Some routers keep devices apart, so the phone cannot see the TV. Then choose
**Enter address** and type the TV's address. The TV shows it in **Settings** >
**General** > **Network** > **Network status** > **IP settings**.

**"Connect this phone to Wi-Fi."** The phone has no address on a home network.
Mobile data cannot reach the TV. Connect to the TV's Wi-Fi.

### TizenShelf is already on the TV

The TV told the installer that it has TizenShelf. **Open on the TV** opens it.
The store updates itself: on the TV, open **My apps** > **Updates**, choose
TizenShelf, then **Update**. A new version reaches the TVs in stages, so it can
take some days until the update shows.

**"The TV did not open it."** Wake the TV with its remote, then press again.

**It does not work.** Choose this when the store does not open, does not
update, or asks you to run the installer again. The page **Repair TizenShelf**
opens:

- **Renew the certificate** is the first choice, because it deletes nothing. You
  sign in to Samsung, your apps and settings stay, and the store updates itself.
  When the store does not answer and the phone has the certificate of this TV,
  the installer says that it was not renewed. Then choose **Install again**.
  Without that certificate, or on a TV with Tizen 3.0, **"Setting it up
  again deletes its data"** says what is lost, before you sign in. **Back**
  leaves the TV as it is.
- **Install again** always installs TizenShelf. The Android phone that set up
  this TV has its certificate: unlock the phone when it asks, and the settings
  and apps stay. With a computer or another phone, the TV takes the new copy only
  after the old one is removed. The installer says what this deletes and asks
  you first. There too, **Renew the certificate** is the first choice.
- **Finish the set-up** shows when the TV does not let the store install yet.
  Try this first: it deletes nothing.

### Turn on Developer Mode

The TV installs an app from a phone only when Developer Mode names that
phone's address as the Host PC IP. The TV reads this setting only when it
starts.

**The installer keeps waiting.** Most often the address on the TV has a typo,
or the TV was not restarted. Restart the TV: hold the power button on the
remote until the TV turns off and on again, about 5 seconds.

**"Check the TV's address."** The TV has another address as Host PC IP. Open
Developer Mode on the TV again, enter the address that the installer shows,
then restart the TV.

**"This phone has a new address."** The router gave the phone a new address,
for example after it left the Wi-Fi for a moment. Enter the new address on the
TV and restart the TV.

**No number keys on the remote.** Press **123** to show the number pad on the
screen.

### Sign in to Samsung

Samsung makes the certificate that the TV checks apps against. Your password
goes only to Samsung.

**"Samsung's answer did not arrive."** The browser did not hand Samsung's
answer back to the installer. If you finished signing in, copy the address of
the last page that the browser showed, choose **Paste answer** and paste it.
If not, choose **Sign in again**.

**"That is not Samsung's answer."** Paste the whole address of the page that
opens after you sign in, not only a part of it.

**Samsung refuses the sign-in.** Your progress is kept. Samsung's service may
be busy: try again in a few minutes.

### Installing TizenShelf

**"The TV stopped answering."** Make sure that the TV is on and that
the phone is still on the same Wi-Fi, then choose **Try again**.

**"The TV took too long to answer."** Keep the TV on and try again. If it
happens again, bring the phone closer to the Wi-Fi router.

**"The TV closed the connection."** Another program may be connected to the TV,
such as Tizen Studio or another installer. Close it, then try again.

**"The TV has no room for it."** Delete an app that you no longer use on the
TV, then try again.

**"TizenShelf is already on the TV."** A copy installed with another
certificate is on the TV. **Remove and install** first installs the new copy
over it. The installer removes the old copy only when the TV refuses the new
one because of its certificate. Removing it deletes the store's settings, its
list of the apps it installed and the copies kept to undo updates. The apps
stay on the TV. The new TizenShelf can update one only when it removes the app
first. It asks you before that. This deletes the app's data, such as its
sign-ins.

**"The TV kept the old TizenShelf."** On the TV, open **Apps**, hold **OK** on
TizenShelf and delete it. Then try again.

**"The TV refused the certificate."** The certificate may have run out or
belong to another TV. Make a new one: sign in to Samsung again.

**"The TV has a newer TizenShelf."** This installer has an older version than
the TV, so it installs nothing. Download the newest installer, then try again.

**"Someone else may have the certificate."** Another device on your network
may have fetched the certificate before the store did. The installer throws it
away. Make a new one: sign in to Samsung again.

### Point Developer mode back at the TV

The store installs and updates apps through the TV's own address,
`127.0.0.1`. Until Developer Mode has it again as the Host PC IP and the TV
has restarted, the store cannot install anything. After the restart the
installer opens TizenShelf on the TV and asks it. The step ends when
TizenShelf says that it can install apps.

1. On the TV, open **Apps**. On newer TVs, open **App settings** in it.
2. On the remote, press 1 2 3 4 5. In **App settings**, press **123**, type
   1 2 3 4 5, then choose **Done**.
3. Leave Developer mode on and enter `127.0.0.1` as the Host PC IP.
4. Restart the TV: hold the power button on the remote until the TV turns off
   and on again, about 5 seconds.

**"… Or another program, such as TizenBrew, holds the connection."** The TV
gives its install connection to one program at a time. Close the other program.
A restart of the TV also ends its connection.

**"The TV has … as Host PC IP."** Open Developer Mode on the TV again and
change the Host PC IP to `127.0.0.1`. Leave Developer mode on.

**"The TV still needs a restart."** The address is right, but the TV was only
in standby and still uses the old one. Hold the power button on the remote
until the TV turns off and on again, about 5 seconds.

**"Open TizenShelf on the TV."** The TV did not let the installer open it. Open
it from **Apps**: the installer goes on when it answers.

**"Developer mode is off."** Turn it back on with Host PC IP `127.0.0.1`.
The store installs apps through it.

**"Does TizenShelf on the TV still ask for Developer mode?"** TizenShelf gave
no answer for one minute: it is not open, or its version is too old to answer.
Open it on the TV. If it shows **Point Developer mode back at the TV**, choose
**Yes** and restart the TV. If not, choose **No**.

**The installer does not see the restart.** **I restarted the TV** shows after
half a minute, or after three minutes when the TV does not answer at all. When
nothing on the TV answers, the last screen says **Check one thing on the TV**:
open TizenShelf on the TV, then **Settings** > **Health check**. The
**Install service** row says what to do. **Back to the restart** goes back to
the step.

**You closed the installer before this step.** Open it again within
6 hours: it opens at this step. After that, it starts from the beginning.

## The store

A help code on the TV opens the part of this section for that problem. Scan
it with your phone's camera.

While the TV does not allow installs, the code opens a page with a button. On
an Android phone, the button opens the installer at your TV, for
[the step that ends it](#point-developer-mode-back-at-the-tv).

**"Another program is using TizenShelf's port."** Another app on the TV uses
the store's port. The store did not trust its answer, so it sent nothing.
Restart the TV, or remove the other app.

**"Another app is using TizenShelf's connection."** Another app on the TV
holds the port that the store needs. Often it is an old copy of TizenShelf. Restart the
TV, or remove the old app, then press OK to try again. The store also takes
the port by itself once the other app lets it go.

**"TizenShelf is not answering."** The store's service did not start within
30 seconds, or it stopped and did not answer for a minute. Press OK to try
again. If it still does not answer, restart the TV. The screen goes away when
the service answers.

**Automatic updates do not happen.** Check these points:

- The app's update setting is **Automatic**, not **Ask me** or **Manual**.
- The TV is on during your quiet hours, and the store's service runs.
- No app that the store installed runs during the quiet hours.
- None of these apps runs during the quiet hours: YouTube, Netflix, Prime
  Video, Disney+.
- The TV's clock is set.
- The version is offered to your TV yet. A version that merged without a
  person waits 24 or 72 hours. See
  [Get new versions two days early](using-the-store.md#get-new-versions-two-days-early).

**"It is too late to undo that."** An undo is possible for seven days after
an update. After that, the store deletes the kept version.

**"Connect the TV to the internet to refresh the catalog, then undo."** An
undo needs a fresh catalog. Only then does the store know which versions are
revoked.

**The updater is still on the TV after I removed the store.** The updater,
`TizenShlfU`, is not in the TV's app list, so the remote cannot delete it.
**Settings** > **Remove TizenShelf** removes the store and the updater
together. If you deleted the store in the TV's **Apps** screen, delete the
updater with `sdb`, see
[Remove TizenShelf](using-the-store.md#remove-tizenshelf).

### TV does not answer

**"The TV did not answer in time."** The TV did not finish the install in
time. It can be busy with a software update or with another app. Wait one
minute, then try again. If it fails again, restart the TV.

### Download

**"The download did not finish."** The TV lost its internet connection, or
the app's server stopped sending the file. Make sure that the TV is online,
then try again.

### App server

**"The app's server did not answer."** The server that keeps the app's file
sent an error. The problem is on that server, not on your TV. Try again
later. If it fails for more than one day, report it in the
[issues](https://github.com/tizenshelf/tizenshelf/issues).

### Not the checked file

**"The download is not the file the catalog checked."** The file that
arrived has a different size or content than the file that the catalog
checked. The store installed nothing. Often the app's server changed the
file after the check. Try again later. If it fails again, report it in the
[issues](https://github.com/tizenshelf/tizenshelf/issues).

### TV software

**"This TV's software does not accept the app."** The app needs a newer TV
than this one, or a permission that this TV does not give. The app does not
work on this TV.

**"It needs a newer TV than this one."** The app's maker built it for a newer
TV. The app does not work on this TV.

**"It has no version for this TV."** The app's maker built it for some Tizen
versions, and the version of this TV is not one of them.

### TV clock

**"The TV's clock is wrong."** Set the date and time in the TV's settings,
then try again.

### Free space

**"The TV could not take the file."** The TV has too little free space for
the app. The store needs room for three copies of the package while it
installs. Remove apps that you do not use, then try again. **Settings** >
**Health check** shows the free space.

### Catalog

**"No apps to show yet."** The store has no catalog yet. Check that the TV is
online, then try again.

**"The catalog is out of date."** The store installs and updates apps only
with a catalog that it checked in the last two days. Connect the TV to the
internet. The store gets a new catalog by itself, or choose **Refresh** in
**Settings** > **Health check**.

**"The app list is out of date."** The TV is online, but the catalog site
has not signed a new list in time. Nothing is necessary: the store tries
again by itself.

### Close the app

**"The app is open on the TV."** The store closes an app only while the store
itself is on the screen. You asked from a phone, for example, while the app
was open. Close the app, then try again.

**"The TV is still busy with this app."** The TV installs, updates or removes
it now, or that job waits. Try again when it is done.

### Not confirmed

**"The TV took the app but did not confirm it."** The TV took the package,
then stopped answering before it said that the install was done. Open
**Apps** on the TV. If the app is there, it is installed. If it is not there,
try again.

### Cut off

**"It was cut off before the end."** The TV went off, or TizenShelf stopped,
while an app was on its way to the TV. The apps that were there have not
changed. Try again.

On a TV with Tizen 3.0, an app can open black after its install was cut off.
Open the page of the app in the store, choose **Remove**, then **Install**.
This deletes the app's data.

### Updated too often

**"This app was updated too many times on this TV."** The TV counts each
install of an app, and the count has a limit. Remove the app, then install
it again. The count starts again.

### Signature

**"The catalog's signature does not match."** The store checks that the
catalog's own workflow signed each list. This list did not pass the check,
so the store installed nothing. Try again later. If it fails for more than
one day, report it in the [issues](https://github.com/tizenshelf/tizenshelf/issues).

### Withdrawn

**"The earlier version was withdrawn."** The catalog revoked the previous
version. The store does not install a revoked version. Update the app
instead.

**"The catalog withdrew a version this TV runs."** The health check names
the apps. Update each one in **My apps**. If no update is offered yet,
remove the app until one is.

### An app that you try

These messages are about the apps in **Testing**. Nobody approved them yet.

**"Its check is not finished."** The catalog's check has not read the newest
build. Wait some minutes, then choose **Check again**.

**"Its entry has a mistake" or "The check could not read it."** The TV cannot
correct this. The app's maker must change the pull request.

**"No clean virus scan."** A scanner warned about the file, or no scanner read
it. The store does not install it.

**"It does not wait any more."** The pull request was approved or closed. If
it was approved, the app comes to **Home**.

**"Testing is off."** Turn it on in **Settings** > **For developers**.

### Same name

**"Another app on this TV has its name."** The TV knows an app by its package
name, and another app has the same one. Remove that app first. If you try it in
**Testing**, remove it there: open **Testing** > **On this TV**.

**"The app on this TV is from another maker."** The app that has the name is
not the one that you try. Remove it first. Its data goes too.

### DevTools

**"The TV opened no DevTools."** The app runs already, or the TV did not
answer. Close the app, then try again.

### Previous version back

**"The new version did not start. The previous version is back."** The store
installed its update, but the new version did not start within two minutes. So
the store installed the version that ran before, with your apps and settings.
Nothing more is necessary. The store offers the update again later.

### Store update

**"The update did not finish."** Choose **Try again** once. If the message
comes back, the TV has to restart. Some TVs from 2021 (Tizen 6.0) stop
starting the services of apps, and only a restart ends that:

1. Restart the TV: hold the power button on the remote until the TV turns off
   and on again, about 5 seconds. A short press only puts the TV to sleep.
2. Open TizenShelf.
3. Choose **Update now**, or **Update** on Home.

Your apps and their data stay. On these TVs, an app can also stay on
**"Starting …"** for the same reason, and the same restart helps.

**"The update of TizenShelf to … did not install."** The store could not
install its own new version. Choose **Update** in the row of the health
check to try again.

**The store does not open after an update.** If the store does not open, and
it did not put the previous version back, run the installer again on your
phone or computer and choose **It does not work**, then **Install again**.

**The store opens, but its screen stays black.** Restart the TV: hold the power
button on the remote until the TV turns off and on again. If the screen stays
black, set TizenShelf up again with the installer. Use the Android phone that
set up this TV: your apps keep their data, if that phone has a screen lock. With
a computer or another phone, the installer says what is deleted before it removes
anything.

### Older copies

**"An older copy was installed outside the store."** Something on the TV
installed an older version of an app that the store manages. The store puts
the version back that it installed. Nothing more is necessary.

### Store version

**"TizenShelf … is older than …, which already ran on this TV."** Something
on the TV installed an older copy of the store. Choose **Update** in the row
of the health check to get the newest version again.

## The certificate

### No certificate

**"No certificate on this TV."** or **"No certificate yet."** The store needs a certificate to sign apps
for this TV. Run the installer again on your phone or computer.

### Certificate

**"The certificate is for another TV."** Each certificate is made for one TV.
Run the installer again for this TV and choose **It does not work**, then
**Install again**.

**"The certificate ends on …" or "The certificate has expired."** Run the
installer again and choose **It does not work**, then **Renew the certificate**. On a
TV with Tizen 4.0 or newer, your apps and their data stay. If the installer
says that setting it up again deletes the data, the TV has Tizen 3.0, or the
TizenShelf on the TV is older than 0.9 or did not answer. If it did not
answer, choose **Back**, open TizenShelf on the TV, then try again.

### Other certificate

**"Remove … and install it again?"** The app was installed with another
certificate: by another tool, or by an earlier TizenShelf that was removed
since. The TV takes an update only with the certificate of the first install.
**Remove and install** removes the app and installs it from the catalog. This
deletes the app's data on the TV, such as its sign-ins. **Not now** changes
nothing: the app stays and works.

**"… was removed, but not installed again."** The page says why. Choose
**Install** to try again.

**"The TV already has this app signed with another certificate."** Delete the
app on the TV: open **Apps**, hold OK on the app, and choose **Delete**. Then
install it in TizenShelf. The app's own data is deleted with it.

### TV refused certificate

**"The TV refused TizenShelf's certificate."** The TV does not trust the
certificate that the store signs with. Often the certificate is for another
TV, or the TV was reset. Run the installer again on your phone or computer
and choose **It does not work**, then **Install again**.

### Shared copy

**"A copy is kept for other apps."** TizenBrew Installer keeps its certificate and
password in the TV's shared folder. Any app on the TV can read them and use
them to replace the apps that TizenBrew Installer installed. Unless you still
install with TizenBrew Installer, remove the file: **Settings** >
**Certificate** > **Remove the copy**. The store's own certificate is a
different one and is not in that folder.

**TizenBrew Installer cannot install any more.** Check **Settings** >
**Certificate**. If TizenBrew Installer's certificate file is gone, this is
expected: TizenBrew Installer, and apps that update themselves, sign with
that file.

### Handover

**"The installer could not hand over the certificate."** The installer sent
a certificate to the store, and the store could not take it. Open TizenShelf
on the TV, then run the installer again.

### Kept certificate

The Android installer keeps the certificate of each TV that it set up, so the
next setup keeps your apps and their data. It asks for the phone's screen lock,
then says that it has a certificate for this TV.

**You cancelled the lock.** The installer waits. Choose **Try again** to unlock, or
**New certificate** to go on without the old one.

**The TV and the phone show a number.** The phone is about to give its
certificate to a TV that has none. Look at both. Choose **They are the same** only
when all six digits are the same.

**The numbers are not the same**, or the TV shows no number. Choose **They are not
the same**. The phone sends nothing and keeps the certificate. Another device on your network may
be answering in the TV's place. Look for devices that you do not know, then
try again.

**"Someone else may have the certificate."** The phone sent the certificate and
the TV did not confirm it. The phone deletes it, and you sign in to Samsung for a new one.

**You use another phone, or you took the screen lock away.** The installer makes a
new certificate. Apps from the setup before keep working, but their next update
deletes their data.

**You think that somebody has the certificate**, for example after a bad app.
Choose **New certificate** and finish the setup. The installer deletes the old one when the TV took the new one. Then remove every
app that the old TizenShelf installed, and install it again.

## The phone page

**The TV refuses the code.** The code changes after each pairing and after 10
minutes. Enter the code that the TV shows now.

**The TV refuses every code for one minute.** After five wrong codes in one
minute, the TV locks your phone's address. Wait, then enter the code that the
TV shows now.

**"This is not the address on your TV."** Type the address again, with the six
digits at its end. The space between the digits may stay. After five wrong
addresses in one minute, the TV locks your phone's address for a minute.

**"TizenShelf is closed."** The phone page closes one minute after you close
the store. Open the store on the TV. The page goes on by itself.

**"The TV does not answer."** The TV is off, or the phone is not in the same
Wi-Fi. The page keeps its apps, darker, and tries again by itself.

**"Scan the code again."** The TV forgot this phone: somebody disconnected it,
or you did not use it for 30 days.

## Questions

**Does it cost anything?** No. TizenShelf and the tools that check and sign
its catalog are free software under the GPL-3.0.

**Which TVs does it support?** Samsung TVs with Tizen 3.0 or newer (from 2017
on). It is tested on a Tizen 9 TV and in Samsung's TV emulator: see [which TVs work](compatibility.md).

**Do I need a Samsung account?** Yes, once: the installer uses it to make a
certificate for your TV. TizenShelf does not use a certificate that
TizenBrew Installer made.

**What if Samsung changes its sign-in or its certificate service?** The
installer needs both to make your TV's certificate. If Samsung changes or
closes them, a new setup and the renewal of a certificate do not work until
the installer is fixed. A TV that is set up keeps its store, which installs
and updates apps until its certificate ends. **Settings** > **Certificate**
shows the last day. The plan is in the
[threat model](security/threat-model.md#samsungs-certificate-service).

**Do I need a computer for every install?** No. You need the computer or
phone one time, for the first install.

**Does Developer Mode stay pointed at my computer?** No. The last step points
it back at the TV itself (`127.0.0.1`) and restarts the TV. The store installs
and updates apps through that address, so it cannot install anything until
then. After it, only the TV can install apps.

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
