// SPDX-License-Identifier: GPL-3.0-only
// Reads a package from a folder, a .wgt, .tpk or .tgz file, or a TizenBrew module name (npm/ or gh/).

import { readFileSync, statSync } from "node:fs";
import {
  readPackageDir,
  httpJson,
  httpsFetch,
  type FetchBytes,
  type JsonGet
} from "@tizenshelf/catalog-tools";
import { parseModuleSpec, readTarGzChecked, tpk, zip } from "@tizenshelf/core";
import { CliError } from "./flags.js";

export interface LoadDeps {
  get?: JsonGet;
  fetchBytes?: FetchBytes;
}

const MAX_PACKAGE_BYTES = 200 * 1024 * 1024;

/** A download from GitHub or npm that failed, in the terms of what was asked for. */
function sourceError(error: unknown, where: string, what: string): CliError {
  const status = /(?:HTTP|answered) (\d{3})$/.exec((error as Error).message)?.[1];
  if (status === "404") {
    return new CliError(
      `${where} has no ${what} (HTTP 404).`,
      "Check the name, or pass a folder instead."
    );
  }
  return new CliError(
    `${where} did not send ${what}${status ? ` (HTTP ${status})` : ""}.`,
    "Check the network connection and try again."
  );
}

async function fetchFrom<T>(where: string, what: string, call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    throw sourceError(error, where, what);
  }
}

/** The files of a package archive: a widget or a native app (zip), or a tarball. */
export async function readArchive(data: Buffer): Promise<Map<string, Buffer>> {
  if (data[0] !== 0x50 || data[1] !== 0x4b) return readTarGzChecked(data);
  await zip.checkArchive(data);
  const files = new Map<string, Buffer>();
  for (const item of zip.readZip(data)) {
    if (!item.directory) files.set(item.name, zip.inflateEntry(item));
  }
  // What the store does not install is refused here in the store's words.
  if (files.has(tpk.TPK_MANIFEST)) await tpk.openTpk(data);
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
      throw new CliError(
        "A url/ module is read from its folder, not from its address.",
        "Give the folder it is served from."
      );
    if (spec.type === "gh") {
      const ref = spec.ref ?? "HEAD";
      const url = `https://codeload.github.com/${spec.owner}/${spec.repo}/tar.gz/${ref}`;
      const what = `repository ${spec.owner}/${spec.repo}` + (spec.ref ? ` at ${spec.ref}` : "");
      return readArchive(await fetchFrom("GitHub", what, () => fetchBytes(url, MAX_PACKAGE_BYTES)));
    }
    const name = spec.name.replace(/\//g, "%2f");
    const what = `package ${spec.name}` + (spec.version ? ` at version ${spec.version}` : "");
    const meta = (await fetchFrom("npm", what, () =>
      (deps.get ?? httpJson)(
        `https://registry.npmjs.org/${name}/${encodeURIComponent(spec.version ?? "latest")}`
      )
    )) as { dist?: { tarball?: unknown } };
    const tarball = meta.dist?.tarball;
    if (typeof tarball !== "string") throw new CliError(`npm lists no file for ${what}.`);
    return readArchive(await fetchFrom("npm", what, () => fetchBytes(tarball, MAX_PACKAGE_BYTES)));
  }
  let isDirectory: boolean;
  try {
    isDirectory = statSync(target).isDirectory();
  } catch {
    throw new CliError(
      `There is no file or folder ${target}.`,
      "Check the path, or give npm/NAME or gh/OWNER/REPO."
    );
  }
  if (isDirectory) return readPackageDir(target);
  return readArchive(readFileSync(target));
}
