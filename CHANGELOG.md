# Changelog

All notable changes to this project are written here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

Each version lists what is new, what is fixed and the known problems. Its heading links to its
release page, where the downloads are; the newest is
[the latest release](https://github.com/tizenshelf/tizenshelf/releases/latest). A version that
says "Not published" has no release page and no downloads: its heading links to its source.

Versions: [0.11.0](#0110---2026-12-31) · [0.10.1](#0101---2026-12-16) · [0.10.0](#0100---2026-12-16) · [0.9.0](#090---2026-12-15) · [0.8.0](#080---2026-12-09) · [0.7.0](#070---2026-12-08) · [0.6.0](#060---2026-12-05) · [0.5.2](#052---2026-12-04) · [0.5.1](#051---2026-12-04) · [0.5.0](#050---2026-12-04) · [0.4.0](#040---2026-12-02) · [0.3.0](#030---2026-12-02) · [0.2.0](#020---2026-12-02) · [0.1.0](#010---2026-12-02)

## [Unreleased]

### New

- Native apps: TizenShelf installs, opens, updates, undoes and removes apps that come as a `.tpk`
  file. The page of an app says when it contains machine code, which we can only check in
  part. A person looks at every version of such an app before it reaches your TV
- A native app can come in several files, each for some Tizen versions. TizenShelf installs the one
  for your TV, and says when there is none

### Fixed

- A TV that is nearly full says so before the download of a large app, not after it
- The question before a new install says only that the app has another certificate. It said that an
  earlier TizenShelf had installed it, also when another tool had

## [0.11.0] - 2026-12-31

### New

- ✨ A new look and a new icon, in the store, in both installers and on the page on your phone
- 🎁 The store moves as one piece. The icon stands still while you open an app, the light takes its
  colours, and buttons, tabs and lists glide to their new place
- ⭐ An install fills the app's icon as it downloads. You see the step and the percent, and **Cancel**
  is beside them
- 🔔 Search opens with its keyboard over the apps it finds and needs about a third fewer presses. Or
  type on your phone: scan the code in Search
- ❄️ The installer guides you through Developer Mode one step at a time, shows what you will see on
  the TV, and asks for a restart only when the TV needs one
- In Search, the first match shows in large while you type, and Play on the remote opens it. The apps
  you searched for last come first
- **Cancel** asks before it stops a download, and Home shows a running install too
- Install, Update and Remove show at once that your press counted
- My apps has a dot when an update waits, in place of a number
- Settings and My apps say when automatic updates wait for you: after a restart, a TV from before 2023
  needs TizenShelf opened once, and TizenShelf updates itself only while it is open
- Settings, Phones has the code that connects a phone
- In Settings, the mark of a choice glides to the new one, the hours roll, and Testing comes into the
  bar at the top and leaves it in one motion
- An app that an earlier TizenShelf installed can be updated: the store asks first, because the TV
  removes the app and its data, then installs the new version
- Settings answers first: each page starts with its answer in large words, and the list shows the
  answers of all pages. Settings opens on the page that needs you
- The Android installer keeps the certificate of your TV, locked with your phone's screen lock. When
  you set up the TV again with that phone, your apps keep their data
- The installer offers first what deletes nothing when TizenShelf is already on the TV
- An installer that is older than the TizenShelf on the TV does not install over it. It asks you to
  update the installer
- The certificate page has a code that opens the installer on your phone, to renew the certificate
- Home and the page of an app are one place: the large icon stands still while you open an app and
  go back, and the light of its colours fills the corner. A key pressed on the way takes over at once
- My apps shows a running update under the words of its row. An update that ends while you look
  keeps its row, with the date until which you can undo it
- The store starts in Home's own place: the icons land one after the other, then the first app comes
- First run is one question with one press. If the TV refuses installs, the next page shows the
  steps for older and newer TVs, and goes on by itself when they are done
- Testing lists every app that waits for a review, also without a sign-in and when GitHub does not
  answer. You can try one, and it becomes the store's app when it is approved
- Testing has its own place in the bar at the top, when you turn it on in **Settings** > **For
  developers**. It says in plain words what the check found, one press tries an app, and the next one
  is one press away. A page there shows your own app from a computer, with its log
- The page for your phone is new. It shows your TV and what happens on it. A phone stays connected for
  30 days after its last use, follows an install to its end, and can stop it
- The code for your phone is in Search, on the page of each app (**On your phone**), and one time
  after the first start. The TV shows which phones are there. What you type on a phone stands in the
  TV's Search, and an install from a phone shows on Home
- **Settings** > **Phones** > **Forget phones** ends the connection of every phone
- `tizenshelf dev` finds the TV by itself, asks one time, runs a `.wgt` file too, and prints what the
  app logs. When the TV cannot install the app, the command says why
- Testing has its own search
- In My apps, a row glides to its new group when its update or install ends
- Quiet hours change by one hour per press, in place of 30 minutes
- The copy of the certificate that TizenBrew Installer keeps is not counted as a problem in the
  health check. **Settings** > **Certificate** shows it and can remove it
- Remove TizenShelf asks on its page in Settings, in place of a second screen

### Fixed

- With the TV's clock set back, the apps on your TV stay on Home with their name and picture, and
  **Health check** says that the clock is wrong
- An app on your TV keeps its name and picture when the catalog lists it no more
- On a TV with Tizen 9, downloads and updates also work in a home where IPv6 does not
- Home shows another app in its large place, not the store that is open already
- The store stays still when the TV's own keyboard opens and closes
- Testing keeps its pace when you hold a key through a long list
- An app's page moves at once when you press Up or Down
- The start's film no longer stops after its first picture on some TVs
- The start of an app looks the same from its first moment until the app draws: its icon on its
  colours. Before, the words and the line came and went, and the icon arrived late on some TVs
- A site modification such as TizenTube opens in one window, with one start. Before, the app
  started, the store came over it, and the app started again
- A site modification whose site opens a sign-in page of another site starts again in a way that can
  show that page. Before, it said that it could not start. One whose site stops the start screen's
  scripts no longer stays dark
- After a new install of TizenShelf, the apps that are still on the TV are not told as "installed"
- Remove TizenShelf says "Removing" from its first moment. Before, it said "Updating" first
- An app that you removed outside the store leaves My apps as soon as you open the store
- When the part of the store that runs in the background stops, the store starts it again. Before,
  it said "Updating, back in a moment" until you closed it
- On TVs from 2017 to 2020, that part stopped often in the first second after its start, and an
  install that you chose then was lost
- The installer ends when the store on the TV says that it can install apps. Before, a TV that was only
  in standby counted as restarted, and a TV that did restart was sometimes not seen
- The store goes on by itself when the TV has restarted
- Long status lines in the installer show whole, in every language
- The installer on a computer follows the text size of your system
- `tizenshelf` keeps the secret of your TV under the TV's own id. Before, another device that got the
  TV's address could receive it
- When the TV loses power in the middle of an update and the app is gone after it, the store says so
  and **Install** brings the app back. Before, the app left My apps without a word
- **Remove and install** first tries to install over the app, which keeps its data. The app goes only
  when the TV refuses that, and never while the certificate of TizenShelf has run out
- **Install** after an install that lost its power never deletes the data of an app that was on the
  TV before
- On TVs from 2021 (Tizen 6.0), the store or an app no longer stops working until the TV restarts
  when you open it in the second after its background part ended, as after an update
- An app from Testing is in My apps again after a new install of TizenShelf. You can open it and
  remove it, and when it is approved by then, the update to its approved version is offered. When you
  try it again, it is the same app with its data
- **Remove TizenShelf** says so when the TV keeps its updater, and can try again
- On TVs from 2021 (Tizen 6.0), **Remove TizenShelf** also works in the minute after its update
- After a new install of TizenShelf, My apps shows the version of each app that this version or a
  later one installed, and offers an update only when there is one. An app of an older version is
  "Installed": with **Automatic** it gets the version of the catalog in the quiet hours
- The page of an app that an earlier TizenShelf installed says so and has **Install again**, also when
  no update waits. It asks first when the data of the app would go
- Back from the page of an app that you opened with **More** in My apps comes to the row of that app,
  not to the first one
- The page of an app that you opened from My apps, Search or Testing lights that tab, not Home
- The page of TizenShelf itself has no **Open** button any more, and its **Remove** comes last
- In the quiet hours TizenShelf updates itself last, and an app that you install or update meanwhile
  waits until that is done. Before, the update of the store could cut the next one off
- An update in the quiet hours that meets a short fault, such as a network that is not back yet, is
  tried again in the same night. Before, it waited until the next night
- After a restart of the TV, **Automatic** starts again when you open TizenShelf. On TVs from 2023
  (Tizen 7.0), opening one of its apps is now enough too
- When an app cannot be opened, updated or removed, the message says why, for example that the app
  is still open. It also stands whole on TVs that cut the edges of the picture
- The question before an install names the app
- Testing asks before it removes an app
- An app without an icon has a tile of its own on the TV's Home, with its letters and colours. Before,
  each one looked like TizenShelf. An app that you have gets it with its next update
- My apps says "dev" only for an app from your computer, not for one that you try in Testing
- One thing has one name in the whole store: an app that nobody has reviewed is "Not reviewed", and
  the choice for updates has the words of Settings
- An app that asks you to update it says that TizenShelf offers the update
- An app that an earlier TizenShelf installed no longer says that it "closes, updates and opens again":
  its update deletes its data, and the store asks for that itself
- **Remove TizenShelf** says what becomes of the apps that stay
- When **Remove and install** was cut off, the app stays in My apps, with **Install**
- The address for your phone also opens when you type it with the gap that the TV shows. For a wrong
  address, a page says what to type
- In a language written from right to left, a long app name under a tile loses its end, not its
  beginning
- In My apps, an app that starts or ends an update, an install or a removal stays in its list. Before,
  a copy of its row showed for a moment at the top left of the screen
- The name of the next step of an install comes when the last one has gone, not over it
- Home shows an app that you just installed as installed from its first moment
- The health check goes on by itself when the network or the space is back. Before, it said what to
  fix until you pressed **Check again**
- With Developer mode off, the steps say to turn it on. Before, they said to leave it on
- The dot on My apps also stands for an app that the TV lost while it was installed
- **Updates** in My apps counts and lists only what still waits, not the apps that are updated
- The number of a pull request, typed in Search, finds its app while Testing is on
- An app with a part in the background is said to be able to open by itself, which is what it can
  do. Before, the page said that it comes back when you close another app
- The certificate page promises that your apps stay only on TVs where they do: not on Tizen 3.0
- The question before an update that removes the app first opens without the tiles of Home behind it
- The line under a tile that says that there is an update, or that one failed, is no longer cut in
  any language
- Chinese, Japanese, Thai and Arabic names keep the tops of their letters in every place
- On TVs before Tizen 7, the store also opens while the TV's video service hangs
- An app that a power cut took while it was removed installs at the first press
- The Traditional Chinese store has no Simplified Chinese texts any more
- After "Undo update", My apps says so, and More has the update when you want it back
- The tab "Updates" no longer keeps the apps that were updated before you chose it
- Arabic texts that begin with a Latin name run from the right, and the list of languages is cut
  after a whole name
- An app that you open beside its waiting update does not ask about that update again
- On a TV from 2021 (Tizen 6.0) that starts no more services of apps, TizenShelf still updates itself.
  Before, the update stopped with "The update did not finish" until the TV restarted

### Known problems

- On a TV from 2021 (Tizen 6.0), the update from 0.10.1 or older can stop with "The update did not
  finish", also after **Try again**. Restart the TV: hold the power button on the remote until the TV
  turns off and on again, about 5 seconds. A short press only puts the TV to sleep. Then open
  TizenShelf and choose **Update now**. Your apps and their data stay

## [0.10.1] - 2026-12-16

### New

- A site modification such as TizenTube starts once, like any app. The TV shows
  its icon while the site loads, and then the site. It no longer restarts
  behind its start screen. On a TV with Tizen 9 the site shows 1 to 3 seconds
  after the start. Before, it took about 8 seconds.
- Cancel stops an install while it downloads.
- A failed install shows a code. Scan it with your phone to open the help for
  that problem. The health check has a code for each problem too.
- After the store updates itself, it shows what is new, one time.
- The download links in the README, Getting started and the website point to
  the installer packages. Linux has a package for Debian and Ubuntu, one for
  Fedora, and a Flatpak.
- When the TV's Voice Guide is on, it reads the store: the name of each item,
  the steps of an install and how it ended.
- The store follows the TV's high contrast setting: white words, solid panels
  and one white ring on the item that has the focus.
- An app that captures video and sound from a camera or microphone says so in plain words
  before you install it.
- An app that records video and sound says so in plain words before you install it.

### Fixed

- On a TV with Tizen 4.0 or later, when the installer renews the store's
  certificate, the store keeps its own key. The apps that the store installed
  keep their data and their updates.
- The ring of the search row and of the My apps row stays inside its plate.
- A site modification that starts without an internet connection says so.
- The search animation of the installer for a computer keeps moving while it
  looks for the TV.
- Every release has the `.dmg` packages for the Mac.

### Known problems

- The installer packages are not signed yet. A Mac asks before the first start:
  open System Settings, Privacy & Security, and click Open Anyway. Windows
  shows "Windows protected your PC": click More info, then Run anyway.
- On a TV with Tizen 6.0, the update from an earlier version to this one needs
  one restart of the TV: the store tells you so. Later updates do not.

## [0.10.0] - 2026-12-16

Not published. Its changes are part of 0.10.1.

## [0.9.0] - 2026-12-15

### New

- The Install button shows how much of the download is done.
- A download that the network drops goes on from where it stopped.
- Apps that nobody has reviewed are shown unless you turn them off in Settings.
  When they are off, Home and Search do not list them.
- The Home button of an app shows the progress of its install, and an app that
  is being removed says "Removing".
- The installer for a computer is a real app: install it from the package for
  your system (.msi, .dmg, .deb, .rpm or Flatpak) and it opens in its own
  window. Close the window to stop it. The
  single-file installers are in this release for the last time.
- The store, the Android installer and the installer for a computer carry the
  licences of the third-party software in them, in THIRD-PARTY-NOTICES.txt.
- The documents have a privacy page, with each host that the store and the
  installers contact and what they keep, and a page on versions and support.
- When a new version of the store does not start, the previous version comes
  back by itself, with your settings. The store says so and does not try that
  version again by itself; you can still ask for it.
- Settings has "Remove TizenShelf": it removes the store's updater and, if you
  want, the store's apps. Then you delete TizenShelf in the TV's Apps list.
- The Android installer tells you when a newer installer is out, as the
  installer for a computer does.
- The installers are in the store's 26 other languages. The translations are a
  first pass.
- A screenshot that TizenShelf took on a test TV, not the app's makers, says so.
  A screenshot that did not load says so too.
- The documents have a page on which TVs work: Tizen 3.0 to 10, each tested in
  Samsung's TV emulator, and Tizen 9 also on a TV.
- A site modification such as TizenTube shows one start screen, with its icon
  and name, from the Apps list until the site appears. The TV's Home screen no
  longer shows while the app restarts behind it.

### Fixed

- On TVs with Tizen 6.0, an update of the store finishes. Before, the TV kept the
  old store running and the store offered the same update again.
- On TVs with Tizen 4.0, the pictures of TizenShelf's own page show their real
  colours.
- A second update of the store now finishes. Before, the TV kept
  the updater loaded and it did not read the new update.
- The store does not start an update to the version that is already installed.
- On older TVs whose apps run on Node 4, the store loads the catalog again.
  Before, each catalog download failed with a certificate error.
- A full disk is reported before the download starts, with what to do.
- Opening the store downloads only the catalog entries that changed.
- The progress bar and the note that an app is ready move smoothly.
- The row on Home stays in place while an app's page is open.
- The failure report keeps the end of the TV's software version, which names the firmware.
- The failure report names a dated build as the app's page does, for example "Build of Dec 9".
- When an app's server does not answer, the store says so and asks you to try again later,
  instead of telling you to check the TV's internet connection.
- Back on an app's page after a failed install leaves the page. The failure stays, so you can
  still report it.
- After you remove an app from its page, the focus is on the main button, which then reads
  Install.
- The page of an app lists the accesses that TizenShelf gives it when it installs it.
- Every access an app can ask for is said in plain words on its page, in every language.
- An app that can ask you to pay, change your photos, videos and music, use USB drives or
  connect to Bluetooth devices gets a warning before you install it, as an app with an open
  debugger does.
- The health check never opens with the focus on "Remove copy".
- "Remove copy" in the health check asks again once the focus has left it.
- After a site modification started, TizenShelf could open with that
  modification's start screen. It now opens with its own.
- Back on a site modification's start screen stops the start. Before, Back did
  nothing.
- When a start fails, OK tries it again.
- When you open a second app while the first one still starts, only the second
  one opens.

### Known problems

- The installer packages are not signed yet. A Mac asks before the first start:
  open System Settings, Privacy & Security, and click Open Anyway. Windows
  shows "Windows protected your PC": click More info, then Run anyway.
- On a TV with Tizen 6.0, the update from an earlier version to this one needs
  one restart of the TV: the store tells you so. Later updates do not.
- A site modification still restarts behind its start screen. On a TV with
  Tizen 9 it took about 8 seconds to reach the site, and the TV showed its own
  loading dots twice.
- Home on a site modification's start screen can still let the site open over
  the TV's Home screen.

## [0.8.0] - 2026-12-09

Not published. Its changes are part of 0.9.0.

### New

- An app looks for its update when you open it and asks once for each version.
  "Update now" opens the store, which updates the app and opens it again.
- An update of the store itself shows one animated screen from start to end.
- The store asks about new updates when you open it, once for each version. It
  asks about an urgent update each time, and says why.
- A version that a person approved reaches every TV at once. It took three days.
- Home shows an app without its own art as a large icon on the icon's colour.
- Moving along the shelf on Home is smoother.

### Fixed

- The notice of an update reaches every app. It missed those that keep their
  own app name, such as Nuvio.
- When an update of the store failed, or the power went out during it, trying
  again could leave you on a screen that did not react to the remote.
- "Try again" after a failure tries what failed. After an app could not be
  removed, it installed the app.
- In Search, the number keys of the remote type numbers.
- Settings showed the wrong page after you went back to it.
- The Home tab did nothing on an app's page.
- Health and Settings showed names of texts in place of some texts.
- A phone could not pair with the TV while another device sent wrong requests.

### Known problems

- The update to this version still shows the old update screen. The new one
  comes with the version after it.
- An install cannot be cancelled once it has started.
- TizenShelf is tested on a Tizen 9 TV. Tizen 3.0 to 6.5 are not yet tested
  on real TVs.

## [0.7.0] - 2026-12-08

### New

- Home leads with one app and its art, keeps the reviewed apps on one shelf,
  and lists all apps as a grid of six cards a row.
- Moving through the store is smoother, and an app's page opens faster.
- An app's page has two screens. The first has the name, who makes it, the
  main action and the facts to check before installing. The second says what
  the app needs, what is new, what it can access and where to get help.
- An app that TizenShelf listed itself says "Listed by TizenShelf" where a
  maker's name would be.
- Search ranks results by how well the name matches, shows how many apps each
  category holds, and lets a phone type for the TV.
- My apps shows one main action per app. Open, the app's page, the update
  setting and Remove are in a sheet behind More.
- The store can install an app that nobody has reviewed. It warns you first.
- The first run asks one question per screen. The health check says what
  happened and what to do about it. Settings shows the catalog's version.
- The installers for phone and computer use the same words at the same step,
  every step fits the screen, and a wait shows a button only when pressing it
  helps.
- The catalog says more about each app: the day of its release, what is new,
  what it needs besides the TV, its languages and where to get support. The
  website's Apps page shows the same.
- The website reads the signed catalog the TV reads, so its counts and
  versions are the catalog's. On a phone the download for your system is one
  button.
- The `tizenshelf` command says what failed and what to do next, and each
  command has its own short help.

### Fixed

- Home showed no pictures of the apps. The store's page was not allowed to
  draw them.
- An app could show "not found in the catalog" while a new version of it was
  on its way to all TVs.
- The store did not notice a new catalog until up to six hours after it was
  published. It now looks again when it opens on an old copy, and says in the
  top bar when the catalog could not be updated.
- An error flashed after the store updated itself, while its service
  restarted.
- Settings showed "?" as the store's version.
- An app installed before the store knew its package was not recognised as
  installed.
- After the store was removed and installed again, My apps did not show the
  apps that were still on the TV.
- The arrow keys skipped buttons in Settings and rows on an app's page.
- It was hard to see which screenshot had the focus.
- The words in a button moved up a little when it took the focus.
- In Search, the address for typing from a phone overlapped the results, and
  a long query was cut off without an ellipsis.
- At large text, long facts on an app's page ran out of their boxes.

### Known problems

- An install cannot be cancelled once it has started.
- TizenShelf is tested on a Tizen 9 TV. Tizen 3.0 to 6.5 are not yet tested
  on real TVs.

## [0.6.0] - 2026-12-05

Not published. Its changes are part of 0.7.0.

## [0.5.2] - 2026-12-04

Moving around the store's home screen takes the TV about half the drawing work it did, and the
website and release pages are easier to read.

### Store

- Moving the focus on the home screen uses fewer than half the layers it did,
  and a change of backdrop no longer redraws the whole screen.
- A focused card's name brightens together with the lift of its art.

### Catalog

- A scan run whose browser does not start now ends and says why. It used to
  hang until the job was cancelled.
- A service that does not stop when asked is stopped after five seconds.

### Website and documents

- The website and the README show the store as it looks now.
- A release's notes open with one download link per system.
- The documents say "two days early" for early versions, as the store does.

## [0.5.1] - 2026-12-04

Not published. Its changes are part of 0.5.2.

## [0.5.0] - 2026-12-04

### Store

- The store has a new look: a calm dark surface, large type, and app art that
  stays whole. An app shows its screenshot, or its icon on a field in the
  icon's own colours. Each screen shows one progress indicator.
- Moving the focus, opening an app and scrolling redraw about half of what
  they did.
- A failure that happened while the store was closed is shown on the app's
  page until you dismiss it.
- A withdrawn version is named in My apps and on the app's page, with the
  reason and what to do, also when the catalog no longer lists the app.
- Setting the TV's clock back no longer keeps an undo window or a kept
  package alive: the store keeps its own time.
- A download ends when the server goes silent, sends more than the signed
  size, or only trickles.
- The phone page is translated into the store's 26 languages.

### Installers

- The Android installer is a native app. It uses the phone's own colours
  where it has them and shows one progress indicator per screen.
- Sending TizenShelf to the TV no longer breaks off with "The connection to
  the TV broke" on TVs that hold the installer to its own packet size.
- The installer finds an older TizenShelf on the TV and replaces it.
- You can cancel while the installer looks for the TV, signs in or sends.
- A last step points Developer mode back at the TV (Host PC IP 127.0.0.1),
  which the store needs to install apps, and waits for the TV to restart.
- Going back to the Developer mode step stays there until you choose to
  check again.
- The desktop installer has the same look and the same steps. The Windows
  program has its name and icon.

### Catalog

- An app's icon must be at least 512 px.

## [0.4.0] - 2026-12-02

Not published. Its changes are part of 0.5.0.

### Installers

- The Samsung sign-in works again: Samsung refused the installer's return
  address with "redirect_uri not registered" (error 400).
- The installer always makes a new certificate from your Samsung account.
  It no longer offers TizenBrew Installer's certificate, whose copy any app
  on the TV can read. Apps that TizenBrew installed keep working; install
  them through TizenShelf to have the store update them.

### Store

- The store no longer takes TizenBrew Installer's shared certificate copy.
  It still warns about that copy and offers to remove it.

## [0.3.0] - 2026-12-02

Not published. Its changes are part of 0.5.0.

### Installers

- The Developer Mode step no longer loops on TVs that refuse to let the
  installer read TizenBrew Installer's certificate: it goes on to the
  Samsung sign-in for a new certificate.
- A new certificate is the default; TizenBrew Installer's certificate is
  only used when you choose it.
- The installer stages the store under a random name and empties it after
  the install, and on Android refuses the sign-in when another app holds
  its callback port.

### Safety

- The store installs and updates only from a catalog verified within two
  days, and refuses expiry dates and versions too far ahead.
- Catalog apps get public-level privileges only. Repacked apps no longer
  start at boot or hook other apps unless their catalog entry declares it.
- The catalog scan flags apps that talk to the TV's debug bridge or to
  local ports, and sends any partner privilege to a person.
- Community apps are installed with the "ask" update policy and follow
  revocations.
- Phone installs of development apps work only while "For developers" is
  open on the TV.
- The store warns about TizenBrew Installer's shared certificate copy and
  offers to remove it, and reports a store older than one that already ran.
- A signed recovery document can start a new trust epoch for the catalog.

## [0.2.0] - 2026-12-02

Not published. Its changes are part of 0.5.0.

### Installers

- The Android installer feels like an Android app: it opens in under a
  second behind a matching splash, with no jump or flash, and the system
  bars match the page.
- Presses answer with an Android-style ripple; steps change with a short
  fade. Searching, signing in and installing say what they wait for.
- The system back gesture goes to the previous step and leaves the app on
  the first one; nothing closes half way through a step.
- A TizenShelf launcher icon, themed icons included, and the release
  version in Android's app settings.
- The page follows the phone's font size up to 200 %, keeps its step when
  the phone turns, and uses two panes in landscape and on tablets.
- The Android app says "this phone" where the desktop says "this
  computer". "Check now" on the Developer Mode step works on Android.
- The desktop installer gets a wider layout: a side rail that ends in a
  drawing of the TV being set up, hover states and one keyboard focus ring.
- The Apple silicon installer no longer waits for GitHub's busy Apple
  silicon machines: it is built on an Intel Mac from the official arm64
  Node, checked against nodejs.org's checksums.

### Catalog and trust

- The store has its own catalog entry, so installed stores can update
  themselves from now on.
- The pages say plainly which apps a person reviewed (TizenTube and Nuvio
  today) and that the others are scanned, marked Community and hidden by
  default.
- The getting-started guide explains the Windows and macOS warnings for
  installers that are not code-signed.

## [0.1.0] - 2026-12-02

Not published. Its changes are part of 0.5.0.

### Name

- The project is now named TizenShelf: a name of its own,
  easier to find. Packages, commands, app ids and links changed with it.

### Store on the TV

- Home, app page, search, My apps, Settings and first run, built for the
  remote on a 12-column grid at 1920x1080.
- Every install is signed with the TV's own certificate and becomes an app
  with its own tile; the store is not needed to open it.
- One queue for install, update and remove; updates run in quiet hours and
  never touch a running app.
- Undo the last update of an app, one version back, within seven days.
- A signed catalog kept in sync from two mirrors and verified the way TUF
  clients do; downloads checked against their pinned SHA-256 hash first.
- The certificate stays in the store's private data; a certificate made by
  TizenBrew Installer can be adopted.
- A health check for everything that can stop an install.
- Search from the phone (QR code) or the remote; a phone page to browse and
  install.
- The 28 languages of TizenBrew's interface, right to left included; the
  TV's language by default.
- A welcome for TizenBrew users that brings their modules along.
- The store updates itself through a small helper app.
- Calm loading states: content-shaped placeholders that fade into the real
  content, with no flicker on fast loads and no empty screen while data
  is on its way.
- A clear screen, with a retry, when another app holds the store's
  connection or the store's service does not answer.
- Every language reviewed against English, warnings and trust words first.

### Packed apps

- TizenBrew app modules, site modifications and services packed into TV
  apps with stable ids and always-rising versions.
- Module services run behind a guard. Site modifications get their script
  through a debug relaunch of that app only.
- An "update available" notice when an app starts.
- Site modifications start once, straight into the site, with no restart
  in between: TizenTube opens in about 3 to 4 seconds.

### Installers

- A desktop installer for Windows, macOS and Linux, one file per system:
  finds the TV, guides Developer Mode, adopts the TV's certificate or signs
  in to Samsung, installs the store and hands the certificate over.
- The same installer as an Android app.

### Safety

- Every app version in the catalog is scanned before it is listed: ClamAV,
  a VirusTotal lookup by hash, YARA rules, OSV for known vulnerable
  dependencies, and a run in the TV emulator. A weekly rescan checks every
  listed version again with fresh signatures.
- A daily watch on every listed app reports changed owners, tags, files and
  npm maintainers.
- Release files are scanned with ClamAV, listed in a `SHA256SUMS` signed with
  Sigstore, and carry build provenance.

### Developers

- `tizenshelf check`, `tizenshelf pack` and `tizenshelf submit`: the catalog's
  checks on your computer, a module packed as a TV app, and a catalog pull
  request with the check report.
- A TV emulator in Chromium, with a Tizen 9 TV's speed and stand-ins for
  its web APIs.

### Catalog tools

- Catalog metadata signed with Sigstore keyless signing: `publish` writes
  it, and `resign` signs the timestamp again twice a day.
- A static scan, a rebuild from source, an emulator run at four clock
  settings, and the rule that decides what may merge without a reviewer.
- Community discovery, report triage, and a watch on upstreams that stop
  matching their entry.

[0.11.0]: https://github.com/tizenshelf/tizenshelf/releases/tag/v0.11.0
[0.10.1]: https://github.com/tizenshelf/tizenshelf/releases/tag/v0.10.1
[0.10.0]: https://github.com/tizenshelf/tizenshelf/tree/v0.10.0
[0.9.0]: https://github.com/tizenshelf/tizenshelf/releases/tag/v0.9.0
[0.8.0]: https://github.com/tizenshelf/tizenshelf/tree/v0.8.0
[0.7.0]: https://github.com/tizenshelf/tizenshelf/releases/tag/v0.7.0
[0.6.0]: https://github.com/tizenshelf/tizenshelf/tree/v0.6.0
[0.5.2]: https://github.com/tizenshelf/tizenshelf/releases/tag/v0.5.2
[0.5.1]: https://github.com/tizenshelf/tizenshelf/tree/v0.5.1
[0.5.0]: https://github.com/tizenshelf/tizenshelf/releases/tag/v0.5.0
[0.4.0]: https://github.com/tizenshelf/tizenshelf/tree/v0.4.0
[0.3.0]: https://github.com/tizenshelf/tizenshelf/tree/v0.3.0
[0.2.0]: https://github.com/tizenshelf/tizenshelf/tree/v0.2.0
[0.1.0]: https://github.com/tizenshelf/tizenshelf/tree/v0.1.0
