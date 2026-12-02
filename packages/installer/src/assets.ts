// What the installer carries: the store widget, Samsung's CA certificates and the font.
// Written for TizenShelf (GPL-3.0).

// Built as a single executable the files are assets of the executable; run from
// the repository (tests, development) they are read from the packages' folders.

import * as fs from "node:fs";
import * as path from "node:path";

export interface Assets {
  /** The unsigned store widget archive. */
  widget: Buffer;
  authorCa: string;
  distributorCa: string;
  /** The Overpass font as a data address, or null. */
  fontUrl: string | null;
}

export const ASSET_NAMES = ["widget", "author-ca", "distributor-ca", "font"] as const;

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
  let font = fromSea("font");
  if (!font) {
    try {
      font = fs.readFileSync(repoFile(["runtime", "fonts", "Overpass-latin.woff2"]));
    } catch {
      font = null;
    }
  }
  return {
    widget,
    authorCa,
    distributorCa,
    fontUrl: font ? "data:font/woff2;base64," + font.toString("base64") : null
  };
}
