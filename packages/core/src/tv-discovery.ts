// SPDX-License-Identifier: GPL-3.0-only
// Finds Samsung TVs on the local network: a probe of the TV's REST port on every address of the /24, plus SSDP.

// For the installer on a computer (Node 22 and newer); never shipped to the TV.
// A Samsung TV answers GET http://<ip>:8001/api/v2/ with JSON whose `device`
// has `name`, `modelName`, `developerMode` ("1" when on) and `developerIP`
// (the Host PC IP set in Developer Mode).

import * as dgram from "dgram";
import * as http from "http";
import * as os from "os";

export interface Tv {
  ip: string;
  name: string;
  model: string;
  developerMode: boolean;
  /** The Host PC IP the TV trusts, or null when it has none. */
  developerIp: string | null;
  /** The model year its answer gives ("18_KANTM2_UHD" is 2018), when it gives one. */
  year?: number;
  /** The TV's own id and Wi-Fi address as its answer gives them; not every model gives each. */
  id?: string;
  wifiMac?: string;
}

export interface DiscoverOptions {
  /** "192.0.2.0/24" or "192.0.2"; default: the /24 of this computer's first LAN address. */
  subnet?: string;
  /** Replaces this computer's interfaces when no subnet is given (every LAN address is scanned). */
  interfaces?: Record<string, { family: string; internal: boolean; address: string }[] | undefined>;
  /** Per probe, default 1500 ms; SSDP listens for the same time. */
  timeoutMs?: number;
  /** The TV REST port, default 8001. */
  port?: number;
  /** Replaces the HTTP GET: resolves with the body, or null when nothing answers. */
  fetchText?: (url: string, timeoutMs: number) => Promise<string | null>;
  /** Replaces the SSDP search: resolves with the addresses that answered. */
  ssdp?: (timeoutMs: number) => Promise<string[]>;
}

const DEFAULT_TIMEOUT_MS = 1500;
const DEFAULT_PORT = 8001;
const CONCURRENCY = 64;
const MAX_BODY_BYTES = 64 * 1024;
const SSDP_ADDRESS = "239.255.255.250";
const SSDP_PORT = 1900;
const SSDP_TARGET = "urn:samsung.com:device:RemoteControlReceiver:1";

function getText(url: string, timeoutMs: number): Promise<string | null> {
  return new Promise<string | null>(function (settle) {
    const resolve = function (text: string | null): void {
      clearTimeout(limit);
      settle(text);
    };
    // For the whole answer: a device that sends a byte now and then is never silent for long.
    const limit = setTimeout(function () {
      request.destroy();
      resolve(null);
    }, timeoutMs);
    const request = http.get(url, function (response) {
      if (response.statusCode !== 200) {
        response.resume();
        resolve(null);
        return;
      }
      let text = "";
      response.setEncoding("utf8");
      response.on("data", function (piece: string) {
        text += piece;
        if (text.length > MAX_BODY_BYTES) {
          request.destroy();
          resolve(null);
        }
      });
      response.on("end", function () {
        resolve(text);
      });
      response.on("error", function () {
        resolve(null);
      });
    });
    request.on("error", function () {
      resolve(null);
    });
  });
}

function textOf(value: unknown): string {
  return typeof value === "string" || typeof value === "number" ? String(value) : "";
}

/** What an id and a Wi-Fi address look like; anything else is dropped, never shown or put in markup. */
const ID_PATTERN = /^[A-Za-z0-9:_-]{8,64}$/;
const MAC_PATTERN = /^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/i;

/** The TV described by an `/api/v2/` answer, or null when the text is not from a Samsung TV. */
export function parseTv(ip: string, text: string): Tv | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  const found = (parsed as { device?: unknown } | null)?.device;
  if (typeof found !== "object" || found === null) return null;
  const device = found as Record<string, unknown>;
  const model = textOf(device.modelName);
  if (!model) return null;
  const developerIp = textOf(device.developerIP);
  let name = textOf(device.name) || model;
  try {
    name = decodeURIComponent(name);
  } catch {
    // a name with a stray percent sign stays as it is
  }
  const id = ID_PATTERN.test(textOf(device.id)) ? textOf(device.id) : null;
  const topId = ID_PATTERN.test(textOf((parsed as { id?: unknown }).id))
    ? textOf((parsed as { id?: unknown }).id)
    : null;
  const mac = MAC_PATTERN.test(textOf(device.wifiMac))
    ? textOf(device.wifiMac).toLowerCase()
    : null;
  const own = id ?? topId;
  const year = /^(\d\d)_/.exec(textOf(device.model));
  return {
    ip: ip,
    name: name,
    model: model,
    developerMode: textOf(device.developerMode) === "1" || device.developerMode === true,
    developerIp: developerIp || null,
    ...(year ? { year: 2000 + Number(year[1]) } : {}),
    ...(own ? { id: own } : {}),
    ...(mac ? { wifiMac: mac } : {})
  };
}

