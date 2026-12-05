// SPDX-License-Identifier: GPL-3.0-only
// TizenBrew module names (npm/, gh/, url/) and the package.json manifests of modules.

import { codedError } from "./errors";

export type ModuleSpec =
  | { type: "npm"; name: string; version?: string }
  | { type: "gh"; owner: string; repo: string; ref?: string }
  | { type: "url"; base: string };

export interface ModuleManifest {
  packageType: "app" | "mods" | "service";
  appName: string;
  appPath?: string;
  websiteURL?: string;
  main?: string;
  serviceFile?: string;
  keys?: string[];
  evaluateScriptOnDocumentStart?: boolean;
  version: string;
  name: string;
}

export const NPM_NAME = /^(?:@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~-][a-z0-9._~-]*$/;
export const NPM_VERSION = /^[A-Za-z0-9][A-Za-z0-9._+~-]*$/;
const GH_OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/;
const GH_REPO = /^[A-Za-z0-9._-]+$/;
const GH_REF = /^[A-Za-z0-9._+\-/]+$/;
const BASE_URL = /^https:\/\/[^\s"<>?#]+$/;

function badSpec(text: string, why: string): Error {
  return codedError("MODULE_SPEC_INVALID", `"${text.slice(0, 80)}" is not a module name: ${why}`);
}

// "name@version" or "name": the version starts at the last @ that is not the scope's.
function splitVersion(rest: string): [string, string | undefined] {
  const at = rest.lastIndexOf("@");
  return at > 0 ? [rest.slice(0, at), rest.slice(at + 1)] : [rest, undefined];
}

/** Reads TizenBrew's module names: npm/name, npm/@scope/name, gh/owner/repo, each with an optional @version or @ref, and url/https://base. */
export function parseModuleSpec(text: string): ModuleSpec {
  const value = text.trim();
  const slash = value.indexOf("/");
  const kind = slash < 0 ? value : value.slice(0, slash);
  const rest = slash < 0 ? "" : value.slice(slash + 1);
  if (kind === "npm") {
    const [name, version] = splitVersion(rest);
    if (!NPM_NAME.test(name)) throw badSpec(text, "the npm package name is not valid");
    if (version !== undefined && !NPM_VERSION.test(version))
      throw badSpec(text, "the version is not valid");
    return version === undefined ? { type: "npm", name } : { type: "npm", name, version };
  }
  if (kind === "gh") {
    const [path, ref] = splitVersion(rest);
    const parts = path.split("/");
    if (
      parts.length !== 2 ||
      !GH_OWNER.test(parts[0]) ||
      !GH_REPO.test(parts[1]) ||
      parts[1] === ".."
    ) {
      throw badSpec(text, "expected gh/<owner>/<repo>");
    }
    if (ref !== undefined && (!GH_REF.test(ref) || ref.includes("..")))
      throw badSpec(text, "the ref is not valid");
    const spec = { type: "gh" as const, owner: parts[0], repo: parts[1] };
    return ref === undefined ? spec : { ...spec, ref };
  }
  if (kind === "url") {
    if (!BASE_URL.test(rest)) throw badSpec(text, "expected url/https://...");
    return { type: "url", base: trimSlashes(rest) };
  }
  throw badSpec(text, "it must start with npm/, gh/ or url/");
}

/** `text` without its trailing slashes (a loop: /\/+$/ is quadratic on a long run of slashes). */
export function trimSlashes(text: string): string {
  let end = text.length;
  while (text.charAt(end - 1) === "/") end--;
  return text.slice(0, end);
}

function cleanPath(path: string): string {
  const segments = path.split("/");
  const bad =
    path === "" ||
    path.includes("\\") ||
    path.includes("\0") ||
    segments.some(function (segment) {
      return segment === "" || segment === "." || segment === "..";
    });
  if (bad)
    throw codedError(
      "MODULE_SPEC_INVALID",
      "A module file path must stay inside the module: " + path
    );
  return segments.map(encodeURIComponent).join("/");
}

/** Where a file of the module is served from: jsDelivr for npm and gh, the base for url. */
export function moduleFileUrl(spec: ModuleSpec, path: string): string {
  const file = cleanPath(path);
  if (spec.type === "npm") {
    return `https://cdn.jsdelivr.net/npm/${spec.name}${spec.version === undefined ? "" : "@" + spec.version}/${file}`;
  }
  if (spec.type === "gh") {
    return `https://cdn.jsdelivr.net/gh/${spec.owner}/${spec.repo}${spec.ref === undefined ? "" : "@" + spec.ref}/${file}`;
  }
  return `${spec.base}/${file}`;
}

function invalid(field: string, why: string): Error {
  return codedError("MODULE_INVALID", `package.json: ${field} ${why}`);
}

function stringField(source: Record<string, unknown>, field: string): string {
  const value = source[field];
  if (typeof value !== "string" || value === "") throw invalid(field, "is missing or not a text");
  return value;
}

function optionalString(source: Record<string, unknown>, field: string): string | undefined {
  return source[field] === undefined ? undefined : stringField(source, field);
}

/** Reads and checks a module's package.json, naming the field that is missing for its packageType. */
export function readModuleManifest(packageJson: Buffer): ModuleManifest {
  let parsed: unknown;
  try {
    parsed = JSON.parse(packageJson.toString("utf8"));
  } catch {
    throw codedError("MODULE_INVALID", "package.json is not valid JSON");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw codedError("MODULE_INVALID", "package.json is not an object");
  }
  const source = parsed as Record<string, unknown>;
  const packageType = source.packageType;
  if (packageType !== "app" && packageType !== "mods" && packageType !== "service") {
    throw invalid("packageType", "must be app, mods or service");
  }
  const manifest: ModuleManifest = {
    packageType,
    appName: stringField(source, "appName"),
    version: stringField(source, "version"),
    name: stringField(source, "name")
  };
  // Both end up in generated pages and logs: plain characters only.
  if (!/^[0-9A-Za-z.+_-]{1,40}$/.test(manifest.version))
    throw invalid("version", "has characters a version does not have");
  if (!/^[@0-9A-Za-z._/~-]{1,214}$/.test(manifest.name))
    throw invalid("name", "is not a package name");
  if (packageType === "app") manifest.appPath = stringField(source, "appPath");
  if (packageType === "mods") {
    manifest.websiteURL = stringField(source, "websiteURL");
    manifest.main = stringField(source, "main");
    if (!/^https?:\/\//.test(manifest.websiteURL))
      throw invalid("websiteURL", "must be an http or https address");
  }
  const serviceFile =
    packageType === "service"
      ? stringField(source, "serviceFile")
      : optionalString(source, "serviceFile");
  if (serviceFile !== undefined) manifest.serviceFile = serviceFile;
  if (source.keys !== undefined) {
    const keys = source.keys;
    if (!Array.isArray(keys) || !keys.every((key) => typeof key === "string")) {
      throw invalid("keys", "must be a list of key names");
    }
    manifest.keys = keys;
  }
  if (source.evaluateScriptOnDocumentStart !== undefined) {
    if (typeof source.evaluateScriptOnDocumentStart !== "boolean") {
      throw invalid("evaluateScriptOnDocumentStart", "must be true or false");
    }
    manifest.evaluateScriptOnDocumentStart = source.evaluateScriptOnDocumentStart;
  }
  return manifest;
}
