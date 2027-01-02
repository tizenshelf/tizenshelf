// SPDX-License-Identifier: GPL-3.0-only
// A static scan of a package's files: what it asks for, who it talks to, and what looks risky.

// Every file is read: text in any encoding a BOM announces, text with stray
// NUL bytes, JSON and docs included. A file that is neither text nor a known
// media type is itself a finding, so nothing is skipped by accident.

import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  attributeOf,
  configXml,
  isPublicPrivilege,
  parseXml,
  type CatalogEntry
} from "@tizenshelf/core";
import { isHomeNetwork, isLoopback } from "./hosts.js";

/** One of an entry's `effects`. */
export type Effect = NonNullable<CatalogEntry["effects"]>[number];

export type Rule =
  | "eval"
  | "new-function"
  | "dynamic-code"
  | "remote-script"
  | "child-process"
  | "dynamic-require"
  | "websocket"
  | "server"
  | "shared-folder"
  | "sdbd"
  | "loopback"
  | "partner-privilege"
  | "obfuscation"
  | "native-binary"
  | "binary-data"
  | "unreadable-config"
  | "unknown-config"
  | "background-start";

export interface Finding {
  rule: Rule;
  file: string;
  /** The first 16 hex digits of the file's SHA-256: what identifies a binary file's finding. */
  fileHash: string;
  line?: number;
  excerpt: string;
}

export interface ScanResult {
  privileges: string[];
  /**
   * Every internet host the code names: in code, data or config.xml. Not the TV itself, not the
   * home network (homeNetwork), and not a host named only in a link or a document (linkHosts).
   */
  hosts: string[];
  /** Hosts named only in a link (`href`) or in a document (a readme, a licence, a text file). */
  linkHosts: string[];
  /** Addresses and names of the home network the files name (a private address, `.local`). */
  homeNetwork: string[];
  /** The hosts the package itself declares: its config.xml's access origins. */
  declaredHosts: string[];
  findings: Finding[];
  /**
   * What an update may not change without a person: the behaviour-relevant fields of the root
   * package.json, as text, and the hash of the icon that a widget's config.xml names (`icon`).
   */
  manifest?: Record<string, string>;
  /** What the app does to the TV beyond its privileges (the entry's `effects`), sorted. */
  effects: Effect[];
}

const MEDIA =
  /\.(?:png|jpe?g|gif|webp|bmp|ico|woff2?|ttf|otf|eot|mp3|m4a|ogg|oga|wav|mp4|webm|mkv|mov|avif|svgz)$/i;
// How a file of one of those types starts, read as latin1; a gzip counts for .svgz alone.
const MEDIA_START =
  /^(?:\x89PNG|\xff\xd8\xff|GIF8|RIFF[^]{4}(?:WEBP|WAVE)|BM|\0\0\x01\0|wOF[F2]|\0\x01\0\0|OTTO|true|ttcf|[^]{34}LP|ID3|\xff[\xe0-\xff]|OggS|\x1aE\xdf\xa3|[^]{4}(?:ftyp|moov|mdat|wide|free|skip))/;
const EXECUTABLE_EXTENSIONS = /\.(?:node|so|dll|exe|dylib)$/i;
const MANIFEST_FIELDS = [
  "packageType",
  "main",
  "websiteURL",
  "serviceFile",
  "appPath",
  "scripts",
  "bin"
];
// A document is read by people: the app does not open the addresses in it.
const DOCUMENT =
  /(?:^|\/)(?:readme|licen[cs]e|copying|notice|changelog|authors)[^/]*$|\.(?:md|markdown|txt|rst)$/i;
