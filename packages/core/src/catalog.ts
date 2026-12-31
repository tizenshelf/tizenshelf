// SPDX-License-Identifier: GPL-3.0-only
// The catalog entry schema, checked by hand so it runs on Node 4.4.3 with no dependency.

import { codedError } from "./errors";
import { NPM_NAME, NPM_VERSION } from "./module-source";

export type Category = "video" | "audio" | "photos" | "tools" | "games" | "developers";
export type Kind = "wgt" | "tpk" | "tizenbrew-app" | "tizenbrew-mods" | "tizenbrew-service";
export type Badge = "verified" | "reviewed" | "community";

export type Source =
  | { type: "github-release"; repo: string; ownerId: number; tag: string; asset: string }
  | { type: "npm"; package: string; version: string; maintainers: string[] }
  | { type: "github-tag"; repo: string; ownerId: number; tag: string; commit: string };

/** A picture the entry pins like its artifact: where it is, its SHA-256 and its size in bytes. */
export interface ImagePin {
  url: string;
  sha256: string;
  size: number;
}

/** Who made a screenshot: the project itself, or TizenShelf from its own run of the app. */
export type ScreenshotBy = "project" | "tizenshelf";

/** A screenshot's pin; without `by` it is the project's own. */
export interface ScreenshotPin extends ImagePin {
  by?: ScreenshotBy;
}

/** Text in one more language, keyed by a language tag such as "it" or "pt-BR". */
export interface LocalizedText {
  summary?: string;
  description?: string;
}

/**
 * What a person needs besides the TV, from a fixed list: a server of their own, a gaming PC to
 * stream from, an account, a paid subscription, a gamepad, a keyboard.
 */
export type Requirement =
  "own-server" | "gaming-pc" | "account" | "subscription" | "gamepad" | "keyboard";
export const REQUIREMENTS: Requirement[] = [
  "own-server",
  "gaming-pc",
  "account",
  "subscription",
  "gamepad",
  "keyboard"
];

/** One file of an app for the TVs from `minTizen` to `maxTizen`, or to the newest without it. */
export interface TvFile {
  /** The name of the file in the release that the entry names. */
  asset: string;
  artifact: CatalogEntry["artifact"];
  minTizen: string;
  maxTizen?: string;
  privileges: string[];
  effects?: Effect[];
}

