// SPDX-License-Identifier: GPL-3.0-only
// settings.json: quiet hours, the unreviewed switch, language, early group, first-run state, and
// the store version whose "What is new" was shown.

import { codedError } from "@tizenshelf/core/dist/errors";
import { readJson, writeJsonAtomic } from "./state";

export interface Settings {
  /** Local time, "HH:MM": automatic updates run from here ... */
  quietStart: string;
  /** ... until here (the next morning when it is earlier than the start). */
  quietEnd: string;
  /** Show apps nobody has reviewed. */
  unreviewed: boolean;
  language: string;
  /** Get new versions 24 hours before everyone. */
  earlyGroup: boolean;
  /** The update rule a newly installed app starts with. */
  defaultPolicy: "auto" | "ask" | "manual";
  /** The first-run screens were finished. */
  firstRunDone: boolean;
  /** The page showed its one invitation to scan the phone's code. */
  phoneInvited: boolean;
  /** The store version whose "What is new" the page showed ("" for none). */
  newShown: string;
  /** Apps can be tried before they are in the catalog, and a computer can send them. */
  testing: boolean;
}

export interface SettingsStore {
  get: () => Settings;
  /** Validates and saves; throws BAD_REQUEST for a key or value it does not know. */
  patch(change: Record<string, unknown>): Settings;
}

export const DEFAULT_SETTINGS: Settings = {
  quietStart: "23:30",
  quietEnd: "07:00",
  unreviewed: true,
  language: "auto",
  earlyGroup: false,
  defaultPolicy: "ask",
  firstRunDone: false,
  phoneInvited: false,
  newShown: "",
  testing: false
};

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
// "auto" follows the TV; otherwise a code of the page's languages: "it", "pt-BR", "sr-Latn".
const LANGUAGE = /^(auto|[a-z]{2,3}(-[A-Za-z]{2,4})?)$/;
const VERSION = /^[0-9A-Za-z.+-]{0,40}$/;

function bad(key: string): Error {
  return codedError("BAD_REQUEST", "The setting " + key + " has a value that is not allowed");
}

function checked(key: keyof Settings, value: unknown): Settings[keyof Settings] {
  switch (key) {
    case "quietStart":
    case "quietEnd":
      if (typeof value !== "string" || !TIME.test(value)) throw bad(key);
      return value;
    case "language":
      if (typeof value !== "string" || !LANGUAGE.test(value)) throw bad(key);
      return value;
    case "newShown":
      if (typeof value !== "string" || !VERSION.test(value)) throw bad(key);
      return value;
    case "defaultPolicy":
      if (value !== "auto" && value !== "ask" && value !== "manual") throw bad(key);
      return value;
    case "firstRunDone":
    case "phoneInvited":
    case "unreviewed":
    case "earlyGroup":
    case "testing":
      if (typeof value !== "boolean") throw bad(key);
      return value;
  }
}

/** `earlierVersionRan`: an earlier version of the store ran on this TV, so it is set up. */
export function createSettings(file: string, earlierVersionRan: boolean): SettingsStore {
  const saved = readJson<Partial<Settings> | null>(file, null);
  // A settings file without firstRunDone is from a store in use before first run existed: that
  // store is set up. Only a TV with no settings file and no earlier store is a fresh install.
  let current: Settings = {
    ...DEFAULT_SETTINGS,
    firstRunDone: saved !== null || earlierVersionRan,
    // (the invitation is for a new store, too)
    phoneInvited: saved !== null || earlierVersionRan
  };
  (Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]).forEach(function (key) {
    try {
      if (saved?.[key] !== undefined) {
        (current as unknown as Record<string, unknown>)[key] = checked(key, saved[key]);
      }
    } catch {
      // A damaged value falls back to the default.
    }
  });
  // (written once: from the next start the store's own record names this version)
  if (saved === null && earlierVersionRan) {
    try {
      writeJsonAtomic(file, current);
    } catch {
      // A full disk: the next change of a setting writes it.
    }
  }
  return {
    get: function () {
      return { ...current };
    },
    patch: function (change) {
      const next: Settings = { ...current };
      Object.keys(change).forEach(function (key) {
        if (!Object.prototype.hasOwnProperty.call(DEFAULT_SETTINGS, key)) {
          throw codedError("BAD_REQUEST", "There is no setting " + key);
        }
        (next as unknown as Record<string, unknown>)[key] = checked(
          key as keyof Settings,
          change[key]
        );
      });
      current = next;
      writeJsonAtomic(file, current);
      return { ...current };
    }
  };
}
