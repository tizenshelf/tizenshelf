# Provenance of the screenshots

Every image here is the store page itself, rendered at 1920x1080 from the
store's own code by the screen checker, with the fixture in
`docs/screens/showcase.json`:

```sh
npm run verify:screens -- <shots-dir> --fixtures docs/screens --icons <icons-dir> \
  --lang en --size 1920 --scale 100 --shots all
```

`<icons-dir>` holds each app's icon as a file named by its sha256, downloaded
from the `icon.url` of its entry in
[tizenshelf-catalog](https://github.com/tizenshelf/tizenshelf-catalog) and checked
against `icon.sha256`. Each PNG is then resized to WebP with
`magick <png> -resize <width>x -strip -quality 82 -define webp:method=6`.

The apps, names, authors, summaries, badges, versions, sizes, hosts and icons
are the catalog's real entries as of 1 December 2026. What happens on the TV
is staged: which apps are installed, the running install, the update times,
the phone address (`192.0.2.10`, a documentation address) and the pairing
code.

| File                 | Screen and state                                            |
| -------------------- | ----------------------------------------------------------- |
| `app-*.webp`         | App page of TizenTube                                       |
| `home-*.webp`        | Home: the featured app, one install running, one update     |
| `my-apps-*.webp`     | My apps, focus on an app updated within the last seven days |
| `my-apps-all-*.webp` | My apps, focus on the All filter                            |
| `phone-*.webp`       | Search, ready to pair a phone                               |
| `browse-*.webp`      | Search, the Video line                                      |
| `settings-*.webp`    | Settings, updates and quiet hours                           |
| `first-run-*.webp`   | First run, welcome, with TizenBrew found on the TV          |

## Visuals

`../visuals/` and `../og.jpg` are compositions around the same renders,
made by `docs/screens/visuals.mjs` (HTML captured by Chromium, then
`magick <png> [-resize 800x] -strip -quality 84 -define webp:method=6`):

| File                              | What it is                                                               |
| --------------------------------- | ------------------------------------------------------------------------ |
| `hero-*.webp`                     | The mark and name, the icons of every catalog app, My apps on a TV       |
| `feature-trust-*.webp`            | The app page, dimmed except the author, the pinned version and the sites |
| `feature-updates-*.webp`          | My apps, dimmed except quiet hours, Undo update and the update rules     |
| `feature-phone-*.webp`            | Search, dimmed except the QR code and the pairing code                   |
| `compare-*.webp`                  | A diagram: opening and adding an app with TizenBrew and TizenShelf       |
| `social-preview.jpg`, `../og.jpg` | Link previews: the mark, one line, every catalog app's icon, My apps     |

The labels in the feature images and the diagram are drawn by the script;
everything inside the TV is the store's own render.

## App icons

The icons belong to the apps' authors and are shown to identify their apps:
TizenTube by reisxd, Nuvio by NuvioMedia (Tizen build by voidnpe), Jellyfin by the Jellyfin project
(Tizen builds by jeppevinkel), StremioK by Kepler75, Twellie by nkatchik,
OpenIPTV by shayanline, Moonlight by brightcraft, FAKE-08 by Giovanni
Bauermeister and Free My TV by simbasjungles.
