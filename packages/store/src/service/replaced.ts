// SPDX-License-Identifier: GPL-3.0-only
// Tizen 6.0 runs a web service inside the TV's shared web service process and keeps it loaded when
// its package is updated: the old store's code keeps the port, and the new store's page talks to
// it. The service ends itself once its own config.xml names a version other than its own.

const LOOK_MS = 2000;
// The helper's install and its wait for the new store (START_WAIT_MS 120 s) are long over by then.
const LOOKS = 300;

export interface ReplacedDeps {
  /** The version this code was loaded as. */
  own: string;
  /** The version in config.xml now ("" while it cannot be read). */
  installed(): string;
  end(version: string): void;
  /** Ends the looks (the update failed, or the old version came back). */
  gaveUp(): void;
  later(fn: () => void, ms: number): void;
}

export function endWhenReplaced(d: ReplacedDeps): void {
  let left = LOOKS;
  const look = function (): void {
    const installed = d.installed();
    left -= 1;
    if (d.own && installed && installed !== d.own) d.end(installed);
    else if (left > 0) d.later(look, LOOK_MS);
    else d.gaveUp();
  };
  d.later(look, LOOK_MS);
}
