// SPDX-License-Identifier: GPL-3.0-only
// The phones that a person let in, and the six digits of the phone page's address. Both stay over
// a restart, so a phone comes back tomorrow without a scan. A phone that nobody uses for 30 days is
// forgotten. "Forget phones" ends all of them and makes new digits, so an old address opens nothing.

import { createRemembered, type Remembered } from "./remembered";
import { readJson, writeJsonAtomic } from "./state";

export interface Phones extends Remembered {
  /** The six digits of the address. */
  digits: () => string;
}

export function createPhones(d: {
  /** The store's private data folder. */
  dir: string;
  now: () => Date;
  makeDigits: () => string;
}): Phones {
  const file = d.dir + "/phone-address.json";
  const known = createRemembered(d.dir + "/phones.json", d.now);
  let digits = "";

  const renew = function (): void {
    digits = d.makeDigits();
    writeJsonAtomic(file, { digits: digits });
  };
  return {
    ...known,
    digits: function () {
      if (digits === "") {
        const saved = readJson<{ digits?: unknown } | null>(file, null)?.digits;
        if (typeof saved === "string" && /^[0-9]{6}$/.test(saved)) return (digits = saved);
        try {
          renew();
        } catch {
          // A full disk: these digits hold until the service ends.
        }
      }
      return digits;
    },
    forget: function () {
      known.forget();
      renew();
    }
  };
}
