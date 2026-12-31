// SPDX-License-Identifier: GPL-3.0-only
// The name that the TV's own REST port (8001) gives, asked from the TV itself. Its Developer mode is not
// asked: the TV gives the address it started with, not the one that its dialog holds now.

import { httpFetch } from "@tizenshelf/core/dist/fetch";
import { lanAddress } from "./phone-server";
import { plain } from "./util";

const TIMEOUT_MS = 2000;
const MAX_BYTES = 64 * 1024;

interface TvDevice {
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