// A link a person clicks: on the TV the repacked app may open only the entry's own hosts.
const LINK_BEFORE = /\bhref\s*=\s*["']?$/i;
// Namespace identifiers that are not hosts the code talks to.
const NAMESPACE_HOSTS = ["www.w3.org"];
const LONG_LINE = 2000;
const ENTROPY_LIMIT = 4.8;
const ESCAPE_SHARE = 0.3;
const ESCAPE_MIN_LINE = 100;
const EXCERPT_BEFORE = 40;
const EXCERPT_AFTER = 80;
const MAX_MATCHES_PER_LINE = 20;
// Line and paragraph separators end a line in JavaScript too.
const LINE_BREAK = new RegExp("\\r\\n|[\\r\\n\\u2028\\u2029]");

const LINE_RULES: { rule: Rule; pattern: RegExp }[] = [
  { rule: "eval", pattern: /\beval\b/g },
  {
    rule: "new-function",
    pattern: /\bnew\s+Function\b|\bFunction\s*\(|\.constructor\s*\(\s*["'`]/g
  },
  {
    rule: "dynamic-code",
    // The global objects, not a property of that name (zlib's `e.window[a]` is its buffer).
    pattern:
      /(?<![\w$.])(?:window|globalThis|self|global|top|parent)\s*\[|\bset(?:Timeout|Interval)\s*\(\s*["'`]/g
  },
  {
    rule: "remote-script",
    // import( loads code, but not as a method name: `x.import(` is a call of x's own method, and
    // `import(a, b) {` defines one (Nuvio's settings modules have a dozen).
    pattern:
      /<script\b[^>]*\bsrc\s*=\s*["']?(?:https?:)?\/\/|createElement\s*\(\s*["'`]script["'`]|\bimportScripts\s*\(|(?<![.\w$])import\s*\((?![^()]*\)\s*\{)/gi
  },
  {
    rule: "child-process",
    pattern: /child_process|\bprocess\s*\.\s*binding\b|\bprocess\s*\[/g
  },
  {
    rule: "dynamic-require",
    pattern: /\brequire\s*\(\s*(?:[^"'`\s)]|(?:"[^"]*"|'[^']*'|`[^`]*`)\s*\+)/g
  },
  { rule: "websocket", pattern: /\bnew\s+WebSocket\b|\bwss?:\/\//g },
  // A server on the TV: other devices, or other apps, can reach it. The quote shows the interface.
  {
    rule: "server",
    pattern: /\bcreate(?:Server|Socket)\s*\(|\bSocketsManager\s*\.\s*listen\b|\.listen\s*\(/g
  },
  { rule: "shared-folder", pattern: /\/home\/owner\/share/g },
  // The debug bridge: its port, its protocol words and the TV's install commands.
  {
    rule: "sdbd",
    pattern:
      /\b2610[01]\b(?!\s*[-+*])|\b26100\s*\+|\bCNXN\b|["'`]shell:|\b0 debug\b|\bvd_app(?:install|uninstall)\b/g
  },
  // Talking to this TV itself: the store's API, the debug bridge or another app's server.
  { rule: "loopback", pattern: /\b127\.0\.0\.1\b|\[::1\]/g }
];

function isNative(name: string, data: Buffer): boolean {
  if (EXECUTABLE_EXTENSIONS.test(name)) return true;
  const magic = data.subarray(0, 4);
  const is = (bytes: number[]) => magic.equals(Buffer.from(bytes));
  if (is([0x7f, 0x45, 0x4c, 0x46])) return true; // ELF
  if (is([0xfe, 0xed, 0xfa, 0xce]) || is([0xfe, 0xed, 0xfa, 0xcf])) return true; // Mach-O
  if (is([0xce, 0xfa, 0xed, 0xfe]) || is([0xcf, 0xfa, 0xed, 0xfe])) return true;
  return data[0] === 0x4d && data[1] === 0x5a && data.subarray(0, 1024).includes("PE\0\0"); // PE
}

/** What a `binary-data` finding says of a WebAssembly file: unlike other data, it is code. */
export const WEBASSEMBLY = "WebAssembly code";

/** WebAssembly by its first bytes, or by its name when it is compressed (`x.wasm.br`). */
function isWebAssembly(name: string, data: Buffer, text: string | null): boolean {
  if (data.subarray(0, 4).equals(Buffer.from("\0asm"))) return true;
  return text === null && /\.wasm\b/i.test(name);
}

/** Whether a file is the media its name says: by its first bytes too, since anything can be named x.png. */
function isMedia(name: string, data: Buffer): boolean {
  const start = data.toString("latin1", 0, 36);
  return MEDIA.test(name) && (/\.svgz$/i.test(name) ? /^\x1f\x8b/ : MEDIA_START).test(start);
}

// The text of a file, or null when it is not text. UTF-16 with a BOM is decoded;
// stray NUL bytes (valid in a JavaScript comment) are dropped; a file that is
// mostly NUL is binary.
function decode(data: Buffer): string | null {
  if (data[0] === 0xff && data[1] === 0xfe) return data.subarray(2).toString("utf16le");
  if (data[0] === 0xfe && data[1] === 0xff) {
    const swapped = Buffer.from(data.subarray(2));
    swapped.swap16();
    return swapped.toString("utf16le");
  }
  const head = data.subarray(0, 8000);
  let nuls = 0;
  for (const byte of head) if (byte === 0) nuls += 1;
  if (nuls > head.length * 0.05) return null;
  return data.toString("utf8").replaceAll("\0", "");
}

function entropy(text: string): number {
  const counts = new Map<string, number>();
  for (const char of text) counts.set(char, (counts.get(char) ?? 0) + 1);
  let bits = 0;
  const total = [...counts.values()].reduce((sum, count) => sum + count, 0);
  for (const count of counts.values()) bits -= (count / total) * Math.log2(count / total);
  return bits;
}

function escapeShare(line: string): number {
  const escapes = line.match(/\\x[0-9a-fA-F]{2}|\\u[0-9a-fA-F]{4}|\\u\{[0-9a-fA-F]+\}/g) ?? [];
  return escapes.reduce((sum, escape) => sum + escape.length, 0) / line.length;
}

function excerptAt(line: string, index: number): string {
  const start = Math.max(0, index - EXCERPT_BEFORE);
  return line.slice(start, index + EXCERPT_AFTER).trim();
}

function hostOf(url: string): string | undefined {
  const match = /^(?:(?:https?|wss?):)?\/\/(?:[^/@\s]*@)?([A-Za-z0-9.-]+)/i.exec(url);
  const host = match?.[1].toLowerCase();
  // A real host is dotted (or localhost); "http://." and "http://a" in a comment are not.
  return host && (host === "localhost" || /^(?:[a-z0-9-]+\.)+[a-z0-9-]+$/.test(host))
    ? host
    : undefined;
}

// The one privilege above the public level that one app may have, our own store: with it, the store
// asks the TV which certificate signed an app (docs/security-model.md, section 5).
const STORE_PRIVILEGE = "http://tizen.org/privilege/appmanager.certificate";

/** The privileges an entry lists, of those its widget asks for: all but the store's own one. */
export function entryPrivileges(id: string, asked: string[]): string[] {
  return id === "tizenshelf" ? asked.filter((name) => name !== STORE_PRIVILEGE) : asked;
}

function sortedUnique(values: Iterable<string>): string[] {
  return [...new Set(values)].sort();
}

// config.xml, read by the core's parseXml exactly as the TV's store reads it
// before it repacks the widget: any prefix, either quote style.
function configFacts(xml: string): {
  privileges: string[];
  hosts: string[];
  background: string[];
  services: string[];
  icons: string[];
} {
  const elements = parseXml(xml);
  const values = (local: string, attribute: string): string[] =>
    elements.flatMap((element) => {
      const value = element.local === local ? attributeOf(element, attribute) : undefined;
      return value ? [value] : [];
    });
  return {
    privileges: values("privilege", "name"),
    hosts: values("access", "origin").map((origin) =>
      origin === "*" ? "*" : (hostOf(origin) ?? origin)
    ),
    // The code of each tizen:service: its content's src.
    services: elements.flatMap((element) => {
      const parent = elements[element.parent] as (typeof elements)[number] | undefined;
      const src =
        element.local === "content" && parent?.local === "service"
          ? attributeOf(element, "src")
          : undefined;
      return src ? [src.replace(/^\.?\//, "")] : [];
    }),
    icons: elements.flatMap((element) =>
      element.local === "icon" && element.parent === 0
        ? [(attributeOf(element, "src") ?? "").replace(/^\.?\//, "")]
        : []
    ),
    // What starts the app without anyone opening it (the store's repack takes these away).
    background: elements.flatMap((element) => {
      if (element.local === "app-control") return ["app-control"];
      const key = element.local === "metadata" ? String(attributeOf(element, "key")) : "";
      if (/prelaunch|preview/i.test(key)) return [key];
      return ["on-boot", "auto-restart"].filter(
        (name) => (attributeOf(element, name) ?? "").toLowerCase() === "true"
      );
    })
  };
}

function manifestFacts(text: string): Record<string, string> | undefined {
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    const facts: Record<string, string> = {};
    for (const field of MANIFEST_FIELDS) {
      if (parsed[field] !== undefined) facts[field] = JSON.stringify(parsed[field]);
    }
    return facts;
  } catch {
    return undefined;
  }
}

const iconHash = (data: Buffer | undefined) =>
  data ? createHash("sha256").update(data).digest("hex") : "missing";

/** Scans a package given as file name to bytes (names relative to the package root). */
export function scanPackage(files: Map<string, Buffer>): ScanResult {
  const privileges: string[] = [];
  const hosts: string[] = [];
  const linkHosts: string[] = [];
  const declaredHosts: string[] = [];
  const findings: Finding[] = [];
  const services: string[] = [];
  let manifest: Record<string, string> | undefined;
  let icon: string | undefined;
  for (const [name, data] of [...files].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const fileHash = createHash("sha256").update(data).digest("hex").slice(0, 16);
    const found = (rule: Rule, excerpt: string, line?: number) => {
      findings.push({
        rule,
        file: name,
        fileHash,
        ...(line === undefined ? {} : { line }),
        excerpt
      });
    };
    if (isNative(name, data)) {
      found("native-binary", "native executable code");
      continue;
    }
    if (name === "config.xml") {
      // The bytes as UTF-8, as the store reads them; what it would refuse is a finding.
      try {
        const facts = configFacts(data.toString("utf8"));
        privileges.push(...facts.privileges);
        for (const name of facts.privileges) {
          if (!isPublicPrivilege(name)) found("partner-privilege", name);
        }
        for (const what of facts.background) found("background-start", what);
        services.push(...facts.services);
        icon = facts.icons.map((file) => iconHash(files.get(file))).join(" ");
        hosts.push(...facts.hosts);
        declaredHosts.push(...facts.hosts);
        // The store takes these away, so the app runs without them.
        for (const { what } of configXml.unknownParts(parseXml(data.toString("utf8"))))
          found("unknown-config", what.slice(0, EXCERPT_AFTER));
        configXml.checkOnlyManifest([...files.keys()]);
      } catch (error) {
        found("unreadable-config", (error as Error).message.slice(0, EXCERPT_AFTER));
      }
      continue;
    }
    const text = decode(data);
    if (isWebAssembly(name, data, text)) found("binary-data", WEBASSEMBLY);
    else if (text === null && !isMedia(name, data))
      found("binary-data", "not text and not a known media type");
    if (text === null) continue;
    if (name === "package.json") manifest = manifestFacts(text);
    const document = DOCUMENT.test(name);
    text.split(LINE_BREAK).forEach((line, index) => {
      for (const { rule, pattern } of LINE_RULES) {
        let count = 0;
        for (const match of line.matchAll(pattern)) {
          count += 1;
          if (count <= MAX_MATCHES_PER_LINE) found(rule, excerptAt(line, match.index), index + 1);
        }
        if (count > MAX_MATCHES_PER_LINE)
          found(
            rule,
            `more than ${String(MAX_MATCHES_PER_LINE)} matches: ${String(count)}`,
            index + 1
          );
      }
      if (
        (line.length > LONG_LINE && entropy(line) > ENTROPY_LIMIT) ||
        (line.length >= ESCAPE_MIN_LINE && escapeShare(line) > ESCAPE_SHARE)
      ) {
        found("obfuscation", line.slice(0, EXCERPT_AFTER), index + 1);
      }
      for (const match of line.matchAll(/(?:(?:https?|wss?):)?\/\/[^\s"'<>)\\]+/gi)) {
        // Protocol-relative addresses count only when a quote or bracket opens them.
        const before = match.index > 0 ? line[match.index - 1] : "";
        if (!/^(?:https?|wss?):/i.test(match[0]) && !/["'`(=]/.test(before)) continue;
        const host = hostOf(match[0]);
        if (!host || NAMESPACE_HOSTS.includes(host)) continue;
        const link =
          document || LINK_BEFORE.test(line.slice(Math.max(0, match.index - 12), match.index));
        (link ? linkHosts : hosts).push(host);
      }
    });
  }
  const internet = (host: string) => host === "*" || (!isLoopback(host) && !isHomeNetwork(host));
  return {
    privileges: sortedUnique(privileges),
    hosts: sortedUnique(hosts.filter(internet)),
    linkHosts: sortedUnique(linkHosts.filter((host) => internet(host) && !hosts.includes(host))),
    homeNetwork: sortedUnique(hosts.filter(isHomeNetwork)),
    declaredHosts: sortedUnique(declaredHosts),
    findings,
    ...(manifest || icon ? { manifest: { ...manifest, ...(icon ? { icon } : {}) } } : {}),
    effects: effectsOf(files, findings, hosts.filter(isHomeNetwork), services, manifest)
  };
}

// A launch of an app (this one, brought back to the front) from code that runs without a page.
const LAUNCH = /\btizen\s*\.\s*application\s*\.\s*launch(?:AppControl)?\s*\(/;
// A server bound to this TV alone: other devices cannot reach it.
const LOOPBACK_BIND = /127\.0\.0\.1|["'`]localhost["'`]|::1/;

function effectsOf(
  files: Map<string, Buffer>,
  findings: Finding[],
  home: string[],
  services: string[],
  manifest: Record<string, string> | undefined
): Effect[] {
  const serviceFile = manifest?.serviceFile
    ? (JSON.parse(manifest.serviceFile) as unknown)
    : undefined;
  if (typeof serviceFile === "string") services.push(serviceFile.replace(/^\.?\//, ""));
  const effects: Effect[] = [];
  // Only a service runs Node, so only its code can serve: its entry files and a services folder.
  const serviceCode = (file: string) =>
    services.includes(file) || file.split("/").some((part) => /^services?$/i.test(part));
  // listen( with no address, or any address but this TV's own, is open to the home network. A
  // commented example (a bundled library's documentation) serves nothing.
  const listens = findings.some(
    (finding) =>
      finding.rule === "server" &&
      serviceCode(finding.file) &&
      /\.listen\s*\(/.test(finding.excerpt) &&
      !/^\s*(?:\*|\/\/)/.test(finding.excerpt) &&
      !LOOPBACK_BIND.test(finding.excerpt)
  );
  if (listens) effects.push("listens");
  // The TV's wildcard address names no device; a server's bind is judged above.
  if (home.some((host) => host !== "0.0.0.0")) effects.push("home-network");
  const comesForward = services.some((path) =>
    LAUNCH.test(decode(files.get(path) ?? Buffer.alloc(0)) ?? "")
  );
  if (comesForward) effects.push("comes-forward");
  if (services.length > 0 || manifest?.packageType === '"service"') effects.push("service");
  return effects.sort();
}

/** Reads every file under `dir`; a link or special file is refused, as the unpacker never makes one. */
export function readPackageDir(dir: string): Map<string, Buffer> {
  const files = new Map<string, Buffer>();
  const walk = (relative: string) => {
    for (const name of readdirSync(join(dir, relative)).sort()) {
      const path = relative ? `${relative}/${name}` : name;
      const stat = lstatSync(join(dir, path));
      if (stat.isDirectory()) walk(path);
      else if (stat.isFile()) files.set(path, readFileSync(join(dir, path)));
      else throw new Error(`The package holds a link or a special file: ${path}`);
    }
  };
  walk("");
  return files;
}
