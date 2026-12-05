// SPDX-License-Identifier: GPL-3.0-only
// settings.json: quiet hours, the unreviewed switch, language, early group, autolaunch.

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
  /** Start the store with the TV. */
  autolaunch: boolean;
  /** App id prefixes of apps that must not be interrupted (video apps), beside every app the store packed. */
  busyPrefixes: string[];
  /** The update rule a newly installed app starts with. */
  defaultPolicy: "auto" | "ask" | "manual";
  /** The first-run screens were finished. */
  firstRunDone: boolean;
}

export interface SettingsStore {
  get: () => Settings;
  /** Validates and saves; throws BAD_REQUEST for a key or value it does not know. */
  patch(change: Record<string, unknown>): Settings;
}

export const DEFAULT_SETTINGS: Settings = {
  quietStart: "23:30",
  quietEnd: "07:00",
  unreviewed: false,
  language: "auto",
  earlyGroup: false,
  autolaunch: false,
  defaultPolicy: "ask",
  firstRunDone: false,
  // The TV's viewer and the video apps whose app ids are known (YouTube, Netflix, Prime Video,
  // Disney+): nothing is installed while they run. The page lets the person add more.
  busyPrefixes: [
    "org.tizen.tv-viewer",
    "111299001912",
    "3201907018807",
    "3201512006785",
    "MCmYXNxgcu"
  ]
};

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
// "auto" follows the TV; otherwise a code of the page's languages: "it", "pt-BR", "sr-Latn", "tlh".
const LANGUAGE = /^(auto|[a-z]{2,3}(-[A-Za-z]{2,4})?)$/;
const PREFIX = /^[A-Za-z0-9._-]{1,60}$/;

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
    case "defaultPolicy":
      if (value !== "auto" && value !== "ask" && value !== "manual") throw bad(key);
      return value;
    case "firstRunDone":
    case "unreviewed":
    case "earlyGroup":
    case "autolaunch":
      if (typeof value !== "boolean") throw bad(key);
      return value;
    case "busyPrefixes":
      if (
        !Array.isArray(value) ||
        value.length > 50 ||
        !(value as unknown[]).every(function (item) {
          return typeof item === "string" && PREFIX.test(item);
        })
      ) {
        throw bad(key);
      }
      return value as string[];
  }
}

export function createSettings(file: string): SettingsStore {
  const saved = readJson<Partial<Settings>>(file, {});
  let current: Settings = { ...DEFAULT_SETTINGS };
  (Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]).forEach(function (key) {
    try {
      if (saved[key] !== undefined) {
        (current as unknown as Record<string, unknown>)[key] = checked(key, saved[key]);
      }
    } catch {
      // A damaged value falls back to the default.
    }
  });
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
