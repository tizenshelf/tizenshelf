#!/usr/bin/env node
// usage: <asset names, one per line> | node scripts/release-notes.mjs vX.Y.Z [--old]
// Prints the body of a GitHub release: a download table built from the assets that exist, at
// most five highlights from New, every change folded away, Known problems, and last, folded, how
// to check the files. The lists come from the version's section of CHANGELOG.md. Fails when that
// section is missing or empty, has text before its first list, or a list other than New, Fixed
// and Known problems.
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const REPO = "https://github.com/tizenshelf/tizenshelf";
const ICONS = "https://raw.githubusercontent.com/tizenshelf/tizenshelf/main/docs/assets/platform/";
const DOCS = "https://tizenshelf.github.io/tizenshelf/";
// GitHub refuses a release body over 125,000 characters.
export const LIMIT = 125000;
const LISTS = ["New", "Fixed", "Known problems"];

// One row per system; a file that is not in the release has no link, a system with none no row.
// The native packages come first; next to them the single files are named as such, for this one
// release, after which they go.
const SYSTEMS = [
  ["android", "Android phone", [], [["Download", "tizenshelf-installer-android.apk"]]],
  [
    "windows",
    "Windows",
    [
      ["Most PCs", "tizenshelf-installer-windows-x64.msi"],
      ["Arm", "tizenshelf-installer-windows-arm64.msi"]
    ],
    [
      ["Most PCs", "tizenshelf-installer-windows-x64.exe"],
      ["Arm", "tizenshelf-installer-windows-arm64.exe"]
    ]
  ],
  [
    "macos",
    "Mac",
    [
      ["Apple silicon", "tizenshelf-installer-macos-arm64.dmg"],
      ["Intel", "tizenshelf-installer-macos-x64.dmg"]
    ],
    [
      ["Apple silicon", "tizenshelf-installer-macos-arm64.tar.gz"],
      ["Intel", "tizenshelf-installer-macos-x64.tar.gz"]
    ]
  ],
  [
    "linux",
    "Linux",
    [
      ["Debian, Ubuntu", "tizenshelf-installer-linux-x64.deb"],
      ["Fedora", "tizenshelf-installer-linux-x64.rpm"],
      ["Flatpak", "tizenshelf-installer-linux-x64.flatpak"],
      ["Arm: Debian, Ubuntu", "tizenshelf-installer-linux-arm64.deb"],
      ["Arm: Fedora", "tizenshelf-installer-linux-arm64.rpm"],
      ["Arm: Flatpak", "tizenshelf-installer-linux-arm64.flatpak"]
    ],
    [
      ["Most PCs", "tizenshelf-installer-linux-x64.tar.gz"],
      ["Arm", "tizenshelf-installer-linux-arm64.tar.gz"]
    ]
  ]
];

function icon(name, alt) {
  return `<img src="${ICONS}${name}.svg" width="20" height="20" alt="${alt}">`;
}

