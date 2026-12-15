#!/bin/bash
# SPDX-License-Identifier: GPL-3.0-only
# Fetches into <dir> what builds the macOS .dmg files on Linux (x86_64), the way Firefox's builds
# do: Apple's macOS SDK, unpacked by Mozilla's unpack-sdk.py; zig and cargo-zigbuild, which compile
# and link for macOS; rcodesign, which signs; libdmg-hfsplus, which writes the .dmg. Every download
# is checked against the hash written here.
#
#   bash packages/installer-desktop/scripts/mac-tools.sh <dir>
#   export PATH="<dir>/bin:$PATH" SDKROOT="<dir>/sdk"
#
# Needs curl, git, python3, cmake, a C compiler, and the zlib, bzip2, lzma and OpenSSL development
# files (README.md). If it fails, the message names the download or the step.
set -euo pipefail
dir=$(realpath -m "${1:?usage: mac-tools.sh <dir>}")
mkdir -p "$dir/bin"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# fetch <url> <sha256> <file>
fetch() {
  curl -fsSL --retry 5 --retry-all-errors -o "$3" "$1"
  echo "$2  $3" | sha256sum -c --quiet
}

# The SDK of the Command Line Tools for macOS 27.2, as Mozilla pins it
# (taskcluster/kinds/toolchain/macos-sdk.yml). unpack-sdk.py checks its SHA-512.
SDK_URL=https://swcdn.apple.com/content/downloads/53/49/142-50405-A_WOBLDDXP4W/wk3d2yw94ir1jieuddcu9b9tffxrb09bq8/CLTools_macOSNMOS_SDK.pkg
SDK_SHA512=b070a3381fc960addbd3043e3871acf42be5373f34ead26f4f2b0e440707248a7da963a7b734e226d491f6feb8dea68ad090de514e090b05c888e427eb0d1e5f
MOZILLA=https://raw.githubusercontent.com/mozilla-firefox/firefox/d5a9ac171453565d163a22c112adadaaf794d8ec
mkdir -p "$work/mozpack"
fetch "$MOZILLA/taskcluster/scripts/misc/unpack-sdk.py" 975bc4fe79b2605bfcc770bad86d68e83b2c2019c04f632a96aed79bc4ee3bc3 "$work/unpack-sdk.py"
fetch "$MOZILLA/python/mozbuild/mozpack/macpkg.py" 2301c0ba9f84d9428ecd58552d53a27493495dede975c17c6c719741cbc5baa7 "$work/mozpack/macpkg.py"
curl -fsSL --retry 5 --retry-all-errors -o "$work/sdk.pkg" "$SDK_URL"
rm -rf "$dir/sdk"
python3 "$work/unpack-sdk.py" "file://$work/sdk.pkg" "$SDK_SHA512" Library/Developer/CommandLineTools/SDKs/MacOSX27.2.sdk "$dir/sdk"
rm -rf "$dir/sdk/usr/share/man"

ZIG=zig-x86_64-linux-0.17.1
fetch "https://ziglang.org/download/0.17.1/$ZIG.tar.xz" 3581863e3cbcfd0fce0efc682ce7e9e93da96668a977791d356a26d2a7e9b17a "$work/zig.tar.xz"
rm -rf "${dir:?}/$ZIG"
tar -xJf "$work/zig.tar.xz" -C "$dir"
ln -sf "../$ZIG/zig" "$dir/bin/zig"

ZIGBUILD=cargo-zigbuild-x86_64-unknown-linux-gnu
fetch "https://github.com/rust-cross/cargo-zigbuild/releases/download/v0.25.0/$ZIGBUILD.tar.xz" 83011c374cd2186762f8a032c60f75938ffbcdc8d0ff2a2ccb82e36b2e96a0df "$work/zigbuild.tar.xz"
tar -xJf "$work/zigbuild.tar.xz" -C "$work"
mv "$work/$ZIGBUILD/cargo-zigbuild" "$dir/bin/"

# The same release as the Mac single files' (installer.yml, single-file).
CODESIGN=apple-codesign-0.29.0-x86_64-unknown-linux-musl
fetch "https://github.com/indygreg/apple-platform-rs/releases/download/apple-codesign%2F0.29.0/$CODESIGN.tar.gz" dbe85cedd8ee4217b64e9a0e4c2aef92ab8bcaaa41f20bde99781ff02e600002 "$work/rcodesign.tar.gz"
tar -xzf "$work/rcodesign.tar.gz" -C "$work"
mv "$work/$CODESIGN/rcodesign" "$dir/bin/"

# libdmg-hfsplus at the commit Firefox uses (taskcluster/kinds/fetch/toolchains.yml): `hfsplus`
# fills the HFS+ volume, `dmg` compresses it into the .dmg.
LIBDMG=fa1f1561cad074f5bd75811d3914a4d6191679e1
git init -q "$work/libdmg"
git -C "$work/libdmg" fetch -q --depth 1 https://github.com/mozilla/libdmg-hfsplus "$LIBDMG"
git -C "$work/libdmg" checkout -q "$LIBDMG"
cmake -S "$work/libdmg" -B "$work/libdmg/build" -DCMAKE_BUILD_TYPE=Release > /dev/null
cmake --build "$work/libdmg/build" -j "$(nproc)" > /dev/null
cp "$work/libdmg/build/dmg/dmg" "$work/libdmg/build/hfs/hfsplus" "$dir/bin/"
