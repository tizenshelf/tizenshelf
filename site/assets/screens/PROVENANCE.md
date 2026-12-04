# Provenance of the screenshots

Every TV screen here is the store page itself, rendered at 1920x1080 from the
store's own code by the screen checker, with the fixture in
`docs/screens/showcase.json`:

```sh
npm run verify:screens -- <shots-dir> --fixtures docs/screens --icons <icons-dir> \
  --lang en --size 1920 --scale 100 --shots all
```

`<icons-dir>` holds each app's icon as a file named by its sha256, downloaded
from the `icon.url` of its entry in
[tizenshelf-catalog](https://github.com/tizenshelf/tizenshelf-catalog) and checked
against `icon.sha256`. The Android installer's screens are the recorded screenshot tests in
`packages/installer-android/android-src/screenshots/` (fallback colours, dark, 2x).

`docs/screens/pictures.mjs <shots-dir>` sets each render in a plainly drawn TV or phone and
writes it here as JPEG, 1600 and 800 pixels wide, with `../og.jpg` and `social-preview.jpg` cut
from the hero. Nothing inside a TV or a phone is drawn by the script.

The apps, names, authors, summaries, badges, versions, sizes, hosts and icons
are the catalog's real entries. What happens on the TV is staged: which apps
are installed, the update times, the phone address (`192.0.2.10`, a
documentation address) and the pairing code. The installer's TV address
(`192.0.2.24`) is a documentation address too.

| File                 | Screen and state                                                   |
| -------------------- | ------------------------------------------------------------------ |
| `hero-*.jpg`         | Home on a TV, beside the Android installer's last step             |
| `install-*.jpg`      | Android installer: Developer Mode, installing, Developer Mode back |
| `home-*.jpg`         | Home: TizenTube featured, the For the evening row                  |
| `app-*.jpg`          | App page of TizenTube                                              |
| `updates-*.jpg`      | My apps, focus on an app updated within the last seven days        |
| `phone-*.jpg`        | Search, ready to pair a phone                                      |
| `settings-*.jpg`     | Settings, updates and quiet hours                                  |
| `first-run-*.jpg`    | First run, welcome                                                 |
| `social-preview.jpg` | The hero at 1280x640, for the repository's social preview          |

## App icons

The icons belong to the apps' authors and are shown to identify their apps:
TizenTube by reisxd, Nuvio by NuvioMedia, Jellyfin by the Jellyfin project
(Tizen builds by jeppevinkel), StremioK by Kepler75, Twellie by nkatchik,
OpenIPTV by shayanline, Moonlight by brightcraft, FAKE-08 by Giovanni
Bauermeister and Free My TV by simbasjungles.
