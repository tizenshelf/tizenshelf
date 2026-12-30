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
`packages/installer-android/android-src/screenshots/` (fallback colours, dark; text scale 1.0 beside a TV, 2.0 in the install picture).

`node docs/screens/pictures.mjs` renders those states itself, downloads the icons
(checked against their sha256) and sets the renders in a plainly drawn TV or phone; Home and
the installer's screens stand alone. It writes the pictures here as JPEG, the TV and installer
pictures at 1600 and 800 pixels wide, with `../og.jpg`. Nothing inside a TV or a phone is drawn
by the script. CI's `pictures` job runs it with `--check` and names each committed picture that
no longer matches the renders; the release pull request draws them again.

The apps, names, authors, summaries, badges, versions, sizes, hosts and icons
are the catalog's real entries. What happens on the TV is staged: which apps
are installed, the update times, the phone address (`192.0.2.10`, a
documentation address) and the pairing code. The installer's TV address
(`192.0.2.24`) is a documentation address too.

| File                 | Screen and state                                                        |
| -------------------- | ----------------------------------------------------------------------- |
| `lockup-1600.jpg`    | The name beside Home's All apps on a TV and the installer's last step   |
| `social-preview.jpg` | The same, laid out at 1280x640 for the repositories' social preview     |
| `../og.jpg`          | The social preview at 1200x630, for link previews                       |
| `hero-1600.jpg`      | Home's All apps on a TV and the installer's last step, without the name |
| `hero-800.jpg`       | The same at 800x1000, the TV above the phone                            |
| `install-*.jpg`      | Android installer: Developer Mode, installing, Developer Mode back      |
| `home-*.jpg`         | Home: TizenTube featured, the row Reviewed, then the newest             |
| `app-*.jpg`          | App page of TizenTube                                                   |
| `updates-*.jpg`      | My apps: an install in progress, an update that waits                   |
| `phone-*.jpg`        | Search, the letter T typed                                              |
| `settings-*.jpg`     | Settings, updates and quiet hours                                       |
| `first-run-*.jpg`    | First run, its question about when apps may update                      |
| `store-art.jpg`      | Not a screen: the picture Home shows for the store's own catalog entry  |

## Product pictures

`../product/` holds the store and the installer as the website shows them: the
layers of Home that the opening moves, two close-ups, and the installer beside
the TV. `home.webp` and `apps.webp` are the READMEs' pictures. One command draws all of them from the real pages, with the apps of
`docs/screens/showcase.json`. The phone's screens are the Android installer's
recorded ones.

```sh
npm run build
node docs/screens/product.mjs
```

The TV beside the installer is the website's own drawing
(`docs/screens/tv.html`), not Samsung's screen.
Its addresses (`192.0.2.*`) are documentation addresses.

## Film

`../film/tizenshelf.mp4` is the website's film, and `readme.webp` its first nine
seconds for the README. They show the real pages of the store and the installer
with example data. The film posters are in Nuvio's own screenshots.

## App icons

The icons belong to the apps' authors and are shown to identify their apps:
TizenTube by reisxd, Nuvio by NuvioMedia, Jellyfin by the Jellyfin project
(Tizen builds by jeppevinkel), StremioK by Kepler75, Twellie by nkatchik,
OpenIPTV by shayanline, Moonlight by brightcraft, FAKE-08 by Giovanni
Bauermeister and Free My TV by simbasjungles.
