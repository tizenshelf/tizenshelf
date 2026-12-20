# TizenShelf installer for computers

One file per operating system: it finds the TV, makes the certificate and installs the store. It opens a page in
your browser.

- Windows: double-click the `.exe`. If SmartScreen warns, choose "More info", then "Run anyway". Allow the
  firewall question when it comes: the TV fetches the certificate from this computer.
- Linux: `tar -xzf tizenshelf-installer-linux-*.tar.gz`, then `./tizenshelf-installer-linux-*`.
- macOS: `tar -xzf tizenshelf-installer-macos-*.tar.gz`, then
  `xattr -d com.apple.quarantine tizenshelf-installer-macos-*` once, then `./tizenshelf-installer-macos-*`.

The installer that people download is the native app in `../installer-desktop`. It runs this package's engine and
page in one window. The Android app is in `../installer-android`; the exchange with the store is in
`../../docs/handoff.md`.
