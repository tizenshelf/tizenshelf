// SPDX-License-Identifier: GPL-3.0-only
// Where the store on a TV says whether it can install, and what it says (docs/handoff.md, "Ready").
// The store answers it and the installers ask it: both sides read these lines.

/** The store's port on the TV's address (its phone page), and where it says whether it can install (docs/handoff.md). */
export const READY_PORT = 2792;
export const READY_PATH = "/ready";

/** The store's answer at READY_PATH: whether the TV takes the store's own connection; null for any other text. */
export function parseReady(text: string): boolean | null {
  const said = /^\{"v":1,"tv":(true|false)\}$/.exec(text);
  return said ? said[1] === "true" : null;
}
