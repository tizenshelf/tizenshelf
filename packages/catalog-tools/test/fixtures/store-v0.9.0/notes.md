## Download

| System | Download |
| --- | --- |
| <img src="https://raw.githubusercontent.com/tizenshelf/tizenshelf/main/docs/assets/platform/android.svg" width="20" height="20" alt="Android phone"> **Android phone** | [Single file, Download](https://github.com/tizenshelf/tizenshelf/releases/download/v0.9.0/tizenshelf-installer-android.apk) |
| <img src="https://raw.githubusercontent.com/tizenshelf/tizenshelf/main/docs/assets/platform/windows.svg" width="20" height="20" alt="Windows"> **Windows** | [Most PCs](https://github.com/tizenshelf/tizenshelf/releases/download/v0.9.0/tizenshelf-installer-windows-x64.msi) · [Arm](https://github.com/tizenshelf/tizenshelf/releases/download/v0.9.0/tizenshelf-installer-windows-arm64.msi) · [Single file, Most PCs](https://github.com/tizenshelf/tizenshelf/releases/download/v0.9.0/tizenshelf-installer-windows-x64.exe) · [Single file, Arm](https://github.com/tizenshelf/tizenshelf/releases/download/v0.9.0/tizenshelf-installer-windows-arm64.exe) |
| <img src="https://raw.githubusercontent.com/tizenshelf/tizenshelf/main/docs/assets/platform/macos.svg" width="20" height="20" alt="Mac"> **Mac** | [Apple silicon](https://github.com/tizenshelf/tizenshelf/releases/download/v0.9.0/tizenshelf-installer-macos-arm64.dmg) · [Intel](https://github.com/tizenshelf/tizenshelf/releases/download/v0.9.0/tizenshelf-installer-macos-x64.dmg) · [Single file, Apple silicon](https://github.com/tizenshelf/tizenshelf/releases/download/v0.9.0/tizenshelf-installer-macos-arm64.tar.gz) · [Single file, Intel](https://github.com/tizenshelf/tizenshelf/releases/download/v0.9.0/tizenshelf-installer-macos-x64.tar.gz) |
| <img src="https://raw.githubusercontent.com/tizenshelf/tizenshelf/main/docs/assets/platform/linux.svg" width="20" height="20" alt="Linux"> **Linux** | [Debian, Ubuntu](https://github.com/tizenshelf/tizenshelf/releases/download/v0.9.0/tizenshelf-installer-linux-x64.deb) · [Fedora](https://github.com/tizenshelf/tizenshelf/releases/download/v0.9.0/tizenshelf-installer-linux-x64.rpm) · [Flatpak](https://github.com/tizenshelf/tizenshelf/releases/download/v0.9.0/tizenshelf-installer-linux-x64.flatpak) · [Arm: Debian, Ubuntu](https://github.com/tizenshelf/tizenshelf/releases/download/v0.9.0/tizenshelf-installer-linux-arm64.deb) · [Arm: Fedora](https://github.com/tizenshelf/tizenshelf/releases/download/v0.9.0/tizenshelf-installer-linux-arm64.rpm) · [Arm: Flatpak](https://github.com/tizenshelf/tizenshelf/releases/download/v0.9.0/tizenshelf-installer-linux-arm64.flatpak) · [Single file, Most PCs](https://github.com/tizenshelf/tizenshelf/releases/download/v0.9.0/tizenshelf-installer-linux-x64.tar.gz) · [Single file, Arm](https://github.com/tizenshelf/tizenshelf/releases/download/v0.9.0/tizenshelf-installer-linux-arm64.tar.gz) |
| <img src="https://raw.githubusercontent.com/tizenshelf/tizenshelf/main/docs/assets/platform/tv.svg" width="20" height="20" alt="TV"> **TV** | Already have TizenShelf? It updates itself. |

Install the package for your system and open TizenShelf Installer. The single files are in this release for the last time: on a Mac or Linux, unpack one and run the program inside it. [Getting started](https://tizenshelf.github.io/tizenshelf/docs/getting-started.html) explains each step.

Every file is listed in `SHA256SUMS`, signed with Sigstore: [check a download](https://tizenshelf.github.io/tizenshelf/docs/trust.html#check-a-release-yourself).

## Highlights

- The Install button shows how much of the download is done.
- A download that the network drops goes on from where it stopped.
- Apps that nobody has reviewed are shown unless you turn them off in Settings. When they are off, Home and Search do not list them.
- The Home button of an app shows the progress of its install, and an app that is being removed says "Removing".
- The installer for a computer is a real app: install it from the package for your system (.msi, .dmg, .deb, .rpm or Flatpak) and it opens in its own window. Close the window to stop it. The single-file installers are in this release for the last time.

<details>
<summary>All changes</summary>

### New

- The Install button shows how much of the download is done.
- A download that the network drops goes on from where it stopped.
- Apps that nobody has reviewed are shown unless you turn them off in Settings. When they are off, Home and Search do not list them.
- The Home button of an app shows the progress of its install, and an app that is being removed says "Removing".
- The installer for a computer is a real app: install it from the package for your system (.msi, .dmg, .deb, .rpm or Flatpak) and it opens in its own window. Close the window to stop it. The single-file installers are in this release for the last time.
- The store, the Android installer and the installer for a computer carry the licences of the third-party software in them, in THIRD-PARTY-NOTICES.txt.
- The documents have a privacy page, with each host that the store and the installers contact and what they keep, and a page on versions and support.
- When a new version of the store does not start, the previous version comes back by itself, with your settings. The store says so and does not try that version again by itself; you can still ask for it.
- Settings has "Remove TizenShelf": it removes the store's updater and, if you want, the store's apps. Then you delete TizenShelf in the TV's Apps list.
- The Android installer tells you when a newer installer is out, as the installer for a computer does.
- The installers are in the store's 26 other languages. The translations are a first pass.
- A screenshot that TizenShelf took on a test TV, not the app's makers, says so. A screenshot that did not load says so too.
- The documents have a page on which TVs work: Tizen 3.0 to 10, each tested in Samsung's TV emulator, and Tizen 9 also on a TV.
- A site modification such as TizenTube shows one start screen, with its icon and name, from the Apps list until the site appears. The TV's Home screen no longer shows while the app restarts behind it.

### Fixed

- On TVs with Tizen 6.0, an update of the store finishes. Before, the TV kept the old store running and the store offered the same update again.
- On TVs with Tizen 4.0, the pictures of TizenShelf's own page show their real colours.
- A second update of the store now finishes. Before, the TV kept the updater loaded and it did not read the new update.
- The store does not start an update to the version that is already installed.
- On older TVs whose apps run on Node 4, the store loads the catalog again. Before, each catalog download failed with a certificate error.
- A full disk is reported before the download starts, with what to do.
- Opening the store downloads only the catalog entries that changed.
- The progress bar and the note that an app is ready move smoothly.
- The row on Home stays in place while an app's page is open.
- The failure report keeps the end of the TV's software version, which names the firmware.
- The failure report names a dated build as the app's page does, for example "Build of Dec 9".
- When an app's server does not answer, the store says so and asks you to try again later, instead of telling you to check the TV's internet connection.
- Back on an app's page after a failed install leaves the page. The failure stays, so you can still report it.
- After you remove an app from its page, the focus is on the main button, which then reads Install.
- The page of an app lists the accesses that TizenShelf gives it when it installs it.
- Every access an app can ask for is said in plain words on its page, in every language.
- An app that can ask you to pay, change your photos, videos and music, use USB drives or connect to Bluetooth devices gets a warning before you install it, as an app with an open debugger does.
- The health check never opens with the focus on "Remove copy".
- "Remove copy" in the health check asks again once the focus has left it.
- After a site modification started, TizenShelf could open with that modification's start screen. It now opens with its own.
- Back on a site modification's start screen stops the start. Before, Back did nothing.
- When a start fails, OK tries it again.
- When you open a second app while the first one still starts, only the second one opens.

</details>

## Known problems

- The installer packages are not signed yet. A Mac asks before the first start: open System Settings, Privacy & Security, and click Open Anyway. Windows shows "Windows protected your PC": click More info, then Run anyway.
- On a TV with Tizen 6.0, the update from an earlier version to this one needs one restart of the TV: the store tells you so. Later updates do not.
- A site modification still restarts behind its start screen. On a TV with Tizen 9 it took about 8 seconds to reach the site, and the TV showed its own loading dots twice.
- Home on a site modification's start screen can still let the site open over the TV's Home screen.


<details>
<summary>Check the files: hashes, signatures and build provenance</summary>

ClamAV scanned every file before the upload. `SHA256SUMS` lists the hash of every download except the signature and provenance files. The release workflow signed it with Sigstore, and GitHub keeps the build provenance: `tizenshelf.intoto.jsonl` covers every file, except the Apple silicon installer, which is built later and has `tizenshelf-installer-macos-arm64.intoto.jsonl`.

Check a download, in the folder of both files:

```sh
sha256sum --check --ignore-missing SHA256SUMS
gh attestation verify <file> --repo tizenshelf/tizenshelf
```

On macOS, use `shasum -a 256 --check --ignore-missing SHA256SUMS`. On Windows, run `certutil -hashfile <file> SHA256` and compare the result with the line in `SHA256SUMS`.

Check the signature of `SHA256SUMS` with cosign alone, and that it was made for this tag's commit on `main`:

```sh
git fetch origin main --tags
sha=$(git rev-parse 'v0.9.0^{commit}')
cosign verify-blob SHA256SUMS --bundle SHA256SUMS.sigstore.json --new-bundle-format \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  --certificate-identity-regexp '^https://github\.com/tizenshelf/tizenshelf/\.github/workflows/release\.yml@refs/tags/v' \
  --certificate-github-workflow-sha "$sha"
git merge-base --is-ancestor "$sha" origin/main && echo "the release commit is on main"
```

Also in this release: `tizenshelf-store-unsigned.wgt`, the store as the installer signs it for your TV, which builds byte for byte the same from the tag, and `tizenshelf.cdx.json`, the list of everything it is built from. [Check a release yourself](https://tizenshelf.github.io/tizenshelf/docs/trust.html#check-a-release-yourself) has the details, and [How your TV stays safe](https://tizenshelf.github.io/tizenshelf/safety.html) the whole chain.

</details>

