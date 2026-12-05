// SPDX-License-Identifier: GPL-3.0-only
// The catalog entry schema, checked by hand so it runs on Node 4.4.3 with no dependency.

import { codedError } from "./errors";
import { NPM_NAME, NPM_VERSION } from "./module-source";

export type Category = "video" | "audio" | "photos" | "tools" | "games" | "developers";
export type Kind = "wgt" | "tizenbrew-app" | "tizenbrew-mods" | "tizenbrew-service";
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

export interface CatalogEntry {
  /** Lowercase slug, 3 to 40 characters, unique in the catalog. */
  id: string;
  name: string;
  summary: string;
  category: Category;
  kind: Kind;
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
  /** Site mods that need the DevTools relaunch. */
  debugStart: boolean;
  rollout: { approvedBy: "human" | "auto"; mergedAt: string };
  /** How to rebuild the artifact from its source tag; needed for the verified badge. */
  build?: { image: string; steps: string[]; output: string };
  revoked?: { versions: string[]; reason: string };
  /** The app's own icon: a PNG of at most ICON_MAX_BYTES, 512 to 2048 pixels a side. */
  icon?: ImagePin;
  /** Pictures of the app at work, each a PNG or JPEG of at most SCREENSHOT_MAX_BYTES. */
  screenshots?: ImagePin[];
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

export const ICON_MAX_BYTES = 256 * 1024;
export const SCREENSHOT_MAX_BYTES = 1024 * 1024;
export const MAX_SCREENSHOTS = 8;
export const ART_MAX_BYTES = 400 * 1024;
export const MAX_TAGS = 8;
export const MAX_CHANGES = 600;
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

const CATEGORIES = ["video", "audio", "photos", "tools", "games", "developers"];
const KINDS = ["wgt", "tizenbrew-app", "tizenbrew-mods", "tizenbrew-service"];
const BADGES = ["verified", "reviewed", "community"];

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
  "mediastorage",
  "network.get",
  "notification",
  "package.info",
  "power",
  "system",
  "tv.audio",
  "tv.channel",
  "tv.display",
  "tv.inputdevice",
  "tv.window",
  "unlimitedstorage"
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
const HOURS = 3600 * 1000;
const EARLY_GROUP_HOURS = 24;
/** Hours after its merge an auto-merged version reaches every TV. */
export const EVERYONE_HOURS = 72;

/**
 * How the store shows an app, and nothing else. A commit that changes only these fields changes no
 * app on any TV and approves nothing: the version keeps the rollout of the commit that brought it.
 * Every other field decides what is installed or is something the review judged (the source and
 * its pins, the artifact's hash, privileges, hosts, the badge, the author, the rebuild recipe).
 */
export const PRESENTATION_FIELDS = [
  "name",
  "summary",
  "category",
  "icon",
  "screenshots",
  "description",
  "localized",
  "license",
  "links",
  "art",
  "tags",
  "released",
  "listed",
  "changes",
  "requires",
  "languages",
  // A link beside the author's name; the name and `confirmed` stay with the review.
  "author.url"
];
/** The catalog's own bookkeeping on an entry (the publish's stamp, a revocation): never an approval. */
export const BOOKKEEPING_FIELDS = ["rollout", "revoked", "staged"];
/** The parts of a source that pin its version: all an update the bot opens may change there. */
export const VERSION_PINS = ["tag", "version", "commit", "asset"];

/** What an entry decides about the app on a TV: every field but presentation and bookkeeping. */
export function installedPart(entry: object): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const skip = new Set(PRESENTATION_FIELDS.concat(BOOKKEEPING_FIELDS));
  Object.keys(entry).forEach(function (key) {
    if (!skip.has(key)) {
      out[key] = (entry as Record<string, unknown>)[key];
    }
  });
  PRESENTATION_FIELDS.forEach(function (field) {
    const [parent, child] = field.split(".");
    const inner = out[parent];
    if (child && typeof inner === "object" && inner !== null) {
      const copy: Record<string, unknown> = {};
      Object.keys(inner).forEach(function (key) {
        if (key !== child) copy[key] = (inner as Record<string, unknown>)[key];
      });
      out[parent] = copy;
    }
  });
  return out;
}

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
function contains(list: string[], value: string): boolean {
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

function background(value: unknown): BackgroundFeature[] {
  const list = strings(value, "background");
  list.forEach(function (name, index) {
    oneOf(name, "background[" + String(index) + "]", BACKGROUND_FEATURES);
    if (list.indexOf(name) !== index) throw invalid("background", "lists " + name + " twice");
  });
  return list as BackgroundFeature[];
}

function publicPrivileges(value: unknown): string[] {
  const list = strings(value, "privileges");
  list.forEach(function (name, index) {
    if (!isPublicPrivilege(name)) {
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
      return imagePin(shot, "screenshots[" + String(index) + "]", SCREENSHOT_MAX_BYTES);
    });
  }
  if (entry.description !== undefined)
    result.description = limited(entry.description, "description", MAX_DESCRIPTION);
  if (entry.localized !== undefined) result.localized = readLocalized(entry.localized);
  if (entry.license !== undefined) result.license = text(entry.license, "license", SPDX);
  if (entry.links !== undefined) {
    const links = object(entry.links, "links");
    result.links = {};
    if (links.homepage !== undefined)
      result.links.homepage = text(links.homepage, "links.homepage", HTTPS_URL);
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
    result.art = {};
    if (art.hero !== undefined) result.art.hero = imagePin(art.hero, "art.hero", ART_MAX_BYTES);
    if (art.card !== undefined) result.art.card = imagePin(art.card, "art.card", ART_MAX_BYTES);
  }
  if (entry.tags !== undefined) {
    result.tags = uniqueList(entry.tags, "tags", TAG_WORD);
    if (result.tags.length > MAX_TAGS) throw invalid("tags", "has more than " + String(MAX_TAGS));
  }
  if (entry.released !== undefined) result.released = day(entry.released, "released");
  if (entry.listed !== undefined) result.listed = day(entry.listed, "listed");
  if (entry.changes !== undefined) result.changes = limited(entry.changes, "changes", MAX_CHANGES);
  if (entry.requires !== undefined) {
    result.requires = uniqueList(entry.requires, "requires").map(function (name, index) {
      return oneOf(name, "requires[" + String(index) + "]", REQUIREMENTS) as Requirement;
    });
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

/** Returns the entry if it is well formed; otherwise throws `ENTRY_INVALID` naming the field. */
export function validateEntry(value: unknown): CatalogEntry {
  const entry = object(value, "entry");
  const artifact = object(entry.artifact, "artifact");
  const author = object(entry.author, "author");
  const rollout = object(entry.rollout, "rollout");
  const result: CatalogEntry = {
    id: text(entry.id, "id", /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/),
    name: text(entry.name, "name"),
    summary: text(entry.summary, "summary"),
    category: oneOf(entry.category, "category", CATEGORIES) as Category,
    kind: oneOf(entry.kind, "kind", KINDS) as Kind,
    source: readSource(entry.source),
    artifact: {
      url: text(artifact.url, "artifact.url", HTTPS_URL),
      sha256: text(artifact.sha256, "artifact.sha256", /^[0-9a-f]{64}$/),
      size: integer(artifact.size, "artifact.size")
    },
    author: {
      name: text(author.name, "author.name"),
      confirmed: bool(author.confirmed, "author.confirmed")
    },
    badge: oneOf(entry.badge, "badge", BADGES) as Badge,
    privileges: publicPrivileges(entry.privileges),
    hosts: strings(entry.hosts, "hosts"),
    minTizen: text(entry.minTizen, "minTizen", /^\d+\.\d+$/),
    debugStart: bool(entry.debugStart, "debugStart"),
    rollout: {
      approvedBy: oneOf(rollout.approvedBy, "rollout.approvedBy", ["human", "auto"]) as
        "human" | "auto",
      mergedAt: date(rollout.mergedAt, "rollout.mergedAt")
    }
  };
  if (author.github !== undefined) result.author.github = text(author.github, "author.github");
  if (author.url !== undefined) result.author.url = text(author.url, "author.url", HTTPS_URL);
  if (entry.background !== undefined) result.background = background(entry.background);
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
  readDescription(entry, result);
  if (entry.staged !== undefined) {
    const staged = validateEntry(entry.staged);
    if (staged.id !== result.id) throw invalid("staged.id", "is not the entry's id");
    if (staged.staged !== undefined) throw invalid("staged.staged", "is not allowed");
    result.staged = staged;
  }
  return result;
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
  const version = staged.source.type === "npm" ? staged.source.version : staged.source.tag;
  return revoked?.(staged, version) ? top : staged;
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

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * A version as people read it: "v1.0.1" is "1.0.1", and a build stamped with its date, such as
 * "2026-12-04-1941", is "Build of 4 Dec 2026".
 */
export function versionLabel(version: string): string {
  const stamp = /^v?(\d{4})-(\d{2})-(\d{2})(?:[-T._]\w*)?$/.exec(version);
  const month = stamp ? Number(stamp[2]) : 0;
  if (stamp && month >= 1 && month <= 12) {
    return "Build of " + String(Number(stamp[3])) + " " + MONTHS[month - 1] + " " + stamp[1];
  }
  return version.replace(/^v(?=\d)/, "");
}

/** The model year of the first Samsung TVs that came with each Tizen version. */
export const TIZEN_TV_YEARS: [string, number][] = [
  ["3.0", 2017],
  ["4.0", 2018],
  ["5.0", 2019],
  ["5.5", 2020],
  ["6.0", 2021],
  ["6.5", 2022],
  ["7.0", 2023],
  ["8.0", 2024],
  ["9.0", 2025]
];

function tizenNumber(version: string): number {
  const parts = version.split(".");
  return Number(parts[0]) * 100 + Number(parts[1] || 0);
}

/**
 * The oldest TV model year an app with this `minTizen` runs on, for "2020 TVs and newer". The
 * store itself needs Tizen 3.0, so anything older reads as 2017; null past the table's end.
 */
export function tvYear(minTizen: string): number | null {
  const wanted = tizenNumber(minTizen);
  for (let i = 0; i < TIZEN_TV_YEARS.length; i += 1) {
    if (tizenNumber(TIZEN_TV_YEARS[i][0]) >= wanted) return TIZEN_TV_YEARS[i][1];
  }
  return null;
}
