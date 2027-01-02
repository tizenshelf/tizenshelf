// SPDX-License-Identifier: GPL-3.0-only
// Writes and reads the config.xml of a Tizen TV widget.

// The shape follows the first widget installed on a real TV. readConfigXml reads through the
// strict parseXml, like the packer and the catalog's scanner, so all three
// see the same application, name and privileges.

import { codedError } from "./errors";
import { attributeOf, namespaceOf, parseXml, type XmlElement } from "./xml";

/**
 * The metadata that names the catalog's version of an app: its widget version only counts the
 * installs. A store that has no record of the app reads it from the TV.
 */
export const VERSION_KEY = "tizenshelf.version";

/** The metadata that names where a tried app is from, so that a store without its record knows it. */
export const TRIAL_KEY = "tizenshelf.trial";

function metadata(key: string, value: string): string {
  return '  <tizen:metadata key="' + key + '" value="' + escapeXml(value) + '"/>';
}

/** The lines of the store's own metadata; `trial` only for a tried app. */
export function storeMetadata(version: string, trial?: string): string[] {
  const lines = [metadata(VERSION_KEY, version)];
  return trial === undefined ? lines : lines.concat(metadata(TRIAL_KEY, trial));
}

export interface WidgetConfig {
  /** 10 characters, [A-Za-z0-9]. */
  packageId: string;
  /** The tile name. */
  appName: string;
  /** x.y.z, each part 0-255 as Tizen requires. */
  version: string;
  /** The app's version in the catalog. */
  catalogVersion?: string;
  /** Where a tried app is from (TRIAL_KEY). */
  trial?: string;
  /** An https URL. */
  widgetId: string;
  /** The start page inside the widget. */
  contentSrc: string;
  icon: string;
  /** Full privilege URIs. */
  privileges: string[];
  /** "*" or https origins. */
  accessOrigins: string[];
  allowNavigation: string[];
  /** tizen:content-security-policy */
  csp?: string;
  /** The id defaults to `<packageId>.Svc`; `more` are other ids that start the same file. */
  service?: { id?: string; more?: string[]; src: string; name: string };
  /** Defaults to "2.3". */
  requiredVersion?: string;
}

export type ReadConfig = Pick<
  WidgetConfig,
  "packageId" | "appName" | "version" | "privileges" | "csp"
> & {
  /** The tizen:application id: what the TV launches and reports, such as "Abc123defg.NuvioTV". */
  appId?: string;
};

const ENTITIES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&apos;"
};

function escapeXml(text: string): string {
  return text.replace(/[&<>"']/g, function (char) {
    return ENTITIES[char];
  });
}

function validVersion(version: string): boolean {
  const parts = version.split(".");
  return parts.length === 3 && parts.every((part) => /^\d+$/.test(part) && Number(part) <= 255);
}

