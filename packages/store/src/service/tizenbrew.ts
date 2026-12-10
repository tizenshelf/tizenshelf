// SPDX-License-Identifier: GPL-3.0-only
// TizenBrew's module list, as the page shows it beside the store's own apps.

import { readUntrusted } from "./state";
import { contains } from "./util";

export const TIZENBREW_FILE = "/home/owner/share/tizenbrewConfig.json";
const MODULE_SOURCE =
  /^(npm\/[A-Za-z0-9@._/-]{1,100}|gh\/[A-Za-z0-9._-]{1,40}\/[A-Za-z0-9._-]{1,100})$/;

function moduleSources(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return (value as unknown[]).filter(function (item): item is string {
    return typeof item === "string" && MODULE_SOURCE.test(item);
  });
}

/**
 * TizenBrew's config is read as untrusted input (any app can write the shared folder): `modules`
 * is a list of "npm/<name>" or "gh/<owner>/<repo>"; `autoLaunchModules` names the ones it starts.
 * The shape is taken from TizenBrew's docs, not checked against a real TV's file.
 */
export function readTizenbrew(file: string): unknown {
  const raw = readUntrusted(file, 256 * 1024);
  if (raw === null) return null;
  let data: { modules?: unknown; autoLaunchModules?: unknown };
  try {
    data = JSON.parse(raw.toString("utf8")) as typeof data;
  } catch {
    return null;
  }
  const auto = moduleSources(data.autoLaunchModules);
  return {
    modules: moduleSources(data.modules)
      .slice(0, 100)
      .map(function (source) {
        return {
          id: source,
          name: source.slice(source.lastIndexOf("/") + 1),
          source: source,
          autolaunch: contains(auto, source)
        };
      })
  };
}
