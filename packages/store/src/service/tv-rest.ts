// SPDX-License-Identifier: GPL-3.0-only
// What the TV's own REST port (8001) says of Developer mode and of its name, asked from the TV itself.

import { httpFetch } from "@tizenshelf/core/dist/fetch";
import { lanAddress } from "./phone-server";
import { plain } from "./util";

const TIMEOUT_MS = 2000;
const MAX_BYTES = 64 * 1024;

interface TvDevice {
  developerMode?: unknown;
  developerIP?: unknown;
  name?: unknown;
}

/** The TV's address on itself. */
function ownPort(): string {
  return "http://" + String(lanAddress()) + ":8001";
}

function deviceAt(origin: string): Promise<TvDevice | undefined> {
  return httpFetch(origin + "/api/v2/", MAX_BYTES, { timeoutMs: TIMEOUT_MS, maxRedirects: 0 }).then(
    function (body) {
      return (JSON.parse(String(body)) as { device?: TvDevice } | null)?.device;
    }
  );
}

/** The TV's name as phones list it, "Samsung QN90C" of "[TV] Samsung QN90C"; "" when unknown. */
export function tvName(origin = ownPort()): Promise<string> {
  return deviceAt(origin).then(
    function (device) {
      const name = device?.name;
      return typeof name === "string" ? plain(name.replace(/^\s*\[TV\]/, ""), 40) : "";
    },
    function () {
      return "";
    }
  );
}

/**
 * Whether the TV says that Developer mode is on with the TV itself as Host PC IP, in either byte
 * order (as the installer's lock.ts reads it). A TV that says so and still refuses the store has not
 * restarted: after standby this answer has the new address, its sdbd the old one. False when the TV
 * does not say.
 */
export function hasOwnAddress(origin = ownPort()): Promise<boolean> {
  return deviceAt(origin)
    .then(function (device) {
      const ip = device?.developerIP;
      return String(device?.developerMode) === "1" && (ip === "127.0.0.1" || ip === "1.0.0.127");
    })
    .then(undefined, function () {
      return false;
    });
}