const ORIGIN = /^(\*|https:\/\/[^\s"<>]+)$/;
const WIDGET_ID = /^https:\/\/[^\s"<>]+$/;
// Tizen's own privileges and Samsung's TV ones, as full URIs.
const PRIVILEGE = /^http:\/\/(?:tizen\.org|developer\.samsung\.com)\/privilege\/[a-z0-9.]+$/;

function invalid(message: string): Error {
  return codedError("CONFIG_INVALID", message);
}

function checkAll(values: string[], pattern: RegExp, what: string): void {
  values.forEach(function (value) {
    if (!pattern.test(value)) throw invalid("Not a valid " + what + ": " + value);
  });
}

export function buildConfigXml(config: WidgetConfig): string {
  if (!/^[A-Za-z0-9]{10}$/.test(config.packageId)) {
    throw codedError("CONFIG_INVALID", "The package id must be 10 letters or digits");
  }
  if (!validVersion(config.version)) {
    throw codedError("CONFIG_INVALID", "The version must be x.y.z with each part 0 to 255");
  }
  if (!WIDGET_ID.test(config.widgetId)) throw invalid("The widget id must be an https URL");
  checkAll(config.accessOrigins, ORIGIN, "access origin");
  checkAll(config.allowNavigation, ORIGIN, "navigation origin");
  checkAll(config.privileges, PRIVILEGE, "privilege");
  const pkg = config.packageId;
  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<widget xmlns:tizen="http://tizen.org/ns/widgets" xmlns="http://www.w3.org/ns/widgets" id="' +
      escapeXml(config.widgetId) +
      '" version="' +
      config.version +
      '" viewmodes="maximized">',
    '  <tizen:application id="' +
      pkg +
      '.App" package="' +
      pkg +
      '" required_version="' +
      escapeXml(config.requiredVersion || "2.3") +
      '"/>',
    '  <content src="' + escapeXml(config.contentSrc) + '"/>'
  ];
  if (config.service) lines.push('  <feature name="http://tizen.org/feature/web.service"/>');
  lines.push(
    '  <icon src="' + escapeXml(config.icon) + '"/>',
    "  <name>" + escapeXml(config.appName) + "</name>"
  );
  config.accessOrigins.forEach(function (origin) {
    lines.push('  <access origin="' + escapeXml(origin) + '" subdomains="true"/>');
  });
  if (config.allowNavigation.length) {
    lines.push(
      "  <tizen:allow-navigation>" +
        escapeXml(config.allowNavigation.join(" ")) +
        "</tizen:allow-navigation>"
    );
  }
  if (config.csp) {
    lines.push(
      "  <tizen:content-security-policy>" +
        escapeXml(config.csp) +
        "</tizen:content-security-policy>"
    );
  }
  config.privileges.forEach(function (privilege) {
    lines.push('  <tizen:privilege name="' + escapeXml(privilege) + '"/>');
  });
  if (config.catalogVersion !== undefined) {
    lines.push(...storeMetadata(config.catalogVersion, config.trial));
  }
  const service = config.service;
  if (service) {
    [service.id || pkg + ".Svc"].concat(service.more || []).forEach(function (id) {
      lines.push(
        '  <tizen:service id="' +
          escapeXml(id) +
          '" type="ui" auto-restart="false" on-boot="false">',
        '    <tizen:content src="' + escapeXml(service.src) + '"/>',
        "    <tizen:name>" + escapeXml(service.name) + "</tizen:name>",
        "    <tizen:description>" + escapeXml(service.name) + "</tizen:description>",
        '    <tizen:category name="http://tizen.org/category/service"/>',
        "  </tizen:service>"
      );
    });
  }
  lines.push(
    '  <tizen:profile name="tv-samsung"/>',
    '  <tizen:setting screen-orientation="landscape" context-menu="enable" background-support="enable" encryption="disable" install-location="auto"/>',
    "</widget>",
    ""
  );
  return lines.join("\n");
}

// The files from which a TV installs a package of another kind, or a change to an installed one.
const OTHER_MANIFESTS = ["tizen-manifest.xml", "res/wgt/config.xml", "delta_info.xml"];

/**
 * Throws when a widget has a manifest besides the config.xml at its root, given the names of its
 * files: the TV may install by that one, and people are shown config.xml. Letter case does not
 * count, and neither may such a name be a folder.
 */
export function checkOnlyManifest(names: string[]): void {
  names.forEach(function (name) {
    const path = name.toLowerCase() + "/";
    const other = OTHER_MANIFESTS.find(function (manifest) {
      return path.startsWith(manifest + "/");
    });
    if (other) throw codedError("PACK_INVALID", "The widget has a second manifest: " + other);
  });
}

const NAMESPACES: Record<string, string> = {
  "http://www.w3.org/ns/widgets": "w",
  "http://tizen.org/ns/widgets": "t"
};
const RESUME = "http://samsung.com/appcontrol/operation/eden_resume";
const SAMSUNG_METADATA = "http://samsung.com/tv/metadata/";

interface KnownPart {
  /** Its attributes; none are named for what the packer writes anew. */
  attributes?: string[];
  /** The one attribute whose values are listed too. */
  values?: [string, string[]];
  once?: boolean;
}

const WIDGET_ATTRIBUTES = ["id", "version", "viewmodes", "width", "height"];
// What a widget may say in its config.xml, by namespace and name; nothing else reaches the TV.
// A new app may need another harmless part: it is added here, with what it does looked up first.
const KNOWN_PARTS: Record<string, KnownPart | undefined> = {
  "w:name": { attributes: ["short", "xml:lang"] },
  "w:description": { attributes: ["xml:lang"] },
  "w:author": { attributes: ["href", "email"] },
  "w:icon": { attributes: ["src"] },
  "w:content": { attributes: ["src"], once: true },
  "w:feature": {
    attributes: ["name"],
    values: [
      "name",
      [
        "http://tizen.org/feature/screen.size.all",
        "http://tizen.org/feature/screen.size.normal.1080.1920",
        "http://tizen.org/feature/web.service"
      ]
    ]
  },
  "w:access": {},
  "t:privilege": {},
  "t:allow-navigation": {},
  "t:application": { attributes: ["id", "package", "required_version", "launch_mode"] },
  "t:profile": { attributes: ["name"], once: true },
  "t:content-security-policy": { attributes: [] },
  "t:setting": {
    attributes: [
      "screen-orientation",
      "context-menu",
      "background-support",
      "encryption",
      "install-location",
      "hwkey-event",
      "pointing-device-support"
    ]
  },
  "t:metadata": {
    attributes: ["key", "value"],
    values: [
      "key",
      [
        "http://tizen.org/metadata/app_ui_type/base_screen_resolution",
        SAMSUNG_METADATA + "devel.api.version",
        SAMSUNG_METADATA + "floating.navigation",
        SAMSUNG_METADATA + "gamepad",
        SAMSUNG_METADATA + "multiscreen.support",
        SAMSUNG_METADATA + "prelaunch.support",
        SAMSUNG_METADATA + "use.network",
        SAMSUNG_METADATA + "use.preview",
        SAMSUNG_METADATA + "use.voiceguide"
      ]
    ]
  },
  "t:service": { attributes: ["id", "type", "on-boot", "auto-restart"] },
  "t:service/t:content": { attributes: ["src"] },
  "t:service/t:name": { attributes: ["xml:lang"] },
  "t:service/t:description": { attributes: ["xml:lang"] },
  "t:service/t:icon": { attributes: ["src"] },
  "t:service/t:category": {
    attributes: ["name"],
    values: ["name", ["http://tizen.org/category/service"]]
  },
  "t:app-control": { attributes: [] },
  "t:app-control/t:src": { attributes: ["name", "reload"] },
  "t:app-control/t:operation": {
    attributes: ["name"],
    values: ["name", [RESUME]]
  }
};

// (Node 4 has no Array.prototype.includes)
function isOneOf(list: string[], value: string): boolean {
  return list.some(function (item) {
    return item === value;
  });
}

/** An element or attribute that is not in KNOWN_PARTS, and its span in the text. */
export interface UnknownPart {
  what: string;
  start: number;
  end: number;
}

/** What a widget's config.xml holds beside the known parts. Of an unknown element, only itself. */
export function unknownParts(elements: XmlElement[]): UnknownPart[] {
  const unknown: UnknownPart[] = [];
  const seen: Record<string, boolean> = {};
  // The path of each known element; the root's is empty.
  const paths: (string | undefined)[] = [];
  // An app-control without its operation would be a broken part: it goes as a whole.
  const answersOther = function (index: number): boolean {
    for (let i = index + 1; i < elements.length && elements[i].start < elements[index].end; i += 1)
      if (elements[i].local === "operation" && attributeOf(elements[i], "name") !== RESUME)
        return true;
    return false;
  };
  const checkAttributes = function (element: XmlElement, known: string[]): void {
    element.attributes.forEach(function (attribute) {
      if (/^xmlns(?::|$)/.test(attribute.name) || isOneOf(known, attribute.name)) return;
      unknown.push({
        what: `${attribute.name} of ${element.name}`,
        start: attribute.start,
        end: attribute.end
      });
    });
  };
  elements.forEach(function (element, index) {
    if (index === 0) {
      paths[0] = "";
      checkAttributes(element, WIDGET_ATTRIBUTES);
      return;
    }
    const above = paths[element.parent];
    if (above === undefined) return;
    const namespace = NAMESPACES[namespaceOf(elements, element) ?? ""] as string | undefined;
    const path = `${above && above + "/"}${String(namespace)}:${element.local}`;
    const part = Object.prototype.hasOwnProperty.call(KNOWN_PARTS, path)
      ? KNOWN_PARTS[path]
      : undefined;
    const value = part?.values && (attributeOf(element, part.values[0]) ?? "");
    const listed = value === undefined || isOneOf(part?.values?.[1] ?? [], value);
    const other = element.local === "app-control" && answersOther(index);
    if (!part || !listed || other || (part.once && seen[path])) {
      unknown.push({
        what: value === undefined ? element.name : `${element.name} ${value}`,
        start: element.start,
        end: element.end
      });
      return;
    }
    seen[path] = true;
    paths[index] = path;
    if (part.attributes) checkAttributes(element, part.attributes);
  });
  return unknown;
}

export function readConfigXml(xml: string): ReadConfig {
  const elements = parseXml(xml);
  const root = elements[0];
  // An application element under any prefix: the TV's parser reads namespaces, not prefixes.
  const applications = elements.filter(function (element) {
    return element.local === "application";
  });
  if (root.local !== "widget" || applications.length !== 1) {
    throw codedError("CONFIG_INVALID", "The config.xml must have exactly one tizen:application");
  }
  const name = elements.find(function (element) {
    return element.parent === 0 && element.name === "name";
  });
  const packageId = attributeOf(applications[0], "package");
  const version = attributeOf(root, "version");
  if (!packageId || !version || !name) {
    throw codedError("CONFIG_INVALID", "The config.xml has no package, version or name");
  }
  const privileges: string[] = [];
  elements.forEach(function (element) {
    const privilege = element.local === "privilege" ? attributeOf(element, "name") : undefined;
    if (privilege) privileges.push(privilege);
  });
  const csp = elements.find(function (element) {
    return element.local === "content-security-policy";
  });
  const read: ReadConfig = {
    packageId: packageId,
    appName: name.text.trim(),
    version: version,
    privileges: privileges
  };
  if (csp) read.csp = csp.text.trim();
  const appId = attributeOf(applications[0], "id");
  if (appId) read.appId = appId;
  return read;
}
