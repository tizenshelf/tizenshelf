// SPDX-License-Identifier: GPL-3.0-only
// The installer's files, for the Install page and for the list in Getting started.
import { fetchFile } from "./fetch.mjs";

const REPO = "https://github.com/tizenshelf/tizenshelf";
const file = (name) => `tizenshelf-installer-${name}`;

/** Each system with its files: the words on the link, and the file. The first is the usual one. */
export const INSTALLERS = [
  { system: "Android", files: [["APK", file("android.apk")]] },
  {
    system: "Windows",
    files: [
      ["Most PCs", file("windows-x64.msi")],
      ["Arm", file("windows-arm64.msi")]
    ]
  },
  {
    system: "Mac",
    files: [
      ["Apple silicon", file("macos-arm64.dmg")],
      ["Intel", file("macos-x64.dmg")]
    ]
  },
  {
    system: "Linux",
    files: [
      ["Ubuntu", file("linux-x64.deb")],
      ["Fedora", file("linux-x64.rpm")],
      ["Flatpak", file("linux-x64.flatpak")]
    ]
  },
  {
    system: "Linux on Arm",
    files: [
      ["Ubuntu", file("linux-arm64.deb")],
      ["Fedora", file("linux-arm64.rpm")],
      ["Flatpak", file("linux-arm64.flatpak")]
    ]
  }
];

export const downloadUrl = (name) => `${REPO}/releases/latest/download/${name}`;

/** Every file, by system, as HTML: Getting started is Markdown and cannot hold a component. */
export const filesHtml = () =>
  `<ul class="files">${INSTALLERS.map(
    ({ system, files }) =>
      `<li><b>${system}</b><span>${files
        .map(
          ([label, name]) =>
            `<a href="${downloadUrl(name)}" aria-label="${system}: ${label}">${label}</a>`
        )
        .join("")}</span></li>`
  ).join("")}</ul>`;

let reading;
async function read() {
  const token = process.env.GH_TOKEN;
  const url = "https://api.github.com/repos/tizenshelf/tizenshelf/releases/latest";
  const buf = await fetchFile(url, token ? { authorization: `Bearer ${token}` } : {}).catch(
    () => null
  );
  const assets = buf ? JSON.parse(buf.toString("utf8")).assets : [];
  return new Map(assets.map((asset) => [asset.name, asset.size]));
}

/** "3.7 MB" for a file of the newest release, or "" when GitHub does not say. */
export async function sizeOf(name) {
  const bytes = (await (reading ??= read())).get(name);
  return bytes ? `${(bytes / 1e6).toFixed(1)} MB` : "";
}
