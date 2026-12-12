// SPDX-License-Identifier: GPL-3.0-only
// The catalog entry a package would get, as far as the package itself says.

import {
  attributeOf,
  configXml,
  parseXml,
  readModuleManifest,
  validateEntry,
  type CatalogEntry
} from "@tizenshelf/core";
import { scanPackage } from "./scan.js";

function slug(text: string): string {
  const base = text
    .replace(/^@[^/]*\//, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return base.length >= 3 ? base.slice(0, 40).replace(/-$/, "") : "app-" + base;
}

/**
 * The lowest Tizen version a widget's config.xml asks for (`required_version` on
 * tizen:application), as X.Y; undefined
 * when the package has no config.xml or says nothing the catalog can use.
 */
export function statedMinTizen(files: Map<string, Buffer>): string | undefined {
  const config = files.get("config.xml");
  if (!config) return undefined;
  // On tizen:application, under any prefix, as readConfigXml finds it.
  const application = parseXml(config.toString("utf8")).find(
    (element) => element.local === "application"
  );
  const stated = application && attributeOf(application, "required_version");
  return stated ? /^(\d{1,2}\.\d{1,2})(?:\.\d+)?$/.exec(stated.trim())?.[1] : undefined;
}

/**
 * An entry made from the package's own files: a TizenBrew module (package.json
 * with a packageType) or a widget (config.xml). The source, artifact and author
 * are placeholders; `submit` replaces them with what GitHub and npm say.
 */
export function draftEntry(files: Map<string, Buffer>, id?: string): CatalogEntry {
  const scan = scanPackage(files);
  let minTizen: string | undefined;
  const packageJson = files.get("package.json");
  const config = files.get("config.xml");
  let name: string;
  let kind: CatalogEntry["kind"];
  let fallbackId: string;
  let debugStart = false;
  if (packageJson?.toString("utf8").includes('"packageType"')) {
    const manifest = readModuleManifest(packageJson);
    name = manifest.appName;
    kind = `tizenbrew-${manifest.packageType}`;
    fallbackId = manifest.name;
    debugStart = manifest.packageType === "mods";
  } else if (config) {
    const read = configXml.readConfigXml(config.toString("utf8"));
    name = read.appName;
    kind = "wgt";
    fallbackId = read.appName;
    minTizen = statedMinTizen(files);
  } else {
    throw new Error(
      "Not an app: it has neither a package.json with a packageType nor a config.xml"
    );
  }
  return placeholderEntry({
    id: id ?? slug(fallbackId),
    name,
    summary: name,
    kind,
    // A widget declares what its config.xml asks for; a module declares nothing of its own.
    privileges: kind === "wgt" ? scan.privileges : [],
    // What the package declares; every address in its code is a reviewer's hint, not a declaration.
    hosts: scan.declaredHosts,
    ...(scan.effects.length ? { effects: scan.effects } : {}),
    debugStart,
    ...(minTizen ? { minTizen } : {})
  });
}

/** A valid entry whose source, artifact and author say nothing yet. */
export function placeholderEntry(fields: Partial<CatalogEntry> & { id: string }): CatalogEntry {
  return validateEntry({
    name: fields.id,
    summary: fields.id,
    category: "tools",
    kind: "wgt",
    source: {
      type: "github-release",
      repo: "local/draft",
      ownerId: 1,
      tag: "v0",
      asset: "draft.wgt"
    },
    artifact: { url: "https://example.invalid/draft", sha256: "0".repeat(64), size: 1 },
    author: { name: "unknown", confirmed: false },
    badge: "community",
    privileges: [],
    hosts: [],
    minTizen: "3.0",
    debugStart: false,
    rollout: { approvedBy: "human", mergedAt: new Date().toISOString() },
    ...fields
  });
}
