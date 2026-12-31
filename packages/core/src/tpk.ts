// SPDX-License-Identifier: GPL-3.0-only
// Reads a native app (.tpk: .NET, C, C++ or Flutter) and refuses what the store does not install.
// Nothing in such an app is rewritten, so what its manifest asks for is what the TV gives it: an
// element that is not known here refuses the app. The store and the catalog's tools both read a
// .tpk through this file.

import {
  contains,
  isNativePrivilege,
  NATIVE_TIZEN,
  TPK_PACKAGE,
  type CatalogEntry,
  type Effect
} from "./catalog";
import { codedError } from "./errors";
import { PACKED_APP_ID } from "./package-id";
import { attributeOf, parseXml, type XmlElement } from "./xml";
import { checkArchive, inflateEntry, readZip, type ZipEntry } from "./zip";

export const TPK_MANIFEST = "tizen-manifest.xml";

/** What a manifest says of its app. */
export interface TpkManifest {
  packageId: string;
  /** What the TV launches and reports: the package id, or a name after it. */
  appId: string;
  /** x.y.z, as the TV reports it. */
  version: string;
  /** The label without a language. */
  appName: string;
  /** The oldest Tizen that the app runs on, such as "7.0": never below NATIVE_TIZEN. */
  minTizen: string;
  /** Full URIs, sorted. */
  privileges: string[];
  /** The file in bin/ that it starts, and whether that is a .NET one. */
  exec: string;
  dotnet: boolean;
  /** Whether it asks the TV to let it run on after the person leaves it. */
  keepsRunning: boolean;
}

export interface TpkFacts extends TpkManifest {
  /** The files of machine code, which a scan can check only in part. */
  machineCode: string[];
}

const APP_NAME = /^(\.[A-Za-z0-9_-]+)*$/;
const VERSION = /^(\d{1,3})\.(\d{1,3})\.(\d{1,5})$/;
/**
 * The Tizen versions of Samsung's TVs that `api-version` may name. It is read as the platform's
 * version: a manifest for the framework `tizen10.0`, which the table in
 * https://github.com/Samsung/TizenFX#branches gives to Tizen 7.0, says "7.0".
 */
const TIZEN = ["3.0", "4.0", "5.0", "5.5", "6.0", "6.5", "7.0", "8.0", "9.0", "10.0"];
/** How a manifest names .NET, C and C++; Flutter builds one of the first and the last. */
const TYPES = ["dotnet", "capp", "c++app"];

/** The elements that a manifest may have, by the element that holds them. */
const KNOWN: Record<string, string[] | undefined> = {
  // The last three only stand empty in the manifests that Samsung's tools write.
  manifest: [
    "profile",
    "label",
    "description",
    "author",
    "feature",
    "ui-application",
    "privileges",
    "shortcut-list",
    "dependencies",
    "provides-appdefined-privileges"
  ],
  "ui-application": ["label", "icon", "metadata", "splash-screens", "background-category"],
  "splash-screens": ["splash-screen"],
  privileges: ["privilege"]
};
/** The values of background-category that any app may use. */
const BACKGROUND_CATEGORIES = [
  "media",
  "download",
  "background-network",
  "location",
  "sensor",
  "iot-communication"
];
/** Samsung's own word for the same on a TV. */
const RUNS_ON_METADATA = /background\.execution/i;
/** Metadata that starts an app before anyone opens it (packer.ts takes it out of a widget). */
const BACKGROUND_METADATA = /prelaunch|preview/i;
const SAMSUNGS = /^(org\.tizen|com\.tizen|com\.samsung|samsung)(\.|$)/i;
const STORES = /^tizensh(elf|lfu)(\.|$)/i;

function refused(message: string): Error {
  return codedError("PACK_INVALID", "The .tpk is refused: " + message);
}

function needed(element: XmlElement, name: string): string {
  const value = attributeOf(element, name);
  if (!value) throw refused("its " + element.local + " has no " + name);
  return value;
}

function checkElements(elements: XmlElement[]): void {
  if (elements[0].local !== "manifest") throw refused("its manifest has another root element");
  elements.slice(1).forEach(function (element) {
    const parent = elements[element.parent].local;
    if (element.local.endsWith("-application") && element.local !== "ui-application") {
      throw refused("it has more than an app that a person opens: <" + element.local + ">");
    }
    if (!contains(KNOWN[parent] ?? [], element.local)) {
      throw refused("its " + parent + " has an element <" + element.local.slice(0, 40) + ">");
    }
    const key = attributeOf(element, "key") ?? "";
    if (element.local === "metadata" && BACKGROUND_METADATA.test(key)) {
      throw refused("it starts before anyone opens it: " + key.slice(0, 80));
    }
  });
}

/** Tizen versions in their order: 6.5 is below 10.0. */
function versionNumber(version: string): number {
  const parts = version.split(".");
  return Number(parts[0]) * 100 + Number(parts[1]);
}

