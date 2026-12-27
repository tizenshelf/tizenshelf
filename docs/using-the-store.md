# Using the store

The names in **bold** are the names on the TV screen.

## The screens

The bar at the top of the screen has these places:

- **Home**: one app in large, with **Install** and **Details**, then a row
  that starts with the reviewed apps, and **All apps** below it.
- **My apps**: the apps that the store installed, with their versions and
  their updates.
- **Testing**: apps that nobody approved yet, and your own from a computer.
  Only when you turn it on. See [Testing](#testing).
- **Search**: a keyboard for the remote, and the apps it finds in a row
  below it.
- **Settings**: updates, the certificate, the health check and the rest. See
  [Settings](#settings).

![Home on a TV: TizenTube in large with the buttons Install and Details, and below it the row Reviewed, then the newest.](../site/assets/screens/home-1600.jpg)

## Find an app

- On **Home**, choose an app from a row.
- In **Search**, type the first letters of a name, or a word such as
  `twitch` or `games`. The first match shows in large. Press **Down** to go to
  the apps, or press Play on the remote to open the first match. **TV
  keyboard** opens the TV's own keyboard.
- Or [search from your phone](#search-from-your-phone).

![Search on a TV: the letter T typed, TizenTube in large, and the apps that match in a row below the keyboard.](../site/assets/screens/phone-1600.jpg)

## Install an app

1. Open the app's page. It shows who made the app, how it was checked, what
   it can reach and what it does on your TV.
   [Catalog and trust](trust.md#what-the-app-page-shows) explains each part.
2. Choose **Install**. The page shows each step, from **Downloading** to
   **Installing**.
3. When the install is done, the app has its own tile on the TV's home
   screen. It opens without the store.

The store does one job at a time. An install that must wait says **Waiting
in line**. [What your TV checks](trust.md#what-your-tv-checks) lists the
checks of each install.

## Update settings

Each app has an update setting. To change it, open **My apps**, choose
**More** on the app's row, and choose one under **Update setting**.

| Setting       | What happens when the catalog has a new version                                              |
| ------------- | -------------------------------------------------------------------------------------------- |
| **Automatic** | The store installs the update in your quiet hours.                                           |
| **Ask me**    | The store does not install it. **My apps** shows **Update ready**.                           |
| **Manual**    | The store does not install it and does not tell the app. **My apps** shows **Update ready**. |

With **Automatic** or **Ask me**, an app also looks for its update when you
open it, and the store does when you open the store. Each asks once for a
version: **Update now** or **Later**. **Update now** updates the app and
opens it again. After **Later**, the update waits in **My apps**.

The catalog can mark a version as urgent, for example because it fixes a
security problem. The store then asks each time you open it, and says why. If
the update fails, the store asks again the next day. It never starts an
update without your answer.

A new app starts with the setting that you chose for new apps. The default is
**Ask me**. Change it in **Settings** > **Updates and quiet hours** >
**For new apps**.

To update an app now, choose **Update** on its row in **My apps**. If the app
still runs behind the store, the store closes it first.

When TizenShelf was removed and set up again with another certificate, the TV
takes updates of the apps from before only if the store removes the app first,
with its data. The store asks before it does this, and never does it in the
quiet hours or with **Update all**. An app that has an update shows **Update
ready. It needs your OK.** Without one, **Install again** on the page of the
app does the same.

If TizenShelf cannot know the version of an app from before, the app shows
**Installed** and no update. **Install again** installs the version of the
catalog over it. With **Automatic**, the store does that by itself in the
quiet hours, one app at a time, but never for an app that would lose its data.

The store never updates development apps (see
[For developers](developers.md#tizenshelf-dev)).

## Quiet hours

Automatic updates run only inside your quiet hours, so nothing changes while
you watch. The default quiet hours are 23:30 to 07:00, in the TV's local time.
Change them in **Settings** > **Updates and quiet hours**, in steps of
one hour.

Every five minutes, while the store's service runs, the store looks for apps
set to **Automatic** that have an update. The first look is five minutes after
the service starts, because the TV closes an app while it installs a new
version of it. The store installs an update only when all
of these are true:

- The TV's clock is inside the quiet hours.
- No app that the store installed is running.
- None of these apps is running: YouTube, Netflix, Prime Video and Disney+.
  The TV's own live TV viewer runs all the time, so the store cannot tell if
  a person watches live TV.

For the update of TizenShelf itself, TizenShelf must also be open on the TV: this
update opens a screen of its own, which would cover what you watch. If it is
not open, it asks you the next time you open it.

The store checks these rules again before each update. TizenShelf does not
turn the TV on to install updates.

After the TV restarted, for example after a power cut, automatic updates go on
once you open TizenShelf. On TVs from 2023 (Tizen 7.0 or newer), it is enough
to open an app that the store installed.

### Get new versions two days early

Turn on **Get new versions two days early** to get some versions sooner. This
applies only to versions that the catalog merged without a reviewer (see
[Review](trust.md#how-an-app-gets-into-the-catalog)):

- With the switch on, your TV gets such a version 24 hours after it merged.
- With the switch off, your TV gets it 72 hours after it merged.

A version that a reviewer approved reaches every TV at once.

## Testing

Testing shows the apps that wait for a review in the catalog. Nobody approved
them. Try only an app whose maker you trust. To see Testing, turn on
**Settings** > **For developers** > **Show Testing**.

Choose which apps to see:

- **New**: apps that came since your last visit.
- **All**: every app that waits.
- **Nothing to look at**: apps in which the check found nothing.
- **On this TV**: the apps that you try.
- **From a computer**: your own apps. See
  [For developers](developers.md#tizenshelf-dev).

For each app, the store shows what the check found. An amber line means that
it found something important, for example code from the internet. **All details**
shows all of it, what the app may do and where it connects.

1. Select an app, then **Try**. The app opens when it is installed, if you are
   still on its page.
2. Press **Back** to return to its page.
3. Choose **Open**, **Next** for the next app, or **Remove**.

To find an app by its name, choose the magnifier before **New**. Search in the
bar finds these apps too, after the store's own.

To approve or refuse an app, scan the code on its page with your phone. It
opens the pull request.

An app that you do not remove stays on the TV, under **On this TV**. The page of
the app says when:

- it has a new build: **Try the new build** installs it
- the catalog approved it: it becomes the store's app and keeps its data
- the catalog did not accept it: remove it, or keep it as it is

If the TV has no internet, the apps under **On this TV** still open.

## Undo an update

If an update breaks an app, open **My apps**, choose **More** on the app's
row, then **Undo update**. The store installs the previous version again and
keeps the app's data. The row shows the last day on which you can undo.

You can undo an update only when all of these are true:

- The update was less than seven days ago.
- The catalog on the TV is fresh. If it is not, connect the TV to the
  internet, then try again.
- The catalog did not revoke the previous version.
- The kept file of the previous version did not change on the TV.

After an undo, the store does not offer the same update again. It offers the
next new version. To install the undone version after all, choose **More** on the
app's row, then **Update**.

## Remove an app

1. In **My apps**, choose **More** on the app's row, then **Remove**.
2. The store asks. Choose **Remove** again, or **Keep**.

The TV removes the app and its data. If you already removed the app from the
TV's own menu, the store only removes it from **My apps**.

## Remove TizenShelf

1. In **Settings**, open **Remove TizenShelf**.
2. Turn on **Also remove its apps** to remove the apps that the store
   installed, with their data. With the switch off, they stay on the TV, but
   nothing updates them after that. Install TizenShelf again with the Android
   phone that set up the TV, and it updates them again, with their data. With
   a computer or another phone, it can only replace these apps, and their
   data goes then.
3. Choose **Remove**. The store's updater, `TizenShlfU`, comes to the front.
   It removes the store, then itself. The TV deletes the store's certificate
   and its other data with it. If the TV keeps the updater, a message says
   so: choose **Try again**, or delete it as below.

If you deleted the store from the TV's **Apps** screen instead, the updater
stays. The TV's Apps list does not show it, so the remote cannot delete it.
Delete it with `sdb` from the Tizen tools on a computer:

1. In Developer Mode on the TV, set the Host PC IP to the computer's address
   and restart the TV.
2. On the computer, run `sdb connect <TV address>`, then
   `sdb shell 0 vd_appuninstall TizenShlfU`.
3. Set the Host PC IP back to `127.0.0.1`.

To install TizenShelf again later, run the installer again.

## Search from your phone

1. On the TV, open the page of any app and choose **Open on your phone**.
2. Scan the first code with your phone's camera.
3. Enter the four-character code that the TV shows.
4. Choose an app, then choose **Install on the TV**. You can put the phone away: the TV
   goes on by itself.

The TV remembers your phone for 30 days after its last use. To end that on the
phone, touch the picture of the TV and choose **Disconnect this phone**.

Undo, remove and settings are not available on the phone page.

The page works only on your own network and only while the store is open. A
code pairs one phone and is valid for 10 minutes. The page on
[safety](security-model.md#phones-that-you-let-in) says what a phone can do.

## Settings

![Settings: updates and quiet hours.](../site/assets/screens/settings-1600.jpg)

### Updates and quiet hours

- **From** and **Until**: your [quiet hours](#quiet-hours).
- **For new apps**: the [update setting](#update-settings) that a new app gets.
- **Get new versions two days early**: see
  [above](#get-new-versions-two-days-early).

### Certificate

The store signs every app it installs with this certificate. Samsung made the
certificate for this TV. Without it, the TV refuses installs and updates.

The page shows the last day the certificate is valid and which TV it is for.
From 14 days before the end, the list says when it ends too, and Settings
opens on this page.

**A copy is kept for other apps** shows when TizenBrew Installer's
certificate file is in the TV's shared folder, which any app on the TV can
read. [Shared copy](troubleshooting.md#shared-copy) tells when to remove it.
**Remove the copy**, pressed twice, deletes that file.

The store's own certificate stays in the store's private data. Other apps
cannot read it there. The Android phone that set up the TV keeps a locked copy,
for the next setup ([Privacy](privacy.md#what-the-installers-keep)).

To renew the certificate, scan the code on the page with your phone, run the
installer again and choose **It does not work** on the page that says that the TV has
TizenShelf, then **Renew the certificate**.
[Certificate](troubleshooting.md#certificate) tells when your apps and their
data stay.

### Health check

The health check shows each thing that can stop an install. Choose
**Check again** to run it again.

| Row                         | What it checks                                                                    |
| --------------------------- | --------------------------------------------------------------------------------- |
| **Developer Mode**          | Developer Mode is on, with the Host PC IP set to `127.0.0.1`.                     |
| **Install service**         | The TV's install service answers.                                                 |
| **Free space**              | The TV has 100 MB or more free.                                                   |
| **Certificate**             | There is a certificate, it is for this TV and it is valid for 14 days or more.    |
| **Catalog**                 | The store has a catalog, and the last refresh worked.                             |
| **Shared certificate copy** | Whether TizenBrew Installer's certificate file is on the TV. It stops no install. |

Five more rows show only when there is a problem: **Withdrawn versions**,
**Older copies**, **Store version**, **Store update** and
**Certificate handover**.

A row that is not fine says what to do. **Help on your phone** shows a code
for each problem: the code opens the part of
[Troubleshooting](troubleshooting.md#the-store) for it. Some rows have a
button: **Refresh** loads the catalog again, and **Update** gets the newest
TizenShelf.

### Language

**Automatic (TV language)** follows the TV. The store changes at once. Apps
keep their own language.

### Unreviewed apps

The catalog also lists apps that nobody reviewed. They are marked
**Not reviewed**. Before you install one, the store shows a warning and asks you to
choose **Install anyway**. Install one only if you trust the person who made
it.

**Show unreviewed apps** is on at first. Turn it off to hide these apps, on
the TV and on the phone page. The store updates the ones that you installed
as their update setting says.

### For developers

**Show Testing** puts [Testing](#testing) in the bar at the top. It is off at
first. When you used Testing, this page also has:

- **Remove all**: removes every app that you try, with its data.
- **Forget**: takes the permission from every computer that may put apps on
  this TV.

### About TizenShelf

The version, the catalog's last update, the licence (GPL-3.0 only) and the
credits.
