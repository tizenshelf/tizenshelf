// SPDX-License-Identifier: GPL-3.0-only
// Builds the file list of a signed-ready widget from a TizenBrew module or a catalog widget.

// packModule turns a module (app, site modification or service) into an app with
// its own tile: a boot page, the page shim, the service runtime and the module's
// own files under module/. repackWgt keeps a catalog widget as it is, gives it
// the store's id and version, trims its privileges and access to what the
// catalog entry declares, and loads the update-notice shim into the page it starts on.
// The result is a Map of file names to bytes for writeZip and signCheckedWgt.

import * as crypto from "crypto";
import { entryVersion, isPublicPrivilege, type CatalogEntry } from "./catalog";
import { fromString } from "./buffers";
import { REPACK_PRIVILEGES, RUNTIME_PRIVILEGES } from "./privileges";
import {
  buildConfigXml,
  checkOnlyManifest,
  readConfigXml,
  storeMetadata,
  TRIAL_KEY,
  unknownParts,
  VERSION_KEY
} from "./config-xml";
import { codedError } from "./errors";
import { readModuleManifest, type ModuleManifest } from "./module-source";
import { packageIdFor, widgetVersionFor } from "./package-id";
import { plainTile } from "./plain-tile";
import { attributeOf, parseXml, type XmlElement } from "./xml";
import { letterTileBackground } from "./letter-tile";
import { readPng, startColours } from "./start-colours";
import { htmlEscape, startBackground, startColour, startMarkup } from "./start-markup";

export interface RuntimeFiles {
  /** The page shim, bundled (shim.js). */
  pageShim: Buffer;
  /** The service runtime, bundled (becomes service/service.js). */
  serviceRuntime: Buffer;
  /** The start screen template: {{o}} (path to the tizenshelf folder), {{name}} and {{attrs}}. */
  startScreen: Buffer;
  markPng: Buffer;
  /** The dev loader (dev-loader.js); only apps packed by packDevModule carry it. */
  devLoader?: Buffer;
  /** More files for the tizenshelf folder: the style sheets and the font. */
  assets?: Map<string, Buffer>;
}

/**
 * sha256 over every runtime file, each with its name and length: an app packed with other
 * runtime files has another hash, so the store knows to pack it again.
 */
export function runtimeHash(runtime: RuntimeFiles): string {
  const files = new Map<string, Buffer>([
    ["shim.js", runtime.pageShim],
    ["service.js", runtime.serviceRuntime],
    ["start.html", runtime.startScreen],
    ["mark.png", runtime.markPng]
  ]);
  if (runtime.devLoader) files.set("dev-loader.js", runtime.devLoader);
  (runtime.assets ?? new Map<string, Buffer>()).forEach(function (data, name) {
    files.set("assets/" + name, data);
  });
  const digest = crypto.createHash("sha256");
  files.forEach(function (data, name) {
    digest.update(name + "\0" + String(data.length) + "\0").update(data);
  });
  return digest.digest("hex");
}

export interface PackInput {
  entry: CatalogEntry;
  files: Map<string, Buffer>;
  /** The store's install counter for this app, from 1. */
  counter: number;
  /** The package id, when it is not the entry's own (an app that is only tried). */
  packageId?: string;
  /**
   * Only tried, not from the catalog: its versions stay below 1.0.0 (widgetVersionFor), and this
   * says where it is from (TRIAL_KEY).
   */
  trial?: string;
  runtime: RuntimeFiles;
  /** The app's own icon (a PNG the store checked against the entry's pin) for its home-screen tile. */
  icon?: Buffer;
  /** Without an icon: the drawing of its letter tile, for the TV's list (else its plain colours). */
  tile?: Buffer;
}

const KIND_TO_TYPE: Record<string, string> = {
  "tizenbrew-app": "app",
  "tizenbrew-mods": "mods",
  "tizenbrew-service": "service"
};

function invalid(message: string): Error {
  return codedError("PACK_INVALID", message);
}

