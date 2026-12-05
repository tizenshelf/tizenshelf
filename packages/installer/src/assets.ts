// SPDX-License-Identifier: GPL-3.0-only
// What the installer carries: the store widget and Samsung's CA certificates.

// Built as a single executable the files are assets of the executable; run from
// the repository (tests, development) they are read from the packages' folders.

import * as fs from "node:fs";
import * as path from "node:path";

export interface Assets {
  /** The unsigned store widget archive. */
  widget: Buffer;
  authorCa: string;
  distributorCa: string;
}

export const ASSET_NAMES = ["widget", "author-ca", "distributor-ca"] as const;

function seaAsset(name: string): Buffer | null {
  try {
    // node:sea exists from Node 22; before that, or outside an executable, there are no assets.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const sea = require("node:sea") as typeof import("node:sea");
    return sea.isSea() ? Buffer.from(sea.getRawAsset(name)) : null;
  } catch {
    return null;
  }
}

function repoFile(parts: string[]): string {
  // build/assets.js -> packages/installer/build -> packages
  return path.join(__dirname, "..", "..", ...parts);
}

export function loadAssets(env: NodeJS.ProcessEnv = process.env): Assets {
  const fromSea = (name: string): Buffer | null => seaAsset(name);
  const widget =
    fromSea("widget") ??
    fs.readFileSync(env.TIZENSHELF_WIDGET ?? repoFile(["store", "out", "tizenshelf-unsigned.bin"]));
  const authorCa = (
    fromSea("author-ca") ?? fs.readFileSync(repoFile(["core", "ca", "vd_tizen_dev_author_ca.cer"]))
  ).toString("utf8");
  const distributorCa = (
    fromSea("distributor-ca") ??
    fs.readFileSync(repoFile(["core", "ca", "vd_tizen_dev_partner2.crt"]))
  ).toString("utf8");
  return {
    widget,
    authorCa,
    distributorCa
  };
}