function tizenVersion(stated: string): string {
  const version = /^\d+$/.test(stated) ? stated + ".0" : stated;
  if (!contains(TIZEN, version)) {
    throw refused("its api-version is no Tizen version of a TV: " + stated.slice(0, 20));
  }
  return version;
}

function newerOf(a: string, b: string): string {
  return versionNumber(a) > versionNumber(b) ? a : b;
}

/** The package's version, or the newer one that its app asks for; "3.0" is read as 4.0. */
function minTizenOf(manifest: XmlElement, application: XmlElement): string {
  const all = tizenVersion(needed(manifest, "api-version"));
  const own = tizenVersion(attributeOf(application, "api-version") ?? all);
  return newerOf(newerOf(own, all), NATIVE_TIZEN);
}

function applicationOf(elements: XmlElement[]): XmlElement {
  const applications = elements.filter(function (element) {
    return element.local === "ui-application";
  });
  if (applications.length !== 1) throw refused("it must have exactly one ui-application");
  const application = applications[0];
  application.attributes.forEach(function (attribute) {
    // The TV obeys these for a Partner certificate, which is the kind that it has from the store.
    if (/^(on-?boot|auto-?restart)$/i.test(attribute.local) && attribute.value !== "false") {
      throw refused("it starts by itself, as only a partner's app may: " + attribute.local);
    }
  });
  return application;
}

function runsOn(elements: XmlElement[]): boolean {
  return elements.some(function (element) {
    if (element.local === "metadata") {
      return (
        RUNS_ON_METADATA.test(attributeOf(element, "key") ?? "") &&
        attributeOf(element, "value") !== "false"
      );
    }
    if (element.local !== "background-category") return false;
    const category = needed(element, "value");
    if (contains(BACKGROUND_CATEGORIES, category)) return true;
    throw refused("its background-category is not known: " + category.slice(0, 40));
  });
}

function typeOf(application: XmlElement): string {
  // ("capp" is what the TV takes for an app that does not say)
  const type = attributeOf(application, "type") ?? "capp";
  if (!contains(TYPES, type)) throw refused("its type is not known: " + type.slice(0, 40));
  return type;
}

function privilegesOf(elements: XmlElement[]): string[] {
  const names = elements
    .filter(function (element) {
      return element.local === "privilege";
    })
    .map(function (element) {
      return element.text.trim();
    });
  names.forEach(function (name, index) {
    if (!isNativePrivilege(name)) {
      throw refused("it asks for a privilege that the store does not give: " + name.slice(0, 120));
    }
    if (names.indexOf(name) !== index) throw refused("it asks twice for " + name);
  });
  return names.sort();
}

function packageIdOf(manifest: XmlElement): string {
  const id = needed(manifest, "package");
  if (!TPK_PACKAGE.test(id)) throw refused("its package id is not allowed");
  if (SAMSUNGS.test(id)) throw refused("its package id is Samsung's: " + id);
  if (STORES.test(id) || PACKED_APP_ID.test(id + ".")) {
    throw refused("its package id is the store's: " + id);
  }
  return id;
}

/** Reads a tizen-manifest.xml; throws PACK_INVALID for an app that the store does not install. */
export function readTpkManifest(xml: string): TpkManifest {
  let elements: XmlElement[];
  try {
    elements = parseXml(xml);
  } catch (error) {
    throw refused((error as Error).message);
  }
  checkElements(elements);
  const manifest = elements[0];
  const application = applicationOf(elements);
  const packageId = packageIdOf(manifest);
  const appId = needed(application, "appid");
  if (!appId.startsWith(packageId) || !APP_NAME.test(appId.slice(packageId.length))) {
    throw refused("its app id is not under its package id");
  }
  const version = needed(manifest, "version");
  const parts = VERSION.exec(version);
  if (!parts || Number(parts[1]) > 255 || Number(parts[2]) > 255 || Number(parts[3]) > 65535) {
    throw refused("its version is not x.y.z as Tizen takes it");
  }
  const label = elements.find(function (element) {
    return (
      element.local === "label" &&
      elements[element.parent] === application &&
      attributeOf(element, "lang") === undefined
    );
  });
  const appName = label ? label.text.trim() : "";
  if (appName === "") throw refused("its app has no label");
  return {
    packageId: packageId,
    appId: appId,
    version: version,
    appName: appName,
    minTizen: minTizenOf(manifest, application),
    privileges: privilegesOf(elements),
    exec: needed(application, "exec"),
    dotnet: typeOf(application) === "dotnet",
    keepsRunning: runsOn(elements)
  };
}

const ELF_MAGIC = 0x7f454c46;
const ELF_32_BIT = 1;
const ELF_LITTLE_ENDIAN = 1;
const ELF_ARM = 40;

