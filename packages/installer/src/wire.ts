// SPDX-License-Identifier: GPL-3.0-only
// The engine's outside world, made of the core: the network, sdb, Samsung and this computer's addresses.

import * as fs from "node:fs";
import * as http from "node:http";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import * as tls from "node:tls";
import { signCheckedWgt } from "@tizenshelf/core/dist/sign";
import { packageCommand, sdbShell } from "@tizenshelf/core/dist/sdb";
import { sdbPush } from "@tizenshelf/core/dist/sdb-sync";
import { generateKeyPair, requestIdentity } from "@tizenshelf/core/dist/samsung-cert";
import { READY_PATH, READY_PORT } from "@tizenshelf/core/dist/store-ready";
import { discoverTvs, parseTv, STORE_REST_PATH, type Tv } from "@tizenshelf/core/dist/tv-discovery";
import { REMOTE_TLS_PORT, sendKeys, SMART_VIEW_ROOT } from "@tizenshelf/core/dist/tv-remote";
import type { Assets } from "./assets";
import { homeAddresses, hostIpFor } from "./host-ip";
import { privateLan } from "./engine/lan";
import { POLL_MS } from "./engine/index";
import { serveExchange } from "./engine/exchange-server";
import { serveHandoff } from "./engine/handoff-server";
import type { Deps } from "./engine/types";
import { VERSION } from "./update-check";

// The store looks for the pointer for two minutes after it starts; a minute more for the person to open it.
const HANDOFF_WAIT_MS = 3 * 60 * 1000;
const HANDOFF_ACK_MS = 30 * 1000;

/** A call to the TV's REST port or the store's, bounded in time and length; null for anything but a whole 200. */
function tvRest(
  ip: string,
  path: string,
  method: "GET" | "POST",
  timeoutMs: number,
  port = 8001
): Promise<string | null> {
  return new Promise<string | null>(function (resolve) {
    const request = http.request(
      { host: ip, port, path, method, signal: AbortSignal.timeout(timeoutMs) },
      function (response) {
        let text = "";
        response.setEncoding("utf8");
        response.on("data", function (piece: string) {
          text += piece;
          if (text.length <= 64 * 1024) return;
          resolve(null);
          request.destroy();
        });
        response.on("error", function () {
          resolve(null);
        });
        response.on("end", function () {
          resolve(response.statusCode === 200 ? text : null);
        });
      }
    );
    request.on("error", function () {
      resolve(null);
    });
    request.end();
  });
}

async function probeTv(ip: string): Promise<Tv | null> {
  const text = await tvRest(ip, "/api/v2/", "GET", 2000);
  return text === null ? null : parseTv(ip, text);
}

/** TizenShelf on the TV as the TV's REST port tells it, or opened there with `open`. */
export function askForStore(
  ip: string,
  open: boolean,
  timeoutMs: number,
  port?: number
): Promise<string | null> {
  return tvRest(ip, STORE_REST_PATH, open ? "POST" : "GET", timeoutMs, port);
}

/** The TV's remote control: TLS that trusts Samsung's Smart View root only, or the plain port. */
function remoteSocket(host: string, port: number): net.Socket {
  if (port !== REMOTE_TLS_PORT) return net.connect({ host, port });
  // The TV's certificate names no address: the root is what is checked.
  return tls.connect({ host, port, ca: SMART_VIEW_ROOT, checkServerIdentity: () => undefined });
}

export function productionDeps(dir: string, assets: Assets): Deps {
  return {
    dir,
    discover: () => discoverTvs(),
    probeTv,
    askForStore: (ip, open, timeoutMs) =>
      privateLan(ip) ? askForStore(ip, open, timeoutMs) : Promise.resolve(null),
    askForApp: (ip, id, timeoutMs) =>
      privateLan(ip)
        ? tvRest(ip, "/api/v2/applications/" + id, "GET", timeoutMs)
        : Promise.resolve(null),
    askReady: (ip, timeoutMs) =>
      privateLan(ip) ? tvRest(ip, READY_PATH, "GET", timeoutMs, READY_PORT) : Promise.resolve(null),
    version: VERSION,
    hostIpFor: (tvIp) => hostIpFor(tvIp, os.networkInterfaces()),
    addresses: () =>
      homeAddresses(
        Object.entries(os.networkInterfaces()).flatMap(([name, list]) =>
          (list ?? []).map((entry) => ({ ...entry, name }))
        )
      ),
    sdbShell: (command, options) => sdbShell(command, options),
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
    handoffWaitMs: HANDOFF_WAIT_MS,
    handoffAckMs: HANDOFF_ACK_MS,
    serveHandoff,
    serveExchange,
    pollMs: POLL_MS,
    sendKeys: (tvIp, token, keys, onStep, onKey, before) =>
      sendKeys(remoteSocket, tvIp, token, keys, { onStep, onKey, before })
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

/**
 * The page of an installer already running for this user, or null. A second start (a double
 * click again, the tab closed and the installer opened anew) opens that page instead of a second
 * engine, which would fight the first one for the TV's single sdb connection and the sign-in port.
 */
export async function findRunning(dir: string): Promise<string | null> {
  let url: unknown;
  try {
    url = (JSON.parse(fs.readFileSync(path.join(dir, RUNNING), "utf8")) as { url?: unknown }).url;
  } catch {
    return null;
  }
  if (typeof url !== "string" || !url.startsWith("http://127.0.0.1:")) return null;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(2000) });
    return response.ok && (await response.text()).includes("TizenShelf Installer") ? url : null;
  } catch {
    return null;
  }
}

/** Notes this installer's page for the next start; the returned function takes the note away. */
export function markRunning(dir: string, url: string): () => void {
  const file = path.join(dir, RUNNING);
  fs.writeFileSync(file, JSON.stringify({ url }), { mode: 0o600 });
  return function () {
    fs.rmSync(file, { force: true });
  };
}

const RUNNING = "running.json";

export { hostIpFor };