export interface CatalogEntry {
  /** Lowercase slug, 3 to 40 characters, unique in the catalog. */
  id: string;
  name: string;
  summary: string;
  category: Category;
  kind: Kind;
  /** The package id in the manifest of a .tpk, which keeps its own; the store names every other. */
  package?: string;
  source: Source;
  artifact: { url: string; sha256: string; size: number };
  /**
   * Who made the app. `confirmed` is true once the author has said on the entry's pull request
   * that the listing is theirs; until then the store says the catalog lists it.
   */
  author: { name: string; github?: string; confirmed: boolean; url?: string };
  badge: Badge;
  privileges: string[];
  hosts: string[];
  /** Site modifications only: the hosts the website itself uses; its own page traffic may go there. */
  siteHosts?: string[];
  /** The lowest Tizen version it runs on, such as "3.0". */
  minTizen: string;
  /** The newest Tizen version that the .tpk of `artifact` is for; without it, every newer one. */
  maxTizen?: string;
  /** Files of the same .tpk for other TVs than `artifact`; a TV installs the one for it (forTv). */
  files?: TvFile[];
  /** Site mods that need the DevTools relaunch. */
  debugStart: boolean;
  rollout: { approvedBy: "human" | "auto"; mergedAt: string };
  /** How to rebuild the artifact from its source tag; needed for the verified badge. */
  build?: { image: string; steps: string[]; output: string };
  revoked?: { versions: string[]; reason: string };
  /** The app's own icon: a PNG of at most ICON_MAX_BYTES, 512 to 2048 pixels a side. */
  icon?: ImagePin;
  /** Pictures of the app at work, each a PNG or JPEG of at most SCREENSHOT_MAX_BYTES. */
  screenshots?: ScreenshotPin[];
  /** A few paragraphs about the app, in English like the summary. */
  description?: string;
  /** The summary and description in other languages. */
  localized?: Record<string, LocalizedText>;
  /** An SPDX licence expression, such as "GPL-3.0-only" or "MIT". */
  license?: string;
  links?: { homepage?: string; source?: string; support?: string; privacy?: string };
  /**
   * Pictures prepared for the store, each a JPEG of at most ART_MAX_BYTES: `hero` 1920x1080 with
   * nothing written in its left 45 %, `card` 840x472.
   */
  art?: { hero?: ImagePin; card?: ImagePin };
  /** Up to MAX_TAGS lower-case words that search matches, such as "iptv" or "emulator". */
  tags?: string[];
  /** The day the listed version was released upstream, as YYYY-MM-DD. */
  released?: string;
  /** The day the entry first merged into the catalog, as YYYY-MM-DD. */
  listed?: string;
  /** What the listed version changes, in plain text of at most MAX_CHANGES characters. */
  changes?: string;
  /**
   * The listed version should not wait, and why (one line, shown on the TV): the store asks about it
   * at each opening. Only a person sets it, and it counts for this version alone.
   */
  urgent?: { version: string; reason: string };
  /** What a person needs besides the TV. */
  requires?: Requirement[];
  /** The languages the app itself offers, as language tags. */
  languages?: string[];
  /** The hosts the catalog's dynamic run saw the app reach, at every clock setting together. */
  observedHosts?: string[];
  /**
   * Start features of the app's own config.xml the repack keeps (it strips them otherwise):
   * app-control hooks, Smart Hub preview, prelaunch, and a service that starts with the TV.
   */
  background?: BackgroundFeature[];
  /** What the app does to the TV beyond its privileges, as the catalog's scan found it. */
  effects?: Effect[];
  /**
   * A newer version on its way out: the catalog keeps the version everyone is offered at the top,
   * so a store that knows nothing of staging (every store up to 0.5.2) still lists the app, and
   * puts an auto-merged update here until it reaches everyone. A whole entry of its own, without
   * a `staged` of its own; see currentVersion.
   */
  staged?: CatalogEntry;
}

export type BackgroundFeature = "app-control" | "preview" | "prelaunch" | "service-start";
export const BACKGROUND_FEATURES: BackgroundFeature[] = [
  "app-control",
  "preview",
  "prelaunch",
  "service-start"
];

/**
 * What an app does to the TV that its privileges do not say, as the catalog's scan found it: it
 * listens for other devices on the home network, reaches devices there, comes back to the front
 * when another app closes, keeps a service running, or has machine code (a .tpk only).
 */
export type Effect = "listens" | "home-network" | "comes-forward" | "service" | "machine-code";
export const EFFECTS: Effect[] = [
  "listens",
  "home-network",
  "comes-forward",
  "service",
  "machine-code"
];

