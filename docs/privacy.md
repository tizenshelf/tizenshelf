# Privacy

TizenShelf has no account, no server of its own and no telemetry. This page
lists each address that the store, the installers and the `tizenshelf`
command contact, and each thing that they keep. Each host that they contact
sees your IP address, as with any download.

## The store on the TV

The store contacts these hosts:

| Host                                                                      | When                                                                                               | What it gets                                  |
| ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| `tizenshelf.github.io`, or `cdn.jsdelivr.net` when GitHub does not answer | Every 6 hours while the store runs, and when you open the store on a copy older than 15 minutes    | A request for the signed catalog              |
| The host that a catalog entry names, for example `github.com`             | When you install or update an app, or when the store updates itself                                | A request for the package, icon or screenshot |
| `cdn.jsdelivr.net`                                                        | When you install or update a TizenBrew module                                                      | A request for the module's files              |
| `api.github.com`, `raw.githubusercontent.com`                             | Only when you open **Settings** > **For developers**, which lists the catalog's open pull requests | Requests without a sign-in                    |

The store sends nothing about you or your TV to these hosts. It sends no
list of your apps, no usage data and no crash reports.

A failure report is a QR code on the TV. Your phone opens a GitHub form with
the text. Nothing is sent until you send the form yourself.

The phone page and the certificate handoff stay on your home network.

The apps that you install are not part of the store. Each app contacts its
own services. The app page in the store shows the hosts that the catalog's
test run saw the app contact.

### What the store keeps on the TV

All of it is in the store's private folder, which other apps cannot read:

- the TV's signing certificate, with its key;
- your settings;
- the list of apps that the store installed, with their versions;
- the catalog, and the icons and screenshots of its apps.

The certificate leaves the TV only in a backup that you make. When you remove
the store, the TV deletes this folder.

## The installers

The installer on a computer and the Android installer contact:

| Host                           | When                                                 | What it gets                                                                                             |
| ------------------------------ | ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `account.samsung.com`          | When you sign in to Samsung, in your browser         | Your Samsung sign-in. Your password goes only to Samsung.                                                |
| `svdca.samsungqbe.com`         | After the sign-in                                    | The TV's device ID, the email of your Samsung account and Samsung's sign-in token, to make a certificate |
| Your TV, on your home network  | During the setup                                     | The store, signed with the new certificate                                                               |
| `api.github.com`, `github.com` | The installer on a computer only: at most once a day | A request for the latest release, without a sign-in                                                      |

The store is inside the installer. The installer does not download it.

### What the installers keep

Both installers keep the progress of the setup and the new certificate, and
delete them 6 hours after the last step. On a computer they are in the
system's temporary folder. On Android they are in the app's own data, which
Android does not back up. The installer on a computer also keeps the answer
of its last update check, to ask at most once a day.

## The `tizenshelf` command

The command for app authors contacts `registry.npmjs.org` and
`codeload.github.com` to read an app's package. `tizenshelf submit` uses
`api.github.com` with your own GitHub token, to open a pull request to the
catalog. The command keeps no data of its own.

## This website

The website is on GitHub Pages. It has no cookies, no analytics and no
tracking. The [Apps](../site/apps.html) page reads the catalog from
`tizenshelf.github.io` or `cdn.jsdelivr.net`, and the icons from the hosts
that the catalog names. GitHub's own privacy statement applies to GitHub
Pages.

## Changes

A change to what TizenShelf contacts or keeps changes this page in the same
pull request.
