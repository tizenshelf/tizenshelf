// SPDX-License-Identifier: GPL-3.0-only
// The devices that a person let in: computers that may send apps (computers.ts) and phones
// (phones.ts). Each gets a secret of its own for 30 days; the TV keeps only its hash.

import * as crypto from "crypto";
import { sha256Hex } from "@tizenshelf/core/dist/hash";
import { fromString } from "@tizenshelf/core/dist/buffers";
import { readJson, writeJsonAtomic } from "./state";
import { plain } from "./util";

const DAY_MS = 24 * 60 * 60 * 1000;
export const REMEMBER_MS = 30 * DAY_MS;
const MAX_DEVICES = 8;
const SECRET = /^[0-9a-f]{64}$/;

export interface Device {
  id: string;
  name: string;
  /** The SHA-256 of its secret. */
  hash: string;
  added: string;
  until: string;
}

export interface Remembered {
  /** Lets a device in; the ninth takes the place of the last in the list. Returns its secret. */
  add: (name: string) => string;
  /** The device with this secret, or null. */
  find: (secret: string) => Device | null;
  /** The device was used: its 30 days start again. True when they did (once a day is enough). */
  used: (id: string) => boolean;
  list: () => Device[];
  drop: (id: string) => void;
  forget: () => void;
}

export function createRemembered(file: string, now: () => Date): Remembered {
  let loaded: Device[] | null = null;

  const all = function (): Device[] {
    loaded = (loaded ?? readJson<Device[]>(file, [])).filter(function (device) {
      return Date.parse(device.until) > now().getTime();
    });
    return loaded;
  };
  const save = function (list: Device[]): void {
    loaded = list;
    writeJsonAtomic(file, list);
  };
  const others = function (id: string): Device[] {
    return all().filter(function (device) {
      return device.id !== id;
    });
  };
  const inThirtyDays = function (): string {
    return new Date(now().getTime() + REMEMBER_MS).toISOString();
  };
  return {
    add: function (name) {
      const secret = crypto.randomBytes(32).toString("hex");
      const device = {
        id: crypto.randomBytes(8).toString("hex"),
        name: plain(name, 40) || "?",
        hash: sha256Hex(fromString(secret)),
        added: now().toISOString(),
        until: inThirtyDays()
      };
      save([device].concat(all()).slice(0, MAX_DEVICES));
      return secret;
    },
    find: function (secret) {
      if (!SECRET.test(secret)) return null;
      const hash = sha256Hex(fromString(secret));
      return (
        all().find(function (device) {
          return device.hash === hash;
        }) ?? null
      );
    },
    used: function (id) {
      const device = all().find(function (one) {
        return one.id === id;
      });
      if (!device || Date.parse(device.until) - now().getTime() > REMEMBER_MS - DAY_MS) {
        return false;
      }
      save([{ ...device, until: inThirtyDays() }].concat(others(id)));
      return true;
    },
    list: all,
    drop: function (id) {
      save(others(id));
    },
    forget: function () {
      save([]);
    }
  };
}
