// SPDX-License-Identifier: GPL-3.0-only
// Packs a development app: a boot page and the dev loader, with the module's files on a PC.

// A dev app carries no module files. Its start page loads tizenshelf/dev-loader.js, which opens
// the module's page from the developer's computer, so a change there needs no reinstall. The
// app has its own id range (TsDev and five more characters), a DEV tile name, no service, and it
// may go anywhere on the network because the dev server's address is not known when it is made.

import { fromString } from "./buffers";
import { buildConfigXml } from "./config-xml";
import { codedError } from "./errors";
import { packageIdFor, widgetVersionFor } from "./package-id";
import type { RuntimeFiles } from "./packer";

export interface DevPackInput {
  /** The dev app's id: lowercase letters, digits and hyphens. */
  id: string;
  name: string;
  /** The module's own version, shown on the start screen. */
  version: string;
  /** The module's start page, relative to the module folder ("index.html"). */
  appPath: string;
  keys?: string[];
  /** `http://<pc-ip>:<port>`: where the dev server listens. */
  devUrl: string;
  counter: number;
  runtime: RuntimeFiles;
}

export const DEV_URL = /^http:\/\/(\d{1,3}\.){3}\d{1,3}:\d{2,5}$/;
const DEV_ID = /^[a-z0-9][a-z0-9-]{1,34}[a-z0-9]$/;
const DEV_PRIVILEGES = [
  "http://tizen.org/privilege/internet",
  "http://tizen.org/privilege/tv.inputdevice"
];

/** "TsDev" and five base32 characters of the id's hash: ten characters, a range of its own. */
export function devPackageIdFor(id: string): string {
  return "TsDev" + packageIdFor(id).slice(2, 7);
}

function escape(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function checkedPath(path: string): string {
  const bad =
    path === "" ||
    path.startsWith("/") ||
    path.includes("\\") ||
    path.split("/").some(function (part) {
      return part === "" || part === "." || part === "..";
    });
  if (bad) throw codedError("PACK_INVALID", "The module's start page leaves the module folder");
  return path;
}

export function packDevModule(input: DevPackInput): Map<string, Buffer> {
  if (!DEV_ID.test(input.id)) throw codedError("PACK_INVALID", "A dev app id is 3 to 36 letters");
  if (!DEV_URL.test(input.devUrl)) {
    throw codedError("PACK_INVALID", "The dev server address must be http://<ip>:<port>");
  }
  if (!input.runtime.devLoader) {
    throw codedError("PACK_INVALID", "This runtime has no dev loader");
  }
  const appPath = checkedPath(input.appPath);
  const packageId = devPackageIdFor(input.id);
  const name = "DEV " + input.name;
  const config = buildConfigXml({
    packageId,
    appName: name,
    version: widgetVersionFor(input.counter),
    widgetId: "https://tizenshelf.invalid/dev/" + packageId,
    contentSrc: "index.html",
    icon: "tizenshelf/mark.png",
    privileges: DEV_PRIVILEGES,
    accessOrigins: ["*"],
    allowNavigation: ["*"]
  });
  const attrs: Record<string, string> = {
    package: packageId,
    name: name,
    version: input.version,
    "dev-url": input.devUrl,
    "app-path": encodeURI(appPath)
  };
  if (input.keys?.length) attrs.keys = input.keys.join(",");
  const attributes = Object.keys(attrs)
    .map(function (key) {
      return "data-" + key + '="' + escape(attrs[key]) + '"';
    })
    .join(" ");
  const page = function (prefix: string): Buffer {
    return fromString(
      input.runtime.startScreen
        .toString("utf8")
        .replace(/\{\{o\}\}shim\.js/g, function () {
          return prefix + "dev-loader.js";
        })
        .replace(/\{\{o\}\}/g, function () {
          return prefix;
        })
        .replace(/\{\{name\}\}/g, function () {
          return escape(name);
        })
        .replace(/\{\{attrs\}\}/g, function () {
          return attributes;
        })
    );
  };
  const out = new Map<string, Buffer>();
  out.set("config.xml", fromString(config));
  out.set("index.html", page("tizenshelf/"));
  out.set("tizenshelf/start.html", page(""));
  out.set("tizenshelf/dev-loader.js", input.runtime.devLoader);
  out.set("tizenshelf/mark.png", input.runtime.markPng);
  (input.runtime.assets || new Map<string, Buffer>()).forEach(function (data, file) {
    out.set("tizenshelf/" + file, data);
  });
  out.set(
    "tizenshelf/app.json",
    fromString(
      JSON.stringify({ entryId: "dev-" + input.id, packageId: packageId, kind: "dev", dev: true }) +
        "\n"
    )
  );
  return out;
}