// The version's lists by name, in their order, and any text before the first list.
export function section(changelog, version) {
  const lines = changelog.split("\n");
  const start = lines.findIndex((line) => line.startsWith(`## [${version}]`));
  if (start < 0) return null;
  let end = lines.findIndex((line, i) => i > start && line.startsWith("## ["));
  if (end < 0) end = lines.length;
  const intro = [];
  const lists = new Map();
  let current = intro;
  for (const line of lines.slice(start + 1, end)) {
    if (line.startsWith("### ")) lists.set(line.slice(4), (current = []));
    else current.push(line);
  }
  // GitHub keeps every line break of a release body, so wrapped lines are joined.
  const join = (text) =>
    text
      .join("\n")
      .trim()
      .replace(/\n(?!\n|- |#)[ \t]*/g, " ");
  return {
    intro: join(intro),
    lists: new Map([...lists].map(([k, v]) => [k, join(v)]).filter(([, v]) => v))
  };
}

// The list's items, each with its wrapped lines.
function items(list) {
  return list.split(/\n(?=- )/).filter((item) => item.startsWith("- "));
}

// `old`: a page published before the changelog had this outline. Its lists, whatever their names,
// are folded away, and the text before them, if any, is the highlight.
export function body(tag, changelog, assets, old = false) {
  const version = tag.replace(/^v/, "");
  const found = section(changelog, version);
  if (!found || (!found.lists.size && !(old && found.intro))) {
    throw new Error(`CHANGELOG.md has no section for ${version}`);
  }
  const { intro, lists } = found;
  if (!old && (intro || [...lists.keys()].some((name) => !LISTS.includes(name)))) {
    throw new Error(
      `CHANGELOG.md: the section for ${version} must hold only the lists New, Fixed and Known problems`
    );
  }
  const have = new Set(assets);
  const dl = `${REPO}/releases/download/${tag}/`;
  const rows = [];
  const packaged = SYSTEMS.some(([, , packages]) => packages.some(([, file]) => have.has(file)));
  for (const [name, label, packages, singles] of SYSTEMS) {
    const files = packaged
      ? [...packages, ...singles.map(([words, file]) => ["Single file, " + words, file])]
      : singles;
    const links = files.filter(([, file]) => have.has(file));
    if (!links.length) continue;
    const cell = links.map(([words, file]) => `[${words}](${dl}${file})`).join(" · ");
    rows.push(`| ${icon(name, label)} **${label}** | ${cell} |`);
  }
  const out = ["## Download", ""];
  if (rows.length) {
    rows.push(`| ${icon("tv", "TV")} **TV** | Already have TizenShelf? It updates itself. |`);
    out.push("| System | Download |", "| --- | --- |", ...rows);
  } else {
    out.push(`The installers are not in this release yet: see [all releases](${REPO}/releases).`);
  }
  out.push(
    "",
    packaged
      ? `Install the package for your system and open TizenShelf Installer. The single files are in this release for the last time: on a Mac or Linux, unpack one and run the program inside it. [Getting started](${DOCS}docs/getting-started.html) explains each step.`
      : `On a Mac or Linux, unpack the file and run the program inside it. [Getting started](${DOCS}docs/getting-started.html) explains each step.`,
    "",
    `Every file is listed in \`SHA256SUMS\`, signed with Sigstore: [check a download](${DOCS}docs/trust.html#check-a-release-yourself).`
  );
  if (lists.has("New")) out.push("", "## Highlights", "", ...items(lists.get("New")).slice(0, 5));
  else if (intro) out.push("", "## Highlights", "", intro);
  const known = lists.get("Known problems");
  const all = [...lists.keys()].filter((name) => name !== "Known problems");
  const folded = all.flatMap((name) => ["", `### ${name}`, "", lists.get(name)]).join("\n");
  const before = out.join("\n");
  const after = [known ? `\n## Known problems\n\n${known}\n` : "", checks(tag)].join("\n");
  let text = folded;
  const room = LIMIT - before.length - after.length - 400;
  if (text.length > room) {
    // Cut at a line, so no link or word is broken; the whole list stays in the changelog.
    text = text.slice(0, text.lastIndexOf("\n", Math.max(room, 0)));
    text += `\n\nThe list is cut here. [CHANGELOG.md](${REPO}/blob/${tag}/CHANGELOG.md) has all of it.`;
  }
  const middle = all.length
    ? `\n\n<details>\n<summary>All changes</summary>\n${text}\n\n</details>\n`
    : "\n";
  return before + middle + after;
}

function checks(tag) {
  return `
<details>
<summary>Check the files: hashes, signatures and build provenance</summary>

ClamAV scanned every file before the upload. \`SHA256SUMS\` lists the hash of every download except the signature and provenance files. The release workflow signed it with Sigstore, and GitHub keeps the build provenance: \`tizenshelf.intoto.jsonl\` covers every file, except the Apple silicon installer, which is built later and has \`tizenshelf-installer-macos-arm64.intoto.jsonl\`.

Check a download, in the folder of both files:

\`\`\`sh
sha256sum --check --ignore-missing SHA256SUMS
gh attestation verify <file> --repo tizenshelf/tizenshelf
\`\`\`

On macOS, use \`shasum -a 256 --check --ignore-missing SHA256SUMS\`. On Windows, run \`certutil -hashfile <file> SHA256\` and compare the result with the line in \`SHA256SUMS\`.

Check the signature of \`SHA256SUMS\` with cosign alone, and that it was made for this tag's commit on \`main\`:

\`\`\`sh
git fetch origin main --tags
sha=$(git rev-parse '${tag}^{commit}')
cosign verify-blob SHA256SUMS --bundle SHA256SUMS.sigstore.json --new-bundle-format \\
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \\
  --certificate-identity-regexp '^https://github\\.com/tizenshelf/tizenshelf/\\.github/workflows/release\\.yml@refs/tags/v' \\
  --certificate-github-workflow-sha "$sha"
git merge-base --is-ancestor "$sha" origin/main && echo "the release commit is on main"
\`\`\`

Also in this release: \`tizenshelf-store-unsigned.wgt\`, the store as the installer signs it for your TV, which builds byte for byte the same from the tag, and \`tizenshelf.cdx.json\`, the list of everything it is built from. [Check a release yourself](${DOCS}docs/trust.html#check-a-release-yourself) has the details, and [How your TV stays safe](${DOCS}safety.html) the whole chain.

</details>
`;
}

// A version that was tagged but never published (its release stopped) is shipped by the next one:
// its lists move under Unreleased, after the lines already there, and its section says so. The
// release pull request does this before it names the new version (release-pr.yml).
export function carry(changelog, from, into) {
  const lines = changelog.split("\n");
  const open = lines.indexOf("## [Unreleased]");
  const start = lines.findIndex((line) => line.startsWith(`## [${from}] - `));
  if (open < 0 || start < open)
    throw new Error(`CHANGELOG.md has no section for ${from} under Unreleased`);
  let end = lines.findIndex((line, i) => i > start && line.startsWith("## ["));
  if (end < 0) end = lines.length;
  const lists = (block) => {
    const found = new Map();
    let current = null;
    for (const line of block) {
      if (line.startsWith("### ")) found.set(line.slice(4), (current = []));
      else if (current) current.push(line);
    }
    for (const list of found.values()) {
      while (list.length && !list[0].trim()) list.shift();
      while (list.length && !list[list.length - 1].trim()) list.pop();
    }
    return found;
  };
  const before = lists(lines.slice(open + 1, start));
  const moved = lists(lines.slice(start + 1, end));
  if (!moved.size) return changelog;
  const merged = [];
  for (const name of LISTS) {
    const list = [...(before.get(name) ?? []), ...(moved.get(name) ?? [])];
    if (list.length) merged.push(`### ${name}`, "", ...list, "");
  }
  const link = (line) =>
    line.startsWith(`[${from}]: `) ? `[${from}]: ${REPO}/tree/v${from}` : line;
  return [
    ...lines.slice(0, open + 1),
    "",
    ...merged,
    lines[start],
    "",
    `Not published. Its changes are part of ${into}.`,
    "",
    ...lines.slice(end).map(link)
  ].join("\n");
}

if (import.meta.url === pathToFileURL(process.argv[1]).href && process.argv[2] === "--carry") {
  // node scripts/release-notes.mjs --carry 0.10.0 0.10.1   (CHANGELOG.md is rewritten)
  writeFileSync(
    "CHANGELOG.md",
    carry(readFileSync("CHANGELOG.md", "utf8"), process.argv[3], process.argv[4])
  );
} else if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const tag = process.argv[2];
  if (!/^v\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(tag || "")) {
    console.error("usage: <asset names> | node scripts/release-notes.mjs vX.Y.Z");
    process.exit(2);
  }
  const assets = readFileSync(0, "utf8")
    .split("\n")
    .map((name) => name.trim());
  try {
    const old = process.argv[3] === "--old";
    process.stdout.write(body(tag, readFileSync("CHANGELOG.md", "utf8"), assets, old));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
