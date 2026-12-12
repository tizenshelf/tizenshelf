// SPDX-License-Identifier: GPL-3.0-only
// The pictures of a proposed entry: the icon the package itself carries, and the screenshots its
// project shows in the README and release notes, each pinned by address, size and hash.

import { createHash } from "node:crypto";
import { posix } from "node:path";
import {
  attributeOf,
  catalog,
  imageInfo,
  parseXml,
  type ImagePin,
  type ScreenshotPin
} from "@tizenshelf/core";
import { ICON_MIN_PX, type FetchBytes } from "./artifact.js";
import type { JsonGet, LatestRelease } from "./resolve.js";

export interface PictureDeps {
  get: JsonGet;
  getBytes: FetchBytes;
}

export interface Pictures {
  icon?: ImagePin;
  iconFrom: "package" | "repository" | "none";
  screenshots: ScreenshotPin[];
}

const MAX_README = 512 * 1024;
const MAX_REFERENCES = 20;
const RAW = "https://raw.githubusercontent.com/";

type Json = Record<string, unknown>;
const obj = (value: unknown): Json =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {};

const sha256 = (data: Buffer): string => createHash("sha256").update(data).digest("hex");
const encodePath = (path: string): string =>
  path
    .split("/")
    .map((part) => encodeURIComponent(part))
    .join("/");

/** The id git gives a file's bytes: how a package file is found in the repository's tree. */
export function gitBlobId(data: Buffer): string {
  return createHash("sha1")
    .update(Buffer.concat([Buffer.from(`blob ${String(data.length)}\0`), data]))
    .digest("hex");
}

