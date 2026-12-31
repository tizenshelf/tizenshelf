// SPDX-License-Identifier: GPL-3.0-only
// The privileges an app has on the TV beyond what its entry declares, where people see them. Apart
// from catalog.ts and packer.ts, so the store's page carries only this.

/** A module's service needs its own private folder, which a TV gives only with these. */
export const MODULE_FILE_PRIVILEGES = [
  "http://tizen.org/privilege/filesystem.read",
  "http://tizen.org/privilege/filesystem.write"
];

/** What the packer gives every module, on top of its entry's. */
export const RUNTIME_PRIVILEGES = [
  "http://tizen.org/privilege/internet",
  "http://tizen.org/privilege/application.launch",
  "http://tizen.org/privilege/tv.inputdevice"
].concat(MODULE_FILE_PRIVILEGES);

/** A repacked widget gets only what its page and the notice service need to talk to each other. */
export const REPACK_PRIVILEGES = ["http://tizen.org/privilege/application.launch"];

/** The privileges an app's page lists: its entry's, and what the packer adds to its kind (a .tpk: nothing). */
export function listedPrivileges(entry: { kind: string; privileges: string[] }): string[] {
  if (entry.kind === "tpk") return entry.privileges;
  const added = entry.kind === "wgt" ? REPACK_PRIVILEGES : RUNTIME_PRIVILEGES;
  return entry.privileges.concat(
    added.filter(function (name) {
      return !entry.privileges.includes(name);
    })
  );
}