export const ICON_MAX_BYTES = 256 * 1024;
export const SCREENSHOT_MAX_BYTES = 1024 * 1024;
export const MAX_SCREENSHOTS = 8;
export const ART_MAX_BYTES = 400 * 1024;
export const MAX_TAGS = 8;
export const MAX_CHANGES = 600;
export const MAX_URGENT = 120;
const MAX_DESCRIPTION = 4000;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TAG_WORD = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const MAX_SUMMARY = 400;
const HTTPS_URL = /^https:\/\/[^\s"<>]+$/;
const LANGUAGE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;
const SPDX = /^\(?[A-Za-z0-9.+-]+(?: (?:AND|OR|WITH) \(?[A-Za-z0-9.+-]+\)?)*\)?$/;
const HOST = /^(?:\*|localhost|(?:[a-z0-9-]+\.)+[a-z0-9-]+)$/;
// A git tag name the tools can pass to git: never one that starts with "-" and reads as an option.
const TAG = /^[A-Za-z0-9_][A-Za-z0-9._+\/-]*$/;

/** The package id of a .tpk. It ends without "-", which the TV's list of apps writes after an id. */
export const TPK_PACKAGE = /^(?=.{2,49}[A-Za-z0-9_]$)[A-Za-z][A-Za-z0-9_-]*(\.[A-Za-z0-9_-]+)*$/;

const CATEGORIES = ["video", "audio", "photos", "tools", "games", "developers"];
const KINDS = ["wgt", "tpk", "tizenbrew-app", "tizenbrew-mods", "tizenbrew-service"];
const BADGES = ["verified", "reviewed", "community"];
const SCREENSHOT_BY = ["project", "tizenshelf"];

const TIZEN = "http://tizen.org/privilege/";
const SAMSUNG = "http://developer.samsung.com/privilege/";
/**
 * The public-level privileges a catalog app may ask for. The TV's certificate is a Partner one,
 * so the TV would grant more: anything else (partner or platform level) is refused here, by
 * the packer and by the scan.
 */
export const PUBLIC_PRIVILEGES: string[] = [
  "alarm",
  "application.info",
  "application.launch",
  "bluetooth",
  "content.read",
  "content.write",
  "display",
  "download",
  "externalstorage",
  "filesystem.read",
  "filesystem.write",
  "fullscreen",
  "ime",
  "internet",
  "mediacapture",
  "mediastorage",
  "network.get",
  "notification",
  "package.info",
  "power",
  "recorder",
  "system",
  "tv.audio",
  "tv.channel",
  "tv.display",
  "tv.inputdevice",
  "tv.window",
  "unlimitedstorage",
  "volume.set",
  "websetting"
]
  .map((name) => TIZEN + name)
  .concat(
    ["adinfo", "avplay", "billing", "drmplay", "network.public", "productinfo", "widgetdata"].map(
      (name) => SAMSUNG + name
    )
  );

/** Whether a catalog app may ask for this privilege. */
export function isPublicPrivilege(name: string): boolean {
  return contains(PUBLIC_PRIVILEGES, name);
}

/**
 * Public-level too, under the names that only a native app has for them
 * (security-privileges.md in https://github.com/Samsung/tizen-docs).
 */
const NATIVE_PRIVILEGES = ["appmanager.launch", "packagemanager.info", "systeminfo"].map(
  (name) => TIZEN + name
);

/** Whether a .tpk may ask for this privilege. */
export function isNativePrivilege(name: string): boolean {
  return isPublicPrivilege(name) || contains(NATIVE_PRIVILEGES, name);
}

const HOURS = 3600 * 1000;
const EARLY_GROUP_HOURS = 24;
/** Hours after its merge an auto-merged version reaches every TV. */
export const EVERYONE_HOURS = 72;

type Obj = Record<string, unknown>;

function invalid(path: string, problem: string): Error {
  return codedError("ENTRY_INVALID", path + ": " + problem);
}

function object(value: unknown, path: string): Obj {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw invalid(path, "must be an object");
  }
  return value as Obj;
}

function text(value: unknown, path: string, pattern?: RegExp): string {
  if (typeof value !== "string" || value === "") throw invalid(path, "must be a non-empty string");
  if (pattern && !pattern.test(value)) throw invalid(path, "has the wrong format");
  return value;
}

function integer(value: unknown, path: string): number {
  if (typeof value !== "number" || Math.floor(value) !== value || value <= 0) {
    throw invalid(path, "must be a positive integer");
  }
  return value;
}

function bool(value: unknown, path: string): boolean {
  if (typeof value !== "boolean") throw invalid(path, "must be true or false");
  return value;
}

// Array#includes is missing on Node 4.
export function contains(list: string[], value: string): boolean {
  return list.some(function (item) {
    return item === value;
  });
}

function oneOf(value: unknown, path: string, allowed: string[]): string {
  if (typeof value !== "string" || !contains(allowed, value)) {
    throw invalid(path, "must be one of " + allowed.join(", "));
  }
  return value;
}

/** A list of names from `allowed`, each once. */
function namesOf(value: unknown, field: string, allowed: string[]): string[] {
  const list = strings(value, field);
  list.forEach(function (name, index) {
    oneOf(name, field + "[" + String(index) + "]", allowed);
    if (list.indexOf(name) !== index) throw invalid(field, "lists " + name + " twice");
  });
  return list;
}

function publicPrivileges(value: unknown, kind: unknown): string[] {
  const list = strings(value, "privileges");
  list.forEach(function (name, index) {
    if (!(kind === "tpk" ? isNativePrivilege : isPublicPrivilege)(name)) {
      throw invalid("privileges[" + String(index) + "]", "is not a public-level privilege");
    }
  });
  return list;
}