/** The icon a widget's config.xml names, as a path in the package. */
export function configIcon(files: Map<string, Buffer>): string | undefined {
  const config = files.get("config.xml");
  if (!config) return undefined;
  try {
    const elements = parseXml(config.toString("utf8"));
    const icon = elements.find((element) => element.parent === 0 && element.local === "icon");
    const src = icon && attributeOf(icon, "src");
    return src ? posix.normalize(src).replace(/^\.\//, "") : undefined;
  } catch {
    return undefined;
  }
}

function usableIcon(data: Buffer): boolean {
  if (data.length > catalog.ICON_MAX_BYTES) return false;
  try {
    const info = imageInfo(data);
    return info.format === "png" && Math.min(info.width, info.height) >= ICON_MIN_PX;
  } catch {
    return false;
  }
}

/** A raw address of `data` that serves exactly those bytes, checked by downloading it. */
async function pinned(url: string, max: number, deps: PictureDeps): Promise<Buffer | undefined> {
  try {
    return await deps.getBytes(url, max + 1, 30000);
  } catch {
    return undefined;
  }
}

/**
 * Markdown and HTML image addresses in `text`, as raw GitHub addresses at `commit` when they are in
 * `repo`. Addresses on other hosts are left out: a picture must stay where it was pinned.
 */
export function imageAddresses(text: string, repo: string, commit: string, dir: string): string[] {
  const refs = [
    ...[...text.matchAll(/!\[[^\]]{0,200}\]\(\s*<?([^)\s>]{1,500})>?(?:\s+"[^"]*")?\s*\)/g)].map(
      (m) => m[1]
    ),
    ...[...text.matchAll(/<img\b[^>]{0,500}?\bsrc\s*=\s*["']([^"']{1,500})["']/gi)].map((m) => m[1])
  ];
  const out: string[] = [];
  for (const ref of refs) {
    let url: string | undefined;
    const blob = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/(?:blob|raw)\/([^/]+)\/([^?#]+)/.exec(
      ref
    );
    const raw = /^https:\/\/raw\.githubusercontent\.com\/([^/]+\/[^/]+)\/([^/]+)\/([^?#]+)/.exec(
      ref
    );
    const hit = blob ?? raw;
    if (hit) {
      // A branch moves: a picture of this repository is pinned at the commit read now.
      const ref2 = hit[1].toLowerCase() === repo.toLowerCase() ? commit : hit[2];
      url = `${RAW}${hit[1]}/${ref2}/${hit[3]}`;
    } else if (!/^[a-z][a-z0-9+.-]*:|^\/\/|^#/i.test(ref)) {
      let path: string;
      try {
        path = decodeURIComponent(ref.split(/[?#]/)[0]);
      } catch {
        continue;
      }
      path = posix.normalize(path.startsWith("/") ? path.slice(1) : posix.join(dir, path));
      if (path.startsWith("..")) continue;
      url = `${RAW}${repo}/${commit}/${encodePath(path)}`;
    }
    if (url && /^https:\/\/raw\.githubusercontent\.com\/[A-Za-z0-9._~%/-]{1,600}$/.test(url))
      out.push(url);
  }
  return [...new Set(out)];
}

/** A picture that looks like a screen: wide enough, and shaped like a TV picture. */
function screenLike(data: Buffer): boolean {
  try {
    const info = imageInfo(data);
    const ratio = info.width / info.height;
    return info.width >= 960 && info.width <= 3840 && ratio >= 1.3 && ratio <= 2.4;
  } catch {
    return false;
  }
}

async function iconOf(
  repo: string,
  tag: string,
  files: Map<string, Buffer>,
  deps: PictureDeps
): Promise<Pick<Pictures, "icon" | "iconFrom">> {
  let tree: Json[];
  try {
    const answer = obj(
      await deps.get(
        `https://api.github.com/repos/${repo}/git/trees/${encodeURIComponent(tag)}?recursive=1`
      )
    );
    tree = (Array.isArray(answer.tree) ? answer.tree : []).map(obj);
  } catch {
    return { iconFrom: "none" };
  }
  const at = (path: string) => `${RAW}${repo}/${encodeURIComponent(tag)}/${encodePath(path)}`;
  const own = configIcon(files);
  const bytes = own ? files.get(own) : undefined;
  if (bytes && usableIcon(bytes)) {
    const id = gitBlobId(bytes);
    const item = tree.find((node) => node.type === "blob" && node.sha === id);
    if (typeof item?.path === "string") {
      const url = at(item.path);
      const served = await pinned(url, catalog.ICON_MAX_BYTES, deps);
      if (served && sha256(served) === sha256(bytes))
        return { icon: { url, sha256: sha256(bytes), size: bytes.length }, iconFrom: "package" };
    }
  }
  // The repository's own icon: the shortest path named icon or logo, first one that fits.
  const named = tree
    .filter(
      (node) =>
        node.type === "blob" &&
        typeof node.path === "string" &&
        /(^|\/)(app[-_]?)?(icon|logo)[^/]{0,40}\.png$/i.test(node.path) &&
        typeof node.size === "number" &&
        node.size <= catalog.ICON_MAX_BYTES
    )
    .map((node) => String(node.path))
    .sort((a, b) => a.length - b.length)
    .slice(0, 3);
  for (const path of named) {
    const data = await pinned(at(path), catalog.ICON_MAX_BYTES, deps);
    if (data && usableIcon(data))
      return {
        icon: { url: at(path), sha256: sha256(data), size: data.length },
        iconFrom: "repository"
      };
  }
  return { iconFrom: "none" };
}

async function screenshotsOf(
  repo: string,
  notes: string,
  deps: PictureDeps
): Promise<ScreenshotPin[]> {
  let readme = "";
  let dir = "";
  let commit: string;
  try {
    const commits = await deps.get(`https://api.github.com/repos/${repo}/commits?per_page=1`);
    commit = String(obj(Array.isArray(commits) ? commits[0] : undefined).sha);
    if (!/^[0-9a-f]{40}$/.test(commit)) return [];
    const file = obj(await deps.get(`https://api.github.com/repos/${repo}/readme`));
    if (typeof file.content === "string" && file.content.length <= (MAX_README * 4) / 3 + 1024) {
      readme = Buffer.from(file.content, "base64").toString("utf8");
      dir = posix.dirname(typeof file.path === "string" ? file.path : "README.md");
    }
  } catch {
    return [];
  }
  const addresses = [
    ...imageAddresses(readme, repo, commit, dir === "." ? "" : dir),
    ...imageAddresses(notes.slice(0, MAX_README), repo, commit, "")
  ].slice(0, MAX_REFERENCES);
  const shots: ScreenshotPin[] = [];
  const seen = new Set<string>();
  for (const url of addresses) {
    if (shots.length >= catalog.MAX_SCREENSHOTS) break;
    const data = await pinned(url, catalog.SCREENSHOT_MAX_BYTES, deps);
    if (!data || data.length > catalog.SCREENSHOT_MAX_BYTES || !screenLike(data)) continue;
    const hash = sha256(data);
    if (seen.has(hash)) continue;
    seen.add(hash);
    shots.push({ url, sha256: hash, size: data.length, by: "project" });
  }
  return shots;
}

/** The icon and the project's screenshots of a GitHub app, each pinned; what is missing is left out. */
export async function pictures(
  repo: string,
  latest: LatestRelease,
  files: Map<string, Buffer>,
  deps: PictureDeps
): Promise<Pictures> {
  const tag = latest.source.type === "npm" ? "" : latest.source.tag;
  return {
    ...(await iconOf(repo, tag, files, deps)),
    screenshots: await screenshotsOf(repo, latest.notes ?? "", deps)
  };
}
