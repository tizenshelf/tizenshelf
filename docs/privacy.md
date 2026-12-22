# Privacy

TizenShelf has no account, no server of its own and no telemetry. Each host
below sees your IP address, as with any download.

## The store on the TV

The store contacts these hosts:

| Host                                                                      | When                                                                                            | What it gets                                  |
| ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | --------------------------------------------- |
| `tizenshelf.github.io`, or `cdn.jsdelivr.net` when GitHub does not answer | Every 6 hours while the store runs, and when you open the store on a copy older than 15 minutes | A request for the signed catalog              |
| The host that a catalog entry names, for example `github.com`             | When you install or update an app, or when the store updates itself                             | A request for the package, icon or screenshot |
| `cdn.jsdelivr.net`                                                        | When you install or update a TizenBrew module                                                   | A request for the module's files              |
| `api.github.com`, `raw.githubusercontent.com`                             | Only while **Testing** is on: for the list of apps that wait for a review, and their pictures   | Requests without a sign-in                    |

The store sends nothing about you or your TV to these hosts. It sends no
list of your apps, no usage data and no crash reports.

A failure report is a QR code on the TV. Your phone opens a GitHub form with
the text. Nothing is sent until you send the form yourself.

The phone page and the certificate handoff stay on your home network. A phone
that you let in sees which page and app the store shows on the TV, and the
words in its Search. It sees nothing of other apps.

The apps that you install are not part of the store. Each app contacts its
own services. The app page in the store shows the hosts that the catalog's
test run saw the app contact.

### What the store keeps on the TV

All of it is in the store's private folder, which other apps cannot read:

- the TV's signing certificate, with its key;
- your settings;
- the list of apps that the store installed, with their versions;
- the catalog, and the icons and screenshots of its apps.

The store sends the certificate to nobody. When you remove the store, the TV
deletes this folder. The phone that set up the TV can keep a copy of the
certificate: see [What the installers keep](#what-the-installers-keep).

## The installers

The installer on a computer and the Android installer contact:

| Host                           | When                                         | What it gets                                                                                             |
| ------------------------------ | -------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `account.samsung.com`          | When you sign in to Samsung, in your browser | Your Samsung sign-in. Your password goes only to Samsung.                                                |
| `svdca.samsungqbe.com`         | After the sign-in                            | The TV's device ID, the email of your Samsung account and Samsung's sign-in token, to make a certificate |
| Your TV, on your home network  | During the setup                             | Whether it has TizenShelf, and the store, signed with the certificate, and the certificate with its key  |
| `api.github.com`, `github.com` | At most once a day                           | A request for the latest release, without a sign-in                                                      |

The store is inside the installer. The installer does not download it.

### What the installers keep

Both installers keep the progress of the setup and the new certificate, and
delete them 6 hours after the last step, or at the next start when the installer
does not run then. On Android the copy that needs no unlock goes earlier: as soon as
the certificate is encrypted (see below). On a computer they are in the
system's temporary folder. On Android they are in the app's own data, which
Android does not back up. Both also keep the answer of their last update
check, to ask at most once a day.

The Android installer also keeps the certificate of each TV that it set up,
with its key, for the next setup of the same TV. It is encrypted with a key
that Android does not let out of the phone, and it opens only after you unlock
the phone's screen lock. A phone without a screen lock keeps nothing. To delete
it, delete the app, or set up the TV with a new certificate. The app deletes it by
itself when another device may have read it on the way to the TV.
The installer on a computer keeps no certificate after the setup.

## The `tizenshelf` command

The command for app authors contacts `registry.npmjs.org` and
`codeload.github.com` to read an app's package. `tizenshelf submit` uses
`api.github.com` with your own GitHub token, to open a pull request to the
catalog. The command keeps no data of its own.

## This website

The website is on GitHub Pages. It has no cookies, no analytics and no
tracking, and your browser loads every file from the site itself. The pages of
the apps, with their icons and pictures, are written from the signed catalog
when the site is built. GitHub's own privacy statement applies to GitHub Pages.

## Changes

A change to what TizenShelf contacts or keeps changes this page in the same
pull request.