function strings(value: unknown, path: string): string[] {
  if (!Array.isArray(value)) throw invalid(path, "must be a list");
  return (value as unknown[]).map(function (item, index) {
    return text(item, path + "[" + String(index) + "]");
  });
}

function limited(value: unknown, path: string, max: number): string {
  const result = text(value, path);
  if (result.length > max) throw invalid(path, "is longer than " + String(max) + " characters");
  return result;
}

function imagePin(value: unknown, path: string, maxBytes: number): ImagePin {
  const pin = object(value, path);
  const size = integer(pin.size, path + ".size");
  if (size > maxBytes) throw invalid(path + ".size", "is above " + String(maxBytes) + " bytes");
  return {
    url: text(pin.url, path + ".url", HTTPS_URL),
    sha256: text(pin.sha256, path + ".sha256", /^[0-9a-f]{64}$/),
    size: size
  };
}

function readLocalized(value: unknown): Record<string, LocalizedText> {
  const all = object(value, "localized");
  const result: Record<string, LocalizedText> = {};
  Object.keys(all).forEach(function (language) {
    const path = "localized." + language;
    if (!LANGUAGE.test(language)) throw invalid(path, "is not a language tag");
    const item = object(all[language], path);
    const texts: LocalizedText = {};
    if (item.summary !== undefined)
      texts.summary = limited(item.summary, path + ".summary", MAX_SUMMARY);
    if (item.description !== undefined)
      texts.description = limited(item.description, path + ".description", MAX_DESCRIPTION);
    result[language] = texts;
  });
  return result;
}

function hostList(value: unknown, path: string): string[] {
  return strings(value, path).map(function (host, index) {
    if (!HOST.test(host)) throw invalid(path + "[" + String(index) + "]", "is not a host name");
    return host;
  });
}

// The optional facts that describe an app to people; none of them changes what it may do.
function readDescription(entry: Obj, result: CatalogEntry): void {
  if (entry.icon !== undefined) result.icon = imagePin(entry.icon, "icon", ICON_MAX_BYTES);
  if (entry.screenshots !== undefined) {
    if (!Array.isArray(entry.screenshots)) throw invalid("screenshots", "must be a list");
    const shots = entry.screenshots as unknown[];
    if (shots.length > MAX_SCREENSHOTS)
      throw invalid("screenshots", "has more than " + String(MAX_SCREENSHOTS));
    result.screenshots = shots.map(function (shot, index) {
      const path = "screenshots[" + String(index) + "]";
      const pin: ScreenshotPin = imagePin(shot, path, SCREENSHOT_MAX_BYTES);
      const by = (shot as Obj).by;
      if (by !== undefined) pin.by = oneOf(by, path + ".by", SCREENSHOT_BY) as ScreenshotBy;
      return pin;
    });
  }
  if (entry.description !== undefined)
    result.description = limited(entry.description, "description", MAX_DESCRIPTION);
  if (entry.localized !== undefined) result.localized = readLocalized(entry.localized);
  if (entry.license !== undefined) result.license = text(entry.license, "license", SPDX);
  if (entry.links !== undefined) {
    const links = object(entry.links, "links");
    result.links = {};
    ["homepage", "source", "support", "privacy"].forEach(function (name) {
      if (links[name] !== undefined) {
        (result.links as Record<string, string>)[name] = text(
          links[name],
          "links." + name,
          HTTPS_URL
        );
      }
    });
  }
  if (entry.art !== undefined) {
    const art = object(entry.art, "art");
    const read: Record<string, ImagePin> = (result.art = {});
    ["hero", "card"].forEach(function (name) {
      if (art[name] !== undefined) read[name] = imagePin(art[name], "art." + name, ART_MAX_BYTES);
    });
  }
  if (entry.tags !== undefined) {
    result.tags = uniqueList(entry.tags, "tags", TAG_WORD);
    if (result.tags.length > MAX_TAGS) throw invalid("tags", "has more than " + String(MAX_TAGS));
  }
  if (entry.released !== undefined) result.released = day(entry.released, "released");
  if (entry.listed !== undefined) result.listed = day(entry.listed, "listed");
  if (entry.changes !== undefined) result.changes = limited(entry.changes, "changes", MAX_CHANGES);
  if (entry.requires !== undefined) {
    const known = new RegExp("^(" + REQUIREMENTS.join("|") + ")$");
    result.requires = uniqueList(entry.requires, "requires", known) as Requirement[];
  }
  if (entry.languages !== undefined)
    result.languages = uniqueList(entry.languages, "languages", LANGUAGE);
  if (entry.observedHosts !== undefined)
    result.observedHosts = hostList(entry.observedHosts, "observedHosts");
}

