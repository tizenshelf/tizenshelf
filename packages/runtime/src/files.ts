// SPDX-License-Identifier: GPL-3.0-only
// The bundled runtime as the packer wants it.

import * as fs from "fs";
import * as path from "path";
import type { RuntimeFiles } from "@tizenshelf/core";

const ASSETS = ["host.js", "start.css", "offer.js", "offer.css", "overpass.woff2"];

/**
 * Reads the files the bundle step wrote next to this one (dist/), or from
 * `dir` when the bundle was copied elsewhere (the store ships it in its widget).
 */
export function runtimeFiles(dir: string = __dirname): RuntimeFiles {
  const read = function (name: string): Buffer {
    return fs.readFileSync(path.join(dir, name));
  };
  const assets = new Map<string, Buffer>();
  ASSETS.forEach(function (name) {
    assets.set(name, read(name));
  });
  return {
    pageShim: read("shim.js"),
    serviceRuntime: read("service.js"),
    startScreen: read("start.html"),
    markPng: read("mark.png"),
    devLoader: fs.existsSync(path.join(dir, "dev-loader.js")) ? read("dev-loader.js") : undefined,
    assets
  };
}