// A path a module names must stay inside the package and exist in it.
function modulePath(files: Map<string, Buffer>, value: string | undefined, what: string): string {
  /* c8 ignore next -- readModuleManifest already refuses a module without the field its type needs */
  if (value === undefined) throw invalid(`The module has no ${what}`);
  const path = value.replace(/^\.\//, "");
  const segments = path.split("/");
  const bad =
    path === "" ||
    path.startsWith("/") ||
    path.includes("\\") ||
    path.includes("\0") ||
    /^[A-Za-z]:/.test(path) ||
    segments.some(function (segment) {
      return segment === "" || segment === "." || segment === "..";
    });
  if (bad) throw invalid(`The module's ${what} leaves the package: ${value.slice(0, 80)}`);
  if (!files.has(path)) throw invalid(`The module's ${what} is not in the package: ${path}`);
  return path;
}

// Array#includes is missing on Node 4.
function contains(list: string[], value: string): boolean {
  return list.some(function (item) {
    return item === value;
  });
}

function isDnsName(host: string): boolean {
  return /^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*$/.test(host);
}

function hostOrigins(hosts: string[]): string[] {
  const origins: string[] = [];
  hosts.forEach(function (host) {
    const origin = host === "*" ? "*" : isDnsName(host) ? "https://" + host : "";
    if (origin && !contains(origins, origin)) origins.push(origin);
  });
  return origins;
}

function union(first: string[], second: string[]): string[] {
  return first.concat(
    second.filter(function (value) {
      return !contains(first, value);
    })
  );
}

function fill(
  template: Buffer,
  prefix: string,
  name: string,
  attrs: Record<string, string>
): Buffer {
  const icon = attrs.icon ? prefix + "icon.png" : "";
  const attributes = Object.keys(attrs)
    .map(function (key) {
      return `data-${key}="${htmlEscape(attrs[key])}"`;
    })
    .join(" ");
  // Function replacers: a "$&" or "$`" in a module's own text must stay text.
  return fromString(
    template
      .toString("utf8")
      .replace(/\{\{o\}\}/g, () => prefix)
      .replace(/\{\{name\}\}/g, () => htmlEscape(name))
      .replace(/\{\{start\}\}/g, () => startMarkup(name, icon))
      .replace(/\{\{attrs\}\}/g, () => attributes)
  );
}

function addRuntimeFiles(out: Map<string, Buffer>, runtime: RuntimeFiles): void {
  out.set("tizenshelf/shim.js", runtime.pageShim);
  out.set("tizenshelf/mark.png", runtime.markPng);
  (runtime.assets ?? new Map<string, Buffer>()).forEach(function (data, name) {
    out.set("tizenshelf/" + name, data);
  });
}

// The app's own colours of the start screen, for the first picture: a rule in the file, as a module's
// policy may refuse a style in the page.
function startStyle(css: Buffer, entryId: string, colours: string, icon: boolean): Buffer {
  const background = startBackground(colours);
  // A TV shows a page's plain colour while it still draws the page's first picture, and black when
  // the page has none: Tizen 9 did for 0.2 s of each start, under a screen that is all one layer.
  const rules =
    "html{background:" +
    startColour(colours) +
    "}\n" +
    (background ? "#os-start{background:" + background + "}\n" : "") +
    (icon ? "" : "#os-start .icon{background-image:" + letterTileBackground(entryId) + "}\n");
  return Buffer.concat([css, fromString(rules)]);
}

function shimAttributes(
  entry: CatalogEntry,
  manifest: ModuleManifest,
  packageId: string,
  appPath: string | undefined,
  main: string | undefined
): Record<string, string> {
  const attrs: Record<string, string> = {
    mode: manifest.packageType,
    package: packageId,
    entry: entry.id,
    name: entry.name,
    version: manifest.version
  };
  if (appPath !== undefined) attrs["app-path"] = "module/" + encodeURI(appPath);
  if (manifest.websiteURL !== undefined) attrs.website = manifest.websiteURL;
  if (main !== undefined) attrs.main = "module/" + encodeURI(main);
  if (manifest.evaluateScriptOnDocumentStart) attrs["document-start"] = "1";
  if (manifest.keys?.length) attrs.keys = manifest.keys.join(",");
  return attrs;
}

// The TV sets a package's policy late, on the page it then finds, which may already be the website's
// (Tizen 5.0: its scripts refused, a black screen). Without one here it is the TV's own, which allows no
// inline script and no data address. The website's own policy holds as well.
const SITE_POLICY = "default-src * data: blob: 'unsafe-inline' 'unsafe-eval'";

// The page can start the service by either of two ids (runtime shim.ts, chooseService), unless it
// runs the module's own service for as long as the TV lets it: two of those would run at once.
function otherServices(packageId: string, isMods: boolean, serviceFile?: string): string[] {
  return isMods || serviceFile === undefined ? [packageId + ".Svc2"] : [];
}

/** Packs a TizenBrew module (app, mods or service) as a widget of its own. */
export function packModule(input: PackInput): Map<string, Buffer> {
  const { entry, files, runtime } = input;
  const packageJson = files.get("package.json");
  if (!packageJson) throw invalid("The module has no package.json");
  const manifest = readModuleManifest(packageJson);
  if (KIND_TO_TYPE[entry.kind] !== manifest.packageType) {
    throw invalid(
      `The entry says ${entry.kind} but the module is a ${manifest.packageType} module`
    );
  }
  const appPath =
    manifest.packageType === "app" ? modulePath(files, manifest.appPath, "appPath") : undefined;
  const main =
    manifest.packageType === "mods" ? modulePath(files, manifest.main, "main") : undefined;
  const serviceFile =
    manifest.serviceFile === undefined
      ? undefined
      : modulePath(files, manifest.serviceFile, "serviceFile");

  const packageId = input.packageId ?? packageIdFor(entry.id);
  const origins = hostOrigins(entry.hosts);
  const isMods = manifest.packageType === "mods";
  // A site modification's script is injected over DevTools; without the relaunch the site would run
  // bare.
  if (isMods && !entry.debugStart) {
    throw invalid(
      "A site modification needs debugStart: without it the module's script never runs"
    );
  }
  // A site modification may go wherever its site goes: the known limit of the format.
  const access = isMods ? union(origins, ["*"]) : origins;
  const sources = ["'self'"].concat(origins).join(" ");
  const colours = startColours(input.icon ? readPng(input.icon) : null);
  const more = otherServices(packageId, isMods, serviceFile);
  const config = buildConfigXml({
    packageId,
    appName: entry.name,
    version: widgetVersionFor(input.counter, input.trial !== undefined),
    catalogVersion: entryVersion(entry),
    trial: input.trial,
    widgetId: "https://tizenshelf.invalid/app/" + packageId,
    contentSrc: "index.html",
    icon: input.icon ? "tizenshelf/icon.png" : "tizenshelf/tile.png",
    privileges: union(entry.privileges.filter(isPublicPrivilege), RUNTIME_PRIVILEGES),
    accessOrigins: access,
    allowNavigation: access,
    csp: isMods
      ? SITE_POLICY
      : manifest.packageType === "app"
        ? `default-src ${sources}; script-src ${sources}`
        : undefined,
    service: {
      more: more,
      src: "service/service.js",
      name: entry.name + " service"
    }
  });

  const out = new Map<string, Buffer>();
  out.set("config.xml", fromString(config));
  const attrs = shimAttributes(entry, manifest, packageId, appPath, main);
  more.forEach(function (id) {
    attrs["other-service"] = id;
  });
  if (input.icon) attrs.icon = "tizenshelf/icon.png";
  if (colours) attrs.colours = colours.join(",");
  out.set("index.html", fill(runtime.startScreen, "tizenshelf/", entry.name, attrs));
  out.set("tizenshelf/start.html", fill(runtime.startScreen, "", entry.name, attrs));
  addRuntimeFiles(out, runtime);
  const css = out.get("tizenshelf/start.css");
  if (css)
    out.set(
      "tizenshelf/start.css",
      startStyle(css, entry.id, attrs.colours || "", input.icon !== undefined)
    );
  if (input.icon) out.set("tizenshelf/icon.png", input.icon);
  else out.set("tizenshelf/tile.png", input.tile ?? plainTile(entry.id));
  out.set(
    "tizenshelf/app.json",
    fromString(
      JSON.stringify(
        {
          entryId: entry.id,
          packageId,
          kind: entry.kind,
          appName: manifest.appName,
          appPath: appPath === undefined ? null : "module/" + appPath,
          websiteURL: manifest.websiteURL ?? null,
          main: main === undefined ? null : "module/" + main,
          serviceFile: serviceFile === undefined ? null : "module/" + serviceFile,
          evaluateScriptOnDocumentStart: manifest.evaluateScriptOnDocumentStart === true,
          keys: manifest.keys ?? [],
          hosts: entry.hosts,
          debugStart: entry.debugStart,
          moduleVersion: manifest.version
        },
        null,
        2
      ) + "\n"
    )
  );
  out.set("service/service.js", runtime.serviceRuntime);
  files.forEach(function (data, name) {
    out.set("module/" + name, data);
  });
  return out;
}

function isSignatureFile(name: string): boolean {
  return name === "author-signature.xml" || /^signature\d+\.xml$/.test(name);
}

// Elements the repack takes away whatever their prefix: it declares its own privileges and
// access, and an app may not hook other apps' launches (app-control).
const STRIPPED = ["privilege", "access", "allow-navigation", "app-control"];
// Any of these puts a widget in the TV's policy mode. Without a policy of its own, that mode
// refuses inline scripts and styles, so the repack keeps the mode the author chose.
const POLICY_MODE = [
  "allow-navigation",
  "content-security-policy",
  "content-security-policy-report-only"
];
// Samsung metadata that starts the app in the background before anyone opens it.
const BACKGROUND_METADATA = /prelaunch|preview/i;

// What an entry's `background` keeps of what the repack strips.
function stripped(element: XmlElement, keep: string[]): boolean {
  if (element.local === "app-control") return !contains(keep, "app-control");
  if (contains(STRIPPED, element.local)) return true;
  const key = String(attributeOf(element, "key"));
  if (key === VERSION_KEY || key === TRIAL_KEY) return true;
  if (element.local !== "metadata" || !BACKGROUND_METADATA.test(key)) return false;
  return !contains(keep, /preview/i.test(key) ? "preview" : "prelaunch");
}
const WEB_SERVICE = "http://tizen.org/feature/web.service";

interface Edit {
  start: number;
  end: number;
  text: string;
}

// Applies edits that do not overlap, from the last one back.
function edited(text: string, edits: Edit[]): string {
  const pieces: string[] = [];
  let rest = text.length;
  edits
    .sort(function (a, b) {
      return b.start - a.start;
    })
    .forEach(function (edit) {
      pieces.push(text.slice(edit.end, rest), edit.text);
      rest = edit.start;
    });
  pieces.push(text.slice(0, rest));
  return pieces.reverse().join("");
}

function named(elements: XmlElement[], local: string): XmlElement[] {
  return elements.filter(function (element) {
    return element.local === local;
  });
}

function isNamespace(name: string): boolean {
  return /^xmlns(?::|$)/.test(name);
}

function rewriteConfig(
  text: string,
  entry: CatalogEntry,
  packageId: string,
  version: string,
  trial?: string
): string {
  // Exactly one application element under any prefix, read the way the TV reads it.
  const old = readConfigXml(text).packageId;
  const keep: string[] = entry.background ?? [];
  const original = parseXml(text);
  const policyMode = original.some(function (element) {
    return contains(POLICY_MODE, element.local);
  });
  // Every privilege, access, allow-navigation and app-control element goes, with what it holds,
  // and so does prelaunch or preview metadata, unless the entry's `background` keeps them. What
  // the store does not know goes too, and the author's names: the tile says what the store says.
  const removals: Edit[] = [];
  let removedUntil = -1;
  original
    .filter(function (element) {
      return stripped(element, keep) || (element.parent === 0 && element.local === "name");
    })
    .map(function (element) {
      return { start: element.start, end: element.end };
    })
    .concat(unknownParts(original))
    .sort(function (a, b) {
      return a.start - b.start;
    })
    .forEach(function (part) {
      if (part.start < removedUntil) return;
      removals.push({ start: part.start, end: part.end, text: "" });
      removedUntil = part.end;
    });
  let xml = edited(text, removals);

  // The widget gets the store's id and version, and the package and every id
  // under it (application, services) move to the new id. Each rewritten
  // attribute is written again in double quotes.
  const elements = parseXml(xml);
  const root = elements[0];
  const edits: Edit[] = [];
  const widgetValues: Record<string, string> = {
    id: "https://tizenshelf.invalid/app/" + packageId,
    version: version
  };
  Object.keys(widgetValues).forEach(function (name) {
    if (attributeOf(root, name) === undefined) {
      const at = root.start + 1 + root.name.length;
      edits.push({ start: at, end: at, text: ` ${name}="${htmlEscape(widgetValues[name])}"` });
    }
  });
  elements.forEach(function (element, index) {
    element.attributes.forEach(function (attribute) {
      if (isNamespace(attribute.name)) return;
      let value = attribute.value;
      if (index === 0 && Object.prototype.hasOwnProperty.call(widgetValues, attribute.local)) {
        value = widgetValues[attribute.local];
      } else if (attribute.local === "package") {
        if (value !== old) throw invalid("A package attribute names another package: " + value);
        value = packageId;
      } else if (value.startsWith(old + ".")) {
        value = packageId + value.slice(old.length);
      } else if (
        (attribute.local === "on-boot" || attribute.local === "auto-restart") &&
        !contains(keep, "service-start")
      ) {
        // No service starts with the TV or keeps itself running.
        value = "false";
      } else {
        return;
      }
      edits.push({
        start: attribute.start,
        end: attribute.end,
        text: `${attribute.name}="${htmlEscape(value)}"`
      });
    });
  });

  const allowed = union(entry.privileges.filter(isPublicPrivilege), REPACK_PRIVILEGES);
  const origins = hostOrigins(entry.hosts);
  const catalogVersion = entryVersion(entry);
  const added = allowed
    .map(function (name) {
      return `  <tizen:privilege name="${htmlEscape(name)}"/>\n`;
    })
    .concat(
      `  <name>${htmlEscape(entry.name)}</name>\n`,
      storeMetadata(catalogVersion, trial).map(function (line) {
        return line + "\n";
      }),
      origins.map(function (origin) {
        return `  <access origin="${htmlEscape(origin)}" subdomains="true"/>\n`;
      })
    );
  if (policyMode) {
    added.push(
      `  <tizen:allow-navigation>${htmlEscape(origins.join(" "))}</tizen:allow-navigation>\n`
    );
  }
  // The notice service: ours, notice-only, next to whatever services the widget has. Two ids, of
  // which the page starts one (runtime shim.ts, chooseService).
  const hasWebService = named(elements, "feature").some(function (feature) {
    return attributeOf(feature, "name") === WEB_SERVICE;
  });
  if (!hasWebService) added.push(`  <feature name="${WEB_SERVICE}"/>\n`);
  ["TsNotice", "TsNotice2"].forEach(function (name) {
    added.push(
      `  <tizen:service id="${packageId}.${name}" type="ui" auto-restart="false" on-boot="false">\n` +
        '    <tizen:content src="tizenshelf-service/service.js"/>\n' +
        `    <tizen:name>${htmlEscape(entry.name)} notices</tizen:name>\n` +
        '    <tizen:category name="http://tizen.org/category/service"/>\n' +
        "  </tizen:service>\n"
    );
  });
  edits.push({ start: root.closeStart, end: root.closeStart, text: added.join("") });
  xml = edited(xml, edits);
  checkRewritten(xml, packageId, catalogVersion, allowed, origins, policyMode);
  return xml;
}

// The rewritten config, read again, must hold the store's package everywhere
// and exactly the version, privileges and origins the packer wrote, nothing else.
function checkRewritten(
  xml: string,
  packageId: string,
  catalogVersion: string,
  allowed: string[],
  origins: string[],
  policyMode: boolean
): void {
  const elements = parseXml(xml);
  const values = function (local: string, attribute: string): string[] {
    return named(elements, local).map(function (element) {
      /* c8 ignore next -- every privilege and access element here was written by the packer, attribute included */
      return attributeOf(element, attribute) ?? "";
    });
  };
  const same = function (found: string[], expected: string[]): boolean {
    return found.slice().sort().join("\n") === expected.slice().sort().join("\n");
  };
  const versions = elements
    .filter(function (element) {
      return attributeOf(element, "key") === VERSION_KEY;
    })
    .map(function (element) {
      return attributeOf(element, "value") ?? "";
    });
  const navigation = named(elements, "allow-navigation").map(function (element) {
    return element.text;
  });
  const foreignIds = elements.some(function (element, index) {
    const id = attributeOf(element, "id");
    return index > 0 && id !== undefined && !id.startsWith(packageId + ".");
  });
  const foreignPackage = elements.some(function (element) {
    const value = attributeOf(element, "package");
    return value !== undefined && value !== packageId;
  });
  if (
    named(elements, "application").length !== 1 ||
    foreignIds ||
    foreignPackage ||
    !same(versions, [catalogVersion]) ||
    !same(values("privilege", "name"), allowed) ||
    !same(values("access", "origin"), origins) ||
    !same(navigation, policyMode ? [origins.join(" ")] : [])
  ) {
    throw invalid("The rewritten config.xml still names another package or undeclared access");
  }
}

function relativeToRoot(path: string): string {
  const depth = path.split("/").length - 1;
  let prefix = "";
  for (let i = 0; i < depth; i += 1) prefix += "../";
  return prefix;
}

interface Tag {
  text: string;
  end: number;
}

// The tags of that name in a page, "<" to ">". A search for more than a tag's start reads a page
// made for it again and again, for minutes: each character is read once here.
function tagsOf(html: string, name: string): Tag[] {
  const tags: Tag[] = [];
  const start = new RegExp("<" + name + "(?=[\\s>])", "gi");
  for (let found = start.exec(html); found; found = start.exec(html)) {
    const end = html.indexOf(">", found.index) + 1;
    if (end === 0) break;
    tags.push({ text: html.slice(found.index, end), end: end });
    start.lastIndex = end;
  }
  return tags;
}

// A start page that only sends the TV on to another page of the widget: that page, where the app
// stays, gets the shim.
function landingPage(files: Map<string, Buffer>, start: string): string {
  const refresh = tagsOf(String(files.get(start)), "meta")
    .filter(function (tag) {
      return /http-equiv=["']?refresh/i.test(tag.text);
    })
    .map(function (tag) {
      return /url=([^"'>\s]+)/i.exec(tag.text);
    })
    .find(function (url) {
      return url !== null;
    });
  const target = refresh ? start.replace(/[^/]*$/, "") + refresh[1] : start;
  return files.has(target) && /\.html?$/i.test(target) ? target : start;
}

// Where the shim goes in a page: before every script of the app's, so that it can keep a key from
// them; after the page's charset, which must be near the top.
function shimPlace(html: string): number {
  const head = tagsOf(html, "head")[0] as Tag | undefined;
  if (!head) {
    const pieces = html.split(/<\/body>/i);
    const last = pieces.length > 1 ? pieces[pieces.length - 1] + "</body>" : "";
    return html.length - last.length;
  }
  const script = html.slice(head.end).search(/<script\b/i);
  const before = html.slice(head.end, script < 0 ? undefined : head.end + script);
  const charset = tagsOf(before, "meta").find(function (tag) {
    return /charset/i.test(tag.text);
  });
  return head.end + (charset ? charset.end : 0);
}

/** Repacks a catalog widget: its files, the store's id and version, declared privileges only, and the notice shim. */
export function repackWgt(input: PackInput): Map<string, Buffer> {
  const { entry, files, runtime } = input;
  const configBytes = files.get("config.xml");
  if (!configBytes) throw invalid("The widget has no config.xml");
  checkOnlyManifest(Array.from(files.keys()));
  files.forEach(function (_data, name) {
    if (/^tizenshelf(?:-service)?(?:\/|$)/i.test(name))
      throw invalid("The widget has a file where the store puts its own: " + name.slice(0, 80));
  });
  const packageId = input.packageId ?? packageIdFor(entry.id);
  const version = widgetVersionFor(input.counter, input.trial !== undefined);
  const configText = configBytes.toString("utf8");
  let config: string;
  try {
    config = rewriteConfig(configText, entry, packageId, version, input.trial);
  } catch (error) {
    throw invalid("The widget's config.xml cannot be rewritten: " + (error as Error).message);
  }
  const content = parseXml(config).find(function (element) {
    return element.parent === 0 && element.local === "content";
  });
  const declared = (content && attributeOf(content, "src")) || "index.html";
  if (!files.has(declared) || !/\.html?$/i.test(declared))
    throw invalid("The widget's start page is not in the package: " + declared);
  const start = landingPage(files, declared);
  const icon = parseXml(config).find(function (element) {
    return element.parent === 0 && element.local === "icon";
  });
  const iconFile = icon && attributeOf(icon, "src");
  const original = readConfigXml(configText);
  const attrs: Record<string, string> = {
    mode: "notice",
    package: packageId,
    service: `${packageId}.TsNotice`,
    "other-service": `${packageId}.TsNotice2`,
    name: entry.name,
    version: original.version,
    // The id the widget's own scripts know: the shim maps it to the store's id when they launch.
    "old-package": original.packageId
  };
  if (iconFile && files.has(iconFile)) attrs.icon = relativeToRoot(start) + encodeURI(iconFile);
  const tag = `<script src="${relativeToRoot(start)}tizenshelf/shim.js" ${Object.keys(attrs)
    .map(function (key) {
      return `data-${key}="${htmlEscape(attrs[key])}"`;
    })
    .join(" ")}></script>`;
  const html = String(files.get(start));
  const at = shimPlace(html);
  const patched = html.slice(0, at) + tag + "\n" + html.slice(at);

  const out = new Map<string, Buffer>();
  out.set("config.xml", fromString(config));
  files.forEach(function (data, name) {
    if (name !== "config.xml" && !isSignatureFile(name))
      out.set(name, name === start ? fromString(patched) : data);
  });
  addRuntimeFiles(out, runtime);
  // The notice service runs the same runtime, which reads the notice file for the page.
  out.set("tizenshelf-service/service.js", runtime.serviceRuntime);
  out.set(
    "tizenshelf/app.json",
    fromString(
      JSON.stringify(
        {
          entryId: entry.id,
          packageId,
          kind: "wgt",
          appName: entry.name,
          appPath: null,
          websiteURL: null,
          main: null,
          serviceFile: null,
          evaluateScriptOnDocumentStart: false,
          keys: [],
          hosts: entry.hosts,
          debugStart: false,
          moduleVersion: "",
          startPage: declared
        },
        null,
        2
      ) + "\n"
    )
  );
  return out;
}