function uniqueList(value: unknown, path: string, pattern?: RegExp): string[] {
  const list = strings(value, path);
  list.forEach(function (item, index) {
    const where = path + "[" + String(index) + "]";
    if (pattern && !pattern.test(item)) throw invalid(where, "has the wrong format");
    if (list.indexOf(item) !== index) throw invalid(path, "lists " + item + " twice");
  });
  return list;
}

function day(value: unknown, path: string): string {
  const stamp = text(value, path, DAY);
  if (isNaN(Date.parse(stamp))) throw invalid(path, "is not a real day");
  return stamp;
}

function date(value: unknown, path: string): string {
  const stamp = text(value, path);
  if (isNaN(Date.parse(stamp))) throw invalid(path, "must be an ISO date");
  return stamp;
}

function readSource(value: unknown): Source {
  const source = object(value, "source");
  const type = oneOf(source.type, "source.type", ["github-release", "npm", "github-tag"]) as
    "github-release" | "npm" | "github-tag";
  if (type === "npm") {
    return {
      type: "npm",
      // The resolver builds registry URLs from both: "a/b/../../evil" must not name another package.
      package: text(source.package, "source.package", NPM_NAME),
      version: text(source.version, "source.version", NPM_VERSION),
      maintainers: strings(source.maintainers, "source.maintainers")
    };
  }
  const repo = text(source.repo, "source.repo", /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/);
  const ownerId = integer(source.ownerId, "source.ownerId");
  const tag = text(source.tag, "source.tag", TAG);
  if (type === "github-release") {
    return {
      type: type,
      repo: repo,
      ownerId: ownerId,
      tag: tag,
      asset: text(source.asset, "source.asset")
    };
  }
  return {
    type: type,
    repo: repo,
    ownerId: ownerId,
    tag: tag,
    commit: text(source.commit, "source.commit", /^[0-9a-f]{40}$/)
  };
}

/** The first Tizen whose TVs take a .tpk: those of 2017 (Tizen 3.0) refuse the package type. */
export const NATIVE_TIZEN = "4.0";

const TIZEN_VERSION = /^\d+\.\d+$/;
const MAX_FILES = 8;

/** Whether Tizen `have` is older than `needs`. */
export function tizenBelow(have: string, needs: string): boolean {
  const a = have.split(".").map(Number);
  const b = needs.split(".").map(Number);
  return a[0] !== b[0] ? a[0] < b[0] : (a[1] || 0) < (b[1] || 0);
}

type TvRange = Pick<TvFile, "minTizen" | "maxTizen">;

function isFor(range: TvRange, tizen: string): boolean {
  return (
    !tizenBelow(tizen, range.minTizen) && !(range.maxTizen && tizenBelow(range.maxTizen, tizen))
  );
}

/** Nothing on the TV holds a .tpk to a list of hosts, so an entry must not promise one. */
export function nativeHosts(privileges: string[]): string[] {
  return contains(privileges, TIZEN + "internet") ? ["*"] : [];
}

function readFiles(value: unknown, artifactUrl: RegExp): TvFile[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_FILES) {
    throw invalid("files", "must be a list of 1 to " + String(MAX_FILES));
  }
  return (value as unknown[]).map(function (item, index) {
    const path = "files[" + String(index) + "]";
    const file = object(item, path);
    const read: TvFile = {
      asset: text(file.asset, path + ".asset"),
      artifact: readArtifact(file.artifact, path + ".artifact", artifactUrl),
      minTizen: text(file.minTizen, path + ".minTizen", TIZEN_VERSION),
      privileges: publicPrivileges(file.privileges, "tpk")
    };
    if (file.maxTizen !== undefined) {
      read.maxTizen = text(file.maxTizen, path + ".maxTizen", TIZEN_VERSION);
    }
    if (file.effects !== undefined) {
      read.effects = namesOf(file.effects, path + ".effects", EFFECTS) as Effect[];
    }
    return read;
  });
}

