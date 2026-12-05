// SPDX-License-Identifier: GPL-3.0-only
// Reads a package from a folder, a .wgt or .tgz file, or a TizenBrew module name (npm/ or gh/).

import { lstatSync, readFileSync } from "node:fs";
import {
  readPackageDir,
  httpJson,
  httpsFetch,
  type FetchBytes,
  type JsonGet
} from "@tizenshelf/catalog-tools";
import { parseModuleSpec, readTarGzChecked, zip } from "@tizenshelf/core";

export interface LoadDeps {
  get?: JsonGet;
  fetchBytes?: FetchBytes;
}

const MAX_PACKAGE_BYTES = 200 * 1024 * 1024;

/** The files of a package archive: a widget (zip) or a tarball. */
export async function readArchive(data: Buffer): Promise<Map<string, Buffer>> {
  if (data[0] !== 0x50 || data[1] !== 0x4b) return readTarGzChecked(data);
  await zip.checkArchive(data);
  const files = new Map<string, Buffer>();
  for (const item of zip.readZip(data)) {
    if (!item.directory) files.set(item.name, zip.inflateEntry(item));
  }
  return files;
}

export async function loadPackage(
  target: string,
  deps: LoadDeps = {}
): Promise<Map<string, Buffer>> {
  const fetchBytes = deps.fetchBytes ?? httpsFetch;
  if (/^(npm|gh|url)\//.test(target)) {
    const spec = parseModuleSpec(target);
    if (spec.type === "url")
      throw new Error("Give the folder, not its address: url/ modules are served from one");
    if (spec.type === "gh") {
      const ref = spec.ref ?? "HEAD";
      const url = `https://codeload.github.com/${spec.owner}/${spec.repo}/tar.gz/${ref}`;
      return readArchive(await fetchBytes(url, MAX_PACKAGE_BYTES));
    }
    const name = spec.name.replace(/\//g, "%2f");
    const meta = (await (deps.get ?? httpJson)(
      `https://registry.npmjs.org/${name}/${encodeURIComponent(spec.version ?? "latest")}`
    )) as { dist?: { tarball?: unknown } };
    const tarball = meta.dist?.tarball;
    if (typeof tarball !== "string") throw new Error("npm has no tarball for " + target);
    return readArchive(await fetchBytes(tarball, MAX_PACKAGE_BYTES));
  }
  if (lstatSync(target).isDirectory()) return readPackageDir(target);
  return readArchive(readFileSync(target));
}
