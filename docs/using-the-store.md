# Using the store

How to find, install, update, undo and remove apps, and what each part of
Settings does. The names in **bold** are the names on the TV screen.

## The screens

The rail on the left of the screen has four places:

- **Home**: featured apps, **Verified picks** and **Reviewed apps**. A status
  strip shows what the store does now and what it does next.
- **Search**: search with your phone or with the remote, or browse by line.
- **My apps**: the apps that the store installed, with their versions, update
  settings and status.
- **Settings**: updates and quiet hours, unreviewed apps, the certificate,
  language, the health check, tools for developers, About, and Remove
  TizenShelf.

![Home on a TV: TizenTube featured with Install and Details, the row For the evening, and the icons of every app below.](../site/assets/screens/home-1600.jpg)

## Find an app

- On **Home**, choose an app from the featured row or the picks.
- In **Search**, choose **Browse by line**. The lines are Video, Audio,
  Photos, Tools, Games and Developers.
- In **Search**, type the name with the remote, or
  [search from your phone](#search-from-your-phone).

## Install an app

1. Open the app page. Read who made the app, where its source is, its badge
   and what it can access. [Catalog and trust](trust.md) explains these parts.
2. Choose **Install**. The install goes into the queue. Choose
   **See progress** to watch it.
3. When the install is done, the app has its own tile on the home screen. It
   opens without the store.

During the install, the store:

1. downloads the file of the version that the catalog pins,
2. compares the file with the SHA-256 hash in the catalog, and stops if it
   does not match,
3. writes the app's `config.xml` with only the access and sites that the
   catalog entry lists,
4. signs the app with your TV's certificate,
5. installs the app through the TV's own install service.

The store does one job at a time. Installs, updates, undos and removals all
go through the same queue.

## Update settings

Each app has an update setting. Change it in **My apps**, in the **Updates**
column.

| Setting       | What happens when the catalog has a new version                                                  |
| ------------- | ------------------------------------------------------------------------------------------------ |
| **Automatic** | The store installs the update in your quiet hours.                                               |
| **Ask me**    | The store does not install it. **My apps** shows **Update available**.                           |
| **Manual**    | The store does not install it and does not tell the app. **My apps** shows **Update available**. |

With **Automatic** or **Ask me**, an app also looks for its update when you
open it. If there is one, the app asks once for each version: **Update now** or
**Later**. **Update now** opens the store, which updates the app and opens it
again.

The store asks too, when you open it. A version that an app or the store asked
about is not asked about again. After **Later**, the update waits in **My apps**.

The catalog can mark a version as urgent, for example because it fixes a
security problem. The store then asks each time you open it, and says why. If
the update fails, the store asks again the next day. It never starts an update
without your answer.

A new app starts with the setting that you chose for new apps. The default is
**Ask me**. Change it in **Settings** > **Updates and quiet hours** >
**For new apps**.

To update an app now, choose **Update now** in **My apps**. The app must be
closed.

The store never updates development apps (see
[For developers](developers.md#tizenshelf-dev)).

## Quiet hours

Automatic updates run only inside your quiet hours, so nothing changes while
you watch. The default quiet hours are 23:30 to 07:00, in the TV's local time.
Change them in **Settings** > **Updates and quiet hours**, in steps of 30
minutes.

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

The store checks these rules again before each update. TizenShelf does not
turn the TV on to install updates.

### Get new versions two days early

Turn on **Get new versions two days early** to get some versions sooner. This
applies only to versions that the catalog merged without a reviewer (see
[Review](trust.md#how-an-app-gets-into-the-catalog)):

- With the switch on, your TV gets such a version 24 hours after it merged.
- With the switch off, your TV gets it 72 hours after it merged.

A version that a reviewer approved reaches every TV at once.

## Undo an update

If an update breaks an app, choose **Undo update** in **My apps**. The store
installs the previous version again and keeps the app's data. **My apps**
shows the last day on which you can undo.

You can undo an update only when all of these are true:

- The update was less than seven days ago.
- The app is closed.
- The catalog on the TV is fresh. If it is not, connect the TV to the
  internet, then try again.
- The catalog did not revoke the previous version.
- The kept file of the previous version did not change on the TV.

After an undo, the store does not offer the same update again. It offers the
next new version.

## Remove an app

1. In **My apps**, choose **Remove**.
2. Choose it again (**Press again to remove**).

The app must be closed. The TV removes the app and its data. If you already
removed the app from the TV's own menu, the store only removes it from
**My apps**.

## Remove TizenShelf

TizenShelf cannot delete itself while it runs. Do these steps in this
sequence:

1. In **Settings**, open **Remove TizenShelf**.
2. Choose **Remove with its apps** to remove the apps that the store installed,
   with their data. Or choose **Keep the apps**: they stay on the TV, but
   nothing updates them after that. Choose it again to confirm. The store
   removes its updater, `TizenShlfU`, which the TV's Apps list does not show.
3. When the pane says so, open **Apps** on the TV, hold **OK** on TizenShelf
   and delete it. The TV deletes the store, its certificate and its other
   data.

If the store was deleted first, the updater stays. The remote cannot delete it.
Delete it with `sdb` from the Tizen tools on a computer:

1. In Developer Mode on the TV, set the Host PC IP to the computer's address
   and restart the TV.
2. On the computer, run `sdb connect <TV address>`, then
   `sdb shell 0 vd_appuninstall TizenShlfU`.
3. Set the Host PC IP back to `127.0.0.1`.

The store also leaves two small folders in the TV's shared folder,
`tizenshelf` and `tizenshelf-updater`. They contain no personal data. You
cannot delete them with the remote.

To install TizenShelf again later, run the installer again.

## Search from your phone

![Search on the TV: a QR code for the phone and the pairing code.](../site/assets/screens/phone-1600.jpg)

1. Open **Search** on the TV.
2. Scan the QR code with your phone's camera. If your phone has no camera app
   that reads QR codes, type the address that the TV shows.
3. Enter the four-character code that the TV shows.
4. Type on your phone. The results show on the TV.

You can also install an app from the phone page. Undo, remove and settings are
not available on the phone page.

How the phone page is protected:

- The TV serves the page on your own network, on port 2792, at an address with
  a random part. The address changes each time the store starts.
- Each code pairs one phone. A code is valid for 10 minutes.
- After five wrong codes in one minute, the TV refuses that address for one
  minute.
- The page closes one minute after you close the store. Pairing ends then.
- Unreviewed apps do not show on the phone while **Unreviewed apps** is off.

## Settings

![Settings: updates and quiet hours.](../site/assets/screens/settings-1600.jpg)

### Updates and quiet hours

- **From** and **Until**: your [quiet hours](#quiet-hours).
- **For new apps**: the [update setting](#update-settings) that a new app gets.
- **Get new versions two days early**: see
  [above](#get-new-versions-two-days-early).

### Unreviewed apps

The catalog also lists apps that nobody reviewed. They have the **Community**
badge. Before you install one on the TV, the store shows a warning and asks
you to choose **Install anyway**. The phone page has no such warning, so it
shows them only while **Show unreviewed apps** is on. The store updates only the ones listed in the catalog,
as their update setting says. Install one only if
you trust the person who made it.

### Certificate

The store signs every app it installs with this certificate. Samsung made the
certificate for this TV. Without it, the TV refuses installs and updates.

The pane shows which TV the certificate is for, the last day it is valid and
whether it signs apps.

- **A copy is kept for other apps**: shown when TizenBrew Installer's
  certificate file is in the TV's shared folder. TizenBrew Installer, and
  apps that update themselves, sign with it. Any app on the TV can read that
  folder. **Remove the copy** deletes the file. Then TizenBrew Installer and
  those apps cannot install or update.

The certificate stays on the TV, in the store's private data. Other apps
cannot read it there. It never leaves the TV.

To renew the certificate, run the installer on your phone or computer again.
On a TV with Tizen 4.0 or newer (2018 models and later), the store keeps its
key and gets a new certificate for it, so your apps and their data stay. A TV
with Tizen 3.0 accepts an update only with the certificate that the app was
installed with, and a TizenShelf older than 0.9 cannot keep its key. In these
two cases the installer makes a new key and tells you that apps must be
installed again.

### Language

**Automatic (TV language)** follows the TV. The
store changes at once. Apps keep their own language.

### Health check

The health check shows each thing that can stop an install. Choose
**Check again** to run it again.

| Row                         | What it checks                                                                            |
| --------------------------- | ----------------------------------------------------------------------------------------- |
| **Developer Mode**          | Developer Mode is on, with the Host PC IP set to `127.0.0.1`.                             |
| **Install service**         | The TV's install service answers.                                                         |
| **Free space**              | The TV has 100 MB or more free.                                                           |
| **Certificate**             | There is a certificate, it is for this TV and it is valid for 14 days or more.            |
| **Catalog**                 | The store has a catalog, and the last refresh worked.                                     |
| **Shared certificate copy** | A warning while TizenBrew Installer's certificate file is on the TV. Any app can read it. |

Three more rows show only when there is a problem:

- An app was changed outside the store (an older copy was installed). The
  store puts its own version back.
- TizenShelf itself is older than a version that already ran on this TV.
  Something installed an older copy: update TizenShelf.
- The certificate handoff from the installer did not work.

Some rows have a button. **Refresh** loads the catalog again. **Remove the copy** deletes TizenBrew
Installer's certificate file once the store has its own certificate. Press it twice:
after that, TizenBrew Installer and apps that update themselves cannot install
or update any more.

### For developers

Tools to run your own module on this TV. See
[For developers](developers.md#tizenshelf-dev).

### About TizenShelf

The version, the licence (GPL-3.0 only) and the credits.