/** What a file's first bytes say: "arm" is the 32-bit code of every TV; undefined for no code. */
export function machineCodeOf(head: Buffer): "arm" | "other" | undefined {
  if (head.length < 4 || head.readUInt32BE(0) !== ELF_MAGIC) return undefined;
  return head.length >= 20 &&
    head[4] === ELF_32_BIT &&
    head[5] === ELF_LITTLE_ENDIAN &&
    head.readUInt16LE(18) === ELF_ARM
    ? "arm"
    : "other";
}

interface CodeFile {
  name: string;
  arm: boolean;
}

function baseName(name: string): string {
  return name.slice(name.lastIndexOf("/") + 1);
}

/** Code for another processor may only stand beside the same file for a TV's. */
function checkCode(files: CodeFile[]): void {
  files.forEach(function (file) {
    const forTv = files.some(function (other) {
      return other.arm && baseName(other.name) === baseName(file.name);
    });
    if (!forTv) throw refused("it has code only for another processor: " + file.name);
  });
}

function checkExec(manifest: TpkManifest, names: string[], code: CodeFile[]): void {
  const path = "bin/" + manifest.exec;
  const named = /^[A-Za-z0-9_.-]+$/.test(manifest.exec);
  const found = manifest.dotnet
    ? path.endsWith(".dll") && contains(names, path)
    : code.some(function (file) {
        return file.arm && file.name === path;
      });
  if (!named || !found) throw refused("the file that it starts is not in its bin folder");
}

const TYPE_BITS = 0xf000;
const LINK = 0xa000;

function checkFile(entry: ZipEntry): void {
  // (the archive goes to the TV with its own file modes)
  if (((entry.externalAttributes >>> 16) & TYPE_BITS) === LINK) {
    throw refused("it has a link: " + entry.name);
  }
  if (/\.(tpk|wgt|rpk|tep)$/i.test(entry.name)) {
    throw refused("it has another package in it: " + entry.name);
  }
  // A TV could take the file for a widget and read that manifest.
  if (/^config\.xml$/i.test(entry.name)) throw refused("it has the manifest of a widget too");
}

function manifestIn(entries: ZipEntry[]): TpkManifest | undefined {
  const manifest = entries.find(function (entry) {
    return entry.name === TPK_MANIFEST;
  });
  return manifest && readTpkManifest(inflateEntry(manifest).toString("utf8"));
}

/**
 * Reads a downloaded .tpk; rejects with UNSUPPORTED_ZIP for an archive that is not safe, and with
 * PACK_INVALID for an app that the store does not install. It never holds the app unpacked: one of
 * 60 MB unpacks to more than a TV's service can keep.
 */
export function openTpk(data: Buffer): Promise<TpkFacts> {
  const code: CodeFile[] = [];
  return checkArchive(data, function (entry, head) {
    const machine = machineCodeOf(head);
    if (machine) code.push({ name: entry.name, arm: machine === "arm" });
  }).then(function () {
    const entries = readZip(data);
    entries.forEach(checkFile);
    const manifest = manifestIn(entries);
    if (!manifest) throw refused("it has no " + TPK_MANIFEST);
    checkCode(code);
    const names = entries.map(function (entry) {
      return entry.name;
    });
    checkExec(manifest, names, code);
    return {
      ...manifest,
      machineCode: code
        .map(function (file) {
          return file.name;
        })
        .sort()
    };
  });
}

/** What a package that this store signed says it is; undefined for one that is no .tpk. */
export function signedTpk(signed: Buffer): TpkManifest | undefined {
  return manifestIn(readZip(signed));
}

const MACHINE_CODE: Effect = "machine-code";
const KEEPS_RUNNING: Effect = "service";

/** Throws PACK_INVALID unless the entry says of the app what the app says of itself. */
export function checkTpkEntry(
  entry: Pick<CatalogEntry, "package" | "privileges" | "minTizen" | "effects">,
  facts: TpkFacts
): void {
  if (entry.package !== facts.packageId) {
    throw refused("its package id is not the entry's: " + facts.packageId);
  }
  if (entry.privileges.slice().sort().join("\n") !== facts.privileges.join("\n")) {
    throw refused("its privileges are not the entry's");
  }
  // (a person may ask for a newer TV than the manifest does, never for an older one)
  if (versionNumber(entry.minTizen) < versionNumber(facts.minTizen)) {
    throw refused("it needs Tizen " + facts.minTizen + ", and the entry says " + entry.minTizen);
  }
  if (!contains(entry.effects ?? [], MACHINE_CODE) && facts.machineCode.length > 0) {
    throw refused("it has machine code, and the entry does not say so: " + facts.machineCode[0]);
  }
  if (!contains(entry.effects ?? [], KEEPS_RUNNING) && facts.keepsRunning) {
    throw refused('it keeps running after the person leaves it: the entry needs "service"');
  }
}