/**
 * Two files for one TV would leave the choice to their order. The first file is for the oldest TVs:
 * what reads only the entry's own `minTizen` then says the right thing of the whole app.
 */
function checkRanges(ranges: TvRange[]): void {
  ranges.forEach(function (range, index) {
    if (tizenBelow(range.minTizen, ranges[0].minTizen)) {
      throw invalid("files", "has a file for older TVs than the entry's own");
    }
    if (range.maxTizen && tizenBelow(range.maxTizen, range.minTizen)) {
      throw invalid("maxTizen", "is below minTizen " + range.minTizen);
    }
    ranges.slice(index + 1).forEach(function (other) {
      if (isFor(range, other.minTizen) || isFor(other, range.minTizen)) {
        throw invalid("files", "has two files for Tizen " + other.minTizen);
      }
    });
  });
}

/**
 * The entry with the file for a TV of this Tizen version, and with what that file asks for: the
 * TV sees no other. One with no file for it stays as it is, for the store to refuse (tvRefusal).
 */
export function forTv(entry: CatalogEntry, tizen: string | null): CatalogEntry {
  if (!entry.files || tizen === null || isFor(entry, tizen)) return entry;
  const file = entry.files.find(function (one) {
    return isFor(one, tizen);
  });
  return file ? withFile(entry, file) : entry;
}

/** The entry as it would be with this file alone. */
export function withFile(entry: CatalogEntry, file: TvFile): CatalogEntry {
  const only: CatalogEntry = {
    ...entry,
    source: { ...entry.source, asset: file.asset } as Source,
    artifact: file.artifact,
    privileges: file.privileges,
    hosts: nativeHosts(file.privileges),
    minTizen: file.minTizen,
    maxTizen: file.maxTizen,
    effects: file.effects
  };
  delete only.files;
  return only;
}

/**
 * Why a TV of this Tizen version cannot have the app: `tizen` is the version it needs, or null when
 * the TV is not too old and there is no file for it all the same.
 */
export function tvRefusal(entry: CatalogEntry, tizen: string): { tizen: string | null } | null {
  const ranges: TvRange[] = [entry, ...(entry.files ?? [])];
  if (
    ranges.some(function (range) {
      return isFor(range, tizen);
    })
  ) {
    return null;
  }
  const newer = ranges
    .map(function (range) {
      return range.minTizen;
    })
    .filter(function (needs) {
      return tizenBelow(tizen, needs);
    })
    .sort(function (a, b) {
      return tizenBelow(a, b) ? -1 : 1;
    });
  return { tizen: newer.length ? newer[0] : null };
}

/** What only a .tpk has, and what it cannot have: the store changes nothing in such an app. */
function readNative(entry: Obj, result: CatalogEntry, artifactUrl: RegExp): void {
  if (result.kind !== "tpk") {
    ["package", "maxTizen", "files"].forEach(function (field) {
      if (entry[field] !== undefined) throw invalid(field, "only a .tpk has it");
    });
    if (contains(result.effects ?? [], "machine-code")) {
      throw invalid("effects", "only a .tpk may have machine-code");
    }
    return;
  }
  result.package = text(entry.package, "package", TPK_PACKAGE);
  if (result.source.type !== "github-release") {
    throw invalid("source.type", "must be github-release for a .tpk");
  }
  if (tizenBelow(result.minTizen, NATIVE_TIZEN)) {
    throw invalid("minTizen", "must be " + NATIVE_TIZEN + " or newer for a .tpk");
  }
  if (result.debugStart) throw invalid("debugStart", "must be false for a .tpk");
  if (result.background) throw invalid("background", "is not for a .tpk");
  const hosts = nativeHosts(result.privileges);
  if (result.hosts.join() !== hosts.join()) {
    throw invalid(
      "hosts",
      hosts.length ? 'must be ["*"] for a .tpk with internet' : "must be empty"
    );
  }
  if (entry.maxTizen !== undefined) {
    result.maxTizen = text(entry.maxTizen, "maxTizen", TIZEN_VERSION);
  }
  if (entry.files !== undefined) result.files = readFiles(entry.files, artifactUrl);
  checkRanges([result, ...(result.files ?? [])]);
}

