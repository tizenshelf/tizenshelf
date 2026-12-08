#!/usr/bin/env bash
# Installs Playwright's Chromium and the system packages it needs (fonts, most of them) on a CI
# runner, from the folder that holds playwright-core:
#   bash scripts/browser.sh
# The packages come from Ubuntu's mirror, which some days takes 20 minutes for its 35 MB. They are
# kept in ~/.cache/browser-debs, which the workflows cache for each version of the runner's image,
# and installed from there without asking the mirror.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
debs=$HOME/.cache/browser-debs
# (apt, not dpkg: it finds an order that breaks no package on the way, or changes nothing. It fetches
# a version its lists know even when given the same file, unless its own folder holds it too.)
if compgen -G "$debs/*.deb" > /dev/null &&
  sudo cp "$debs"/*.deb /var/cache/apt/archives/ &&
  sudo apt-get install -y --no-install-recommends "$debs"/*.deb; then
  bash "$here/retry.sh" npx playwright-core install chromium
  exit 0
fi
echo 'APT::Keep-Downloaded-Packages "true";' | sudo tee /etc/apt/apt.conf.d/99keep > /dev/null
sudo apt-get clean
bash "$here/retry.sh" npx playwright-core install --with-deps chromium
mkdir -p "$debs"
find /var/cache/apt/archives -maxdepth 1 -name '*.deb' -exec cp {} "$debs/" \;