/** What the TV says about TizenShelf on it; `running` and `visible` are null when it does not say. */
export interface StoreOnTv {
  version: string;
  running: boolean | null;
  visible: boolean | null;
}

/** The TV's REST address for TizenShelf: GET says whether it is there, POST opens it. */
export const STORE_APP_ID = "TizenShelf.App";
export const STORE_REST_PATH = "/api/v2/applications/" + STORE_APP_ID;

/** The TV's answer at STORE_REST_PATH, or null when it does not name a TizenShelf with a version. */
export function parseStoreOnTv(text: string): StoreOnTv | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  const app = parsed as Record<string, unknown> | null;
  if (app?.id !== "TizenShelf.App" || typeof app.version !== "string") return null;
  if (!/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(app.version)) return null;
  const said = (value: unknown): boolean | null => (typeof value === "boolean" ? value : null);
  return { version: app.version, running: said(app.running), visible: said(app.visible) };
}

function ssdpSearch(timeoutMs: number): Promise<string[]> {
  return new Promise<string[]>(function (resolve) {
    const found = new Set<string>();
    const socket = dgram.createSocket("udp4");
    const finish = function (): void {
      clearTimeout(timer);
      try {
        socket.close();
      } catch {
        // already closed
      }
      resolve(Array.from(found));
    };
    const timer = setTimeout(finish, timeoutMs);
    socket.on("message", function (_message, remote) {
      found.add(remote.address);
    });
    socket.on("error", finish);
    const search =
      "M-SEARCH * HTTP/1.1\r\nHOST: " +
      SSDP_ADDRESS +
      ":" +
      String(SSDP_PORT) +
      '\r\nMAN: "ssdp:discover"\r\nMX: 1\r\nST: ' +
      SSDP_TARGET +
      "\r\n\r\n";
    socket.send(search, SSDP_PORT, SSDP_ADDRESS, function (error) {
      if (error) finish();
    });
  });
}

/** The first three parts of an address, for example "192.0.2" for "192.0.2.0/24". */
export function subnetPrefix(subnet: string): string | null {
  const match = /^(\d{1,3}\.\d{1,3}\.\d{1,3})(?:\.\d{1,3})?(?:\/24)?$/.exec(subnet);
  return match ? match[1] : null;
}

/** The /24 of every non-internal IPv4 address (a Docker or VPN adapter first does not hide the LAN). */
export function lanPrefixes(all: NonNullable<DiscoverOptions["interfaces"]>): string[] {
  const found = new Set<string>();
  Object.keys(all).forEach(function (name) {
    (all[name] || []).forEach(function (entry) {
      const prefix =
        entry.family === "IPv4" && !entry.internal ? subnetPrefix(entry.address) : null;
      if (prefix) found.add(prefix);
    });
  });
  return Array.from(found);
}

/**
 * Probes every address of the /24 and asks SSDP; resolves with the Samsung TVs
 * that answered, ordered by address. Never rejects: a network that does not
 * answer gives an empty list.
 */
export function discoverTvs(options?: DiscoverOptions): Promise<Tv[]> {
  const settings = options || {};
  const timeoutMs = settings.timeoutMs || DEFAULT_TIMEOUT_MS;
  const port = settings.port || DEFAULT_PORT;
  const fetchText = settings.fetchText || getText;
  const given = settings.subnet ? subnetPrefix(settings.subnet) : null;
  const prefixes = given ? [given] : lanPrefixes(settings.interfaces || os.networkInterfaces());
  const hosts: string[] = [];
  prefixes.forEach(function (prefix) {
    for (let last = 1; last <= 254; last += 1) hosts.push(prefix + "." + String(last));
  });
  return (settings.ssdp || ssdpSearch)(timeoutMs)
    .then(
      function (answers) {
        return answers;
      },
      function () {
        return [] as string[];
      }
    )
    .then(function (answers) {
      const known = new Set(hosts);
      answers.forEach(function (ip) {
        if (!known.has(ip)) hosts.push(ip);
      });
      const tvs: Tv[] = [];
      let next = 0;
      function worker(): Promise<void> {
        if (next >= hosts.length) return Promise.resolve();
        const ip = hosts[next];
        next += 1;
        return fetchText("http://" + ip + ":" + String(port) + "/api/v2/", timeoutMs).then(
          function (text) {
            const tv = text === null ? null : parseTv(ip, text);
            if (tv) tvs.push(tv);
            return worker();
          },
          worker
        );
      }
      const workers: Promise<void>[] = [];
      for (let i = 0; i < CONCURRENCY; i += 1) workers.push(worker());
      return Promise.all(workers).then(function () {
        return tvs.sort(function (a, b) {
          return hostNumber(a.ip) - hostNumber(b.ip);
        });
      });
    });
}

function hostNumber(ip: string): number {
  return ip.split(".").reduce(function (sum, part) {
    return sum * 256 + Number(part);
  }, 0);
}
