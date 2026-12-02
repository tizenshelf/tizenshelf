// The engine's outside world, made of the core: the network, sdb, Samsung and this computer's addresses.
// Written for TizenShelf (GPL-3.0).

import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { signCheckedWgt } from "@tizenshelf/core/dist/sign";
import { packageCommand, sdbShell } from "@tizenshelf/core/dist/sdb";
import { sdbPull, sdbPush } from "@tizenshelf/core/dist/sdb-sync";
import { generateKeyPair, requestIdentity } from "@tizenshelf/core/dist/samsung-cert";
import { discoverTvs, parseTv, type Tv } from "@tizenshelf/core/dist/tv-discovery";
import type { Assets } from "./assets";
import { hostIpFor } from "./host-ip";
import { serveHandoff } from "./engine/handoff-server";
import type { Deps } from "./engine/types";

const POLL_MS = 3000;
// The store looks for the pointer for two minutes after it starts; a minute more for the person to open it.
const HANDOFF_WAIT_MS = 3 * 60 * 1000;
const HANDOFF_ACK_MS = 30 * 1000;

function probeTv(ip: string): Promise<Tv | null> {
  return new Promise<Tv | null>(function (resolve) {
    const request = http.get("http://" + ip + ":8001/api/v2/", function (response) {
      let text = "";
      response.setEncoding("utf8");
      response.on("data", function (piece: string) {
        text += piece;
        if (text.length > 64 * 1024) request.destroy();
      });
      response.on("end", function () {
        resolve(response.statusCode === 200 ? parseTv(ip, text) : null);
      });
    });
    request.setTimeout(2000, function () {
      request.destroy();
    });
    request.on("error", function () {
      resolve(null);
    });
  });
}

export function productionDeps(dir: string, assets: Assets): Deps {
  return {
    dir,
    discover: () => discoverTvs(),
    probeTv,
    hostIpFor: (tvIp) => hostIpFor(tvIp, os.networkInterfaces()),
    sdbShell: (command, options) => sdbShell(command, options),
    sdbPull: (remote, options) => sdbPull(remote, options),
    sdbPush: (data, remote, options) => sdbPush(data, remote, options),
    packageCommand: (command, options) => packageCommand(command, options),
    readWidget: () => Promise.resolve(assets.widget),
    signWidget: (widget, identity) => signCheckedWgt(widget, identity),
    generateKeyPair: () => generateKeyPair(),
    requestIdentity: (options) =>
      requestIdentity({
        ...options,
        caCertificates: { author: assets.authorCa, distributor: assets.distributorCa }
      }),
    now: () => new Date(),
    adoptionCas: { author: assets.authorCa, distributor: assets.distributorCa },
    handoffWaitMs: HANDOFF_WAIT_MS,
    handoffAckMs: HANDOFF_ACK_MS,
    serveHandoff,
    pollMs: POLL_MS
  };
}

/**
 * The folder the installer keeps its progress in: below the OS temp folder,
 * one per user, readable by that user only. Refuses a folder someone else made.
 */
export function privateTempDir(): string {
  const uid = typeof process.getuid === "function" ? process.getuid() : null;
  const dir = path.join(
    os.tmpdir(),
    "tizenshelf-installer" + (uid === null ? "" : "-" + String(uid))
  );
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const info = fs.lstatSync(dir);
  if (!info.isDirectory() || (uid !== null && info.uid !== uid)) {
    throw new Error("The folder " + dir + " belongs to someone else; remove it and start again");
  }
  // mkdir's mode only applies when it makes the folder: an older, wider one is narrowed here.
  // Windows has no such modes; there the per-user temp folder's access list is what protects it.
  if (process.platform !== "win32") fs.chmodSync(dir, 0o700);
  return dir;
}

export { hostIpFor };