function readArtifact(value: unknown, path: string, url: RegExp): CatalogEntry["artifact"] {
  const artifact = object(value, path);
  return {
    url: text(artifact.url, path + ".url", url),
    sha256: text(artifact.sha256, path + ".sha256", /^[0-9a-f]{64}$/),
    size: integer(artifact.size, path + ".size")
  };
}

/**
 * Returns the entry if it is well formed; otherwise throws `ENTRY_INVALID` naming the field.
 * `artifactUrl` is the rule for `artifact.url`: https only, except in a store test build.
 */
export function validateEntry(value: unknown, artifactUrl: RegExp = HTTPS_URL): CatalogEntry {
  const entry = object(value, "entry");
  const author = object(entry.author, "author");
  const rollout = object(entry.rollout, "rollout");
  const result: CatalogEntry = {
    id: text(entry.id, "id", /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/),
    name: text(entry.name, "name"),
    summary: text(entry.summary, "summary"),
    category: oneOf(entry.category, "category", CATEGORIES) as Category,
    kind: oneOf(entry.kind, "kind", KINDS) as Kind,
    source: readSource(entry.source),
    artifact: readArtifact(entry.artifact, "artifact", artifactUrl),
    author: {
      name: text(author.name, "author.name"),
      confirmed: bool(author.confirmed, "author.confirmed")
    },
    badge: oneOf(entry.badge, "badge", BADGES) as Badge,
    privileges: publicPrivileges(entry.privileges, entry.kind),
    hosts: strings(entry.hosts, "hosts"),
    minTizen: text(entry.minTizen, "minTizen", TIZEN_VERSION),
    debugStart: bool(entry.debugStart, "debugStart"),
    rollout: {
      approvedBy: oneOf(rollout.approvedBy, "rollout.approvedBy", ["human", "auto"]) as
        "human" | "auto",
      mergedAt: date(rollout.mergedAt, "rollout.mergedAt")
    }
  };
  if (author.github !== undefined) result.author.github = text(author.github, "author.github");
  if (author.url !== undefined) result.author.url = text(author.url, "author.url", HTTPS_URL);
  if (entry.background !== undefined) {
    result.background = namesOf(
      entry.background,
      "background",
      BACKGROUND_FEATURES
    ) as BackgroundFeature[];
  }
  if (entry.effects !== undefined) {
    result.effects = namesOf(entry.effects, "effects", EFFECTS) as Effect[];
  }
  if (entry.siteHosts !== undefined) {
    if (result.kind !== "tizenbrew-mods")
      throw invalid("siteHosts", "only a site modification has them");
    result.siteHosts = strings(entry.siteHosts, "siteHosts");
  }
  if (entry.build !== undefined) {
    const build = object(entry.build, "build");
    const steps = strings(build.steps, "build.steps");
    if (steps.length === 0) throw invalid("build.steps", "must not be empty");
    const output = text(build.output, "build.output", /^(?!\/)(?!.*(^|\/)\.\.(\/|$))[^\0\\]+$/);
    result.build = {
      // Pinned by digest, so the same bytes run the build every time.
      image: text(
        build.image,
        "build.image",
        /^[a-z0-9][a-z0-9._\/-]*(:[A-Za-z0-9._-]+)?@sha256:[0-9a-f]{64}$/
      ),
      steps: steps,
      output: output
    };
  }
  if (entry.revoked !== undefined) {
    const revoked = object(entry.revoked, "revoked");
    result.revoked = {
      versions: strings(revoked.versions, "revoked.versions"),
      reason: text(revoked.reason, "revoked.reason")
    };
  }
  if (entry.urgent !== undefined) {
    const urgent = object(entry.urgent, "urgent");
    text(urgent.reason, "urgent.reason", /^[^\x00-\x1f<>]+$/);
    result.urgent = {
      version: text(urgent.version, "urgent.version"),
      reason: limited(urgent.reason, "urgent.reason", MAX_URGENT)
    };
  }
  readDescription(entry, result);
  readNative(entry, result, artifactUrl);
  if (entry.staged !== undefined) {
    const staged = validateEntry(entry.staged);
    if (staged.id !== result.id) throw invalid("staged.id", "is not the entry's id");
    if (staged.package !== result.package) {
      throw invalid("staged.package", "is not the entry's package");
    }
    if (staged.staged !== undefined) throw invalid("staged.staged", "is not allowed");
    result.staged = staged;
  }
  return result;
}

