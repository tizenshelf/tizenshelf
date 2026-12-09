// SPDX-License-Identifier: GPL-3.0-only
// The privileges an app has on the TV beyond what its entry declares, where people see them. Apart
// from catalog.ts and packer.ts, so the store's page carries only this.

/** A module's service needs its own private folder, which a TV gives only with these. */
export const MODULE_FILE_PRIVILEGES = [
  "http://tizen.org/privilege/filesystem.read",
  "http://tizen.org/privilege/filesystem.write"
];

/** The privileges an app's page lists: its entry's, and for a module its own folder. */
export function listedPrivileges(entry: { kind: string; privileges: string[] }): string[] {
  if (entry.kind === "wgt") return entry.privileges;
  return entry.privileges.concat(
    MODULE_FILE_PRIVILEGES.filter(function (name) {
      return entry.privileges.indexOf(name) < 0;
    })
  );
}