/** The version an entry names, as its project wrote it. */
export function entryVersion(entry: CatalogEntry): string {
  return entry.source.type === "npm" ? entry.source.version : entry.source.tag;
}

/** Whether an entry may name such a version. */
export function isVersionName(text: string): boolean {
  return TAG.test(text) || NPM_VERSION.test(text);
}

/**
 * The version of an entry this TV is offered: the staged one once it has reached this TV (and is
 * not revoked by the entry), else the one at the top. The result never carries `staged`.
 */
export function currentVersion(
  entry: CatalogEntry,
  now: Date,
  earlyGroup: boolean,
  revoked?: (entry: CatalogEntry, version: string) => boolean
): CatalogEntry {
  const staged = entry.staged;
  const top = { ...entry };
  delete top.staged;
  if (!staged || !isRolledOut(staged, now, earlyGroup)) return top;
  return revoked?.(staged, entryVersion(staged)) ? top : staged;
}

/**
 * Whether the entry's current version is offered yet. A human-approved
 * version is offered from its merge time; an auto-merged one reaches the early
 * group 24 hours after, everyone 72 hours after.
 */
export function isRolledOut(entry: CatalogEntry, now: Date, earlyGroup: boolean): boolean {
  const elapsed = now.getTime() - Date.parse(entry.rollout.mergedAt);
  if (entry.rollout.approvedBy === "human") return elapsed >= 0;
  return elapsed >= (earlyGroup ? EARLY_GROUP_HOURS : EVERYONE_HOURS) * HOURS;
}

export interface Revocation {
  id: string;
  versions: string[];
  reason: string;
}

/** What `revocations.json` holds: the versions that must never be offered again. */
export interface RevocationList {
  revoked: Revocation[];
}

/** Reads `revocations.json` (a signed catalog target); throws `REVOCATIONS_INVALID` for anything else. */
export function readRevocations(data: Buffer): RevocationList {
  let parsed: unknown;
  try {
    parsed = JSON.parse(data.toString("utf8"));
  } catch {
    throw codedError("REVOCATIONS_INVALID", "revocations.json is not valid JSON");
  }
  const top = object(parsed, "revocations");
  if (!Array.isArray(top.revoked))
    throw codedError("REVOCATIONS_INVALID", "revocations: revoked must be a list");
  return {
    revoked: (top.revoked as unknown[]).map(function (item, index) {
      const where = "revoked[" + String(index) + "]";
      const record = object(item, where);
      return {
        id: text(record.id, where + ".id"),
        versions: strings(record.versions, where + ".versions"),
        reason: text(record.reason, where + ".reason")
      };
    })
  };
}

/**
 * A revoked version can never be installed again, by update or by undo. It is
 * revoked when the entry's own list or the signed `revocations.json` names it.
 */
// "v1.2.0" and "1.2.0" are the same release: a revocation written either way covers both.
function containsVersion(list: string[], version: string): boolean {
  const bare = version.replace(/^v/, "");
  return list.some(function (item) {
    return item.replace(/^v/, "") === bare;
  });
}

export function isRevoked(entry: CatalogEntry, version: string, list?: RevocationList): boolean {
  return revocationReason(entry, version, list) !== null;
}

/** Why a version is revoked, by the entry or by the signed revocation list; null when it is not. */
export function revocationReason(
  entry: Pick<CatalogEntry, "id" | "revoked">,
  version: string,
  list?: RevocationList
): string | null {
  if (entry.revoked !== undefined && containsVersion(entry.revoked.versions, version)) {
    return entry.revoked.reason;
  }
  const found = (list ? list.revoked : []).filter(function (item) {
    return item.id === entry.id && containsVersion(item.versions, version);
  });
  return found.length ? found[0].reason : null;
}
