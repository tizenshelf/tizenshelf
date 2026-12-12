// SPDX-License-Identifier: GPL-3.0-only
// tizenshelf dev: serves a module folder to a TV and reloads it when a file changes.

// The TV runs a development app (installed by the store from the request this command sends) whose
// page loads the module from here. The server adds a small reload client to every page; files
// that change within 300 ms of each other cause one reload. When the TV never asks for the first
// file, the command says which port to open instead of waiting silently.

import { createServer, request as httpRequest, type Server, type ServerResponse } from "node:http";
import { readFileSync, realpathSync, statSync, watch, type FSWatcher } from "node:fs";
import { networkInterfaces } from "node:os";
import { extname, join, resolve, sep } from "node:path";
import { readModuleManifest } from "@tizenshelf/core";
import { parseArgs, target, UsageError } from "../flags.js";

const DEBOUNCE_MS = 300;
const FIRST_FETCH_MS = 30000;
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2"
};
// Runs in the TV's Chromium 47: plain ES5.
const RELOAD_CLIENT =
  "(function(){var s=new EventSource('/__tizenshelf/reload');" +
  "s.onmessage=function(){location.reload();};})();\n";

export interface DevDeps {
  /** Watches a folder; the callback runs for every change. Default fs.watch, recursive. */
  watch?: (dir: string, onChange: () => void) => { close(): void };
  /** Sends the install request to the TV and resolves with the HTTP status and body. */
  post?: (
    url: string,
    body: object,
    cookie?: string
  ) => Promise<{ status: number; body: unknown; cookie?: string }>;
  /** The computer's address as the TV sees it. */
  hostAddress?: () => string | null;
}

export interface DevOptions {
  dir: string;
  /** The phone page address as Settings > For developers shows it: "<ip>:2792/<six digits>". */
  tv: string;
  code: string;
  id?: string;
  port?: number;
  host?: string;
  /** How long to wait for the TV's first request before saying which port to open. */
  firstFetchMs?: number;
}

export interface DevHandle {
  url: string;
  port: number;
  /** Resolves once the TV has asked for something. */
  firstFetch: Promise<void>;
  /** How many reloads were sent. */
  reloads(): number;
  close(): void;
}

function lanAddress(): string | null {
  for (const list of Object.values(networkInterfaces())) {
    for (const info of list ?? [])
      if (info.family === "IPv4" && !info.internal) return info.address;
  }
  return null;
}

function slug(text: string): string {
  return text
    .replace(/^@[^/]*\//, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 36)
    .replace(/-$/, "");
}

function defaultWatch(dir: string, onChange: () => void): FSWatcher {
  return watch(dir, { recursive: true }, onChange);
}

/** The phone page's address from `--tv`, as Settings > For developers shows it. */
export function phonePageOf(tv: string): string {
  const base = "http://" + tv.replace(/^http:\/\//, "").replace(/\/?$/, "/");
  // six digits; a store before 0.8 shows /p/ and sixteen hex digits
  if (!/^http:\/\/[^/]+\/([0-9]{6}|p\/[0-9a-f]+)\/$/.test(base)) {
    throw new Error(
      "--tv needs the address Settings > For developers shows, such as 192.0.2.7:2792/381504"
    );
  }
  return base;
}

export function defaultPost(
  url: string,
  body: object,
  cookie?: string
): Promise<{ status: number; body: unknown; cookie?: string }> {
  return new Promise((resolveReply, reject) => {
    const data = JSON.stringify(body);
    const request = httpRequest(
      url,
      {
        method: "POST",
        timeout: 15000,
        headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) }
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () => {
          let parsed: unknown = null;
          try {
            parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          } catch {
            // An empty body.
          }
          const set = response.headers["set-cookie"]?.[0]?.split(";")[0];
          resolveReply({ status: response.statusCode ?? 0, body: parsed, cookie: set });
        });
      }
    );
    request.on("timeout", () => request.destroy(new Error("The TV did not answer")));
    request.on("error", reject);
    request.end(data);
  });
}

/** Starts the dev server, pairs with the store on the TV and asks it to install the dev app. */
export async function startDev(
  options: DevOptions,
  out: (line: string) => void,
  deps: DevDeps = {}
): Promise<DevHandle> {
  const dir = resolve(options.dir);
  const manifest = readModuleManifest(readFileSync(join(dir, "package.json")));
  if (manifest.packageType !== "app") {
    throw new Error("tizenshelf dev runs app modules; this one is a " + manifest.packageType);
  }
  const id = options.id ?? slug(manifest.name);
  const host = options.host ?? (deps.hostAddress ?? lanAddress)();
  if (!host) throw new Error("No network address found for this computer: give --host IP");
  const tvBase = phonePageOf(options.tv);

  const streams = new Set<ServerResponse>();
  let reloads = 0;
  let fetched = false;
  let markFetched: () => void = () => undefined;
  const firstFetch = new Promise<void>((done) => {
    markFetched = done;
  });
  const touch = (): void => {
    if (!fetched) {
      fetched = true;
      markFetched();
    }
  };
  // Only the TV (and this computer) may read the module, under this server's own name: the server
  // listens on every address, and a page of another site can rename itself to it (DNS rebinding).
  const tvIp = /^http:\/\/([^/:]+)/.exec(tvBase)?.[1] ?? "";
  const realDir = realpathSync(dir);
  let port = 0;
  const server: Server = createServer((request, response) => {
    const remote = (request.socket.remoteAddress ?? "").replace(/^::ffff:/, "");
    const names = [host, "127.0.0.1", "localhost"].map((name) => name + ":" + String(port));
    if (
      ![tvIp, "127.0.0.1", "::1"].includes(remote) ||
      !names.includes(request.headers.host ?? "")
    ) {
      response.writeHead(403).end();
      return;
    }
    let path: string;
    try {
      path = decodeURIComponent((request.url ?? "/").split("?")[0]);
    } catch {
      response.writeHead(400).end();
      return;
    }
    response.setHeader("Cache-Control", "no-store");
    if (path === "/__tizenshelf/hello") {
      touch();
      response.end("ok");
      return;
    }
    if (path === "/__tizenshelf/reload.js") {
      response.setHeader("Content-Type", TYPES[".js"]);
      response.end(RELOAD_CLIENT);
      return;
    }
    if (path === "/__tizenshelf/reload") {
      response.writeHead(200, { "Content-Type": "text/event-stream", Connection: "keep-alive" });
      response.write(": ready\n\n");
      streams.add(response);
      response.on("close", () => streams.delete(response));
      return;
    }
    // A folder address names its index.html, so every file served lies strictly inside the folder.
    const file = resolve(dir, "." + path + (path.endsWith("/") ? "index.html" : ""));
    if (!file.startsWith(dir + sep)) {
      response.writeHead(403).end();
      return;
    }
    try {
      // Hidden files (.git, .env) and anything a link leads to outside the folder stay on this computer.
      if (path.split("/").some((part) => part.startsWith("."))) throw new Error("hidden");
      const target = realpathSync(statSync(file).isDirectory() ? join(file, "index.html") : file);
      if (!target.startsWith(realDir + sep)) throw new Error("outside");
      let data = readFileSync(target);
      touch();
      const type = TYPES[extname(target)] ?? "application/octet-stream";
      if (extname(target) === ".html") {
        const html = data.toString("utf8");
        const tag = '<script src="/__tizenshelf/reload.js"></script>';
        const close = html.toLowerCase().lastIndexOf("</body>");
        data = Buffer.from(close < 0 ? html + tag : html.slice(0, close) + tag + html.slice(close));
      }
      response.writeHead(200, { "Content-Type": type });
      response.end(data);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise<void>((done, fail) => {
    server.once("error", fail);
    server.listen(options.port ?? 0, "0.0.0.0", done);
  });
  port = (server.address() as { port: number }).port;
  const url = `http://${host}:${String(port)}`;

  let timer: NodeJS.Timeout | undefined;
  const watcher = (deps.watch ?? defaultWatch)(dir, () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      reloads += 1;
      for (const stream of streams) stream.write("data: reload\n\n");
      out(`reload (${String(streams.size)} page${streams.size === 1 ? "" : "s"})`);
    }, DEBOUNCE_MS);
  });
  const watchdog: { timer?: NodeJS.Timeout } = {};
  const handle: DevHandle = {
    url,
    port,
    firstFetch,
    reloads: () => reloads,
    close: () => {
      clearTimeout(timer);
      clearTimeout(watchdog.timer);
      watcher.close();
      for (const stream of streams) stream.end();
      server.close();
    }
  };

  try {
    const post = deps.post ?? defaultPost;
    const paired = await post(tvBase + "pair", { code: options.code });
    if (paired.status !== 200 || !paired.cookie) {
      throw new Error(
        paired.status === 403
          ? "The TV does not know that code: use the one Settings > For developers shows now"
          : "The TV refused to pair (" + String(paired.status) + ")"
      );
    }
    const installed = await post(
      tvBase + "dev/install",
      {
        id,
        name: manifest.appName,
        version: manifest.version,
        appPath: manifest.appPath,
        keys: manifest.keys ?? [],
        devUrl: url
      },
      paired.cookie
    );
    if (installed.status !== 200) {
      const why = (installed.body as { code?: string } | null)?.code ?? String(installed.status);
      if (why === "DEV_CLOSED") {
        throw new Error("Open Settings > For developers on the TV, then run this again");
      }
      throw new Error("The TV did not take the dev app: " + why);
    }
  } catch (error) {
    handle.close();
    throw error;
  }
  out(`serving ${dir} at ${url}; installing "DEV ${manifest.appName}" on the TV, then open it`);
  watchdog.timer = setTimeout(() => {
    if (!fetched) {
      out(
        `The TV has not asked for anything from ${url}. If the DEV app is open and says it cannot ` +
          `reach this computer, allow TCP port ${String(port)} in its firewall (or give --port).`
      );
    }
  }, options.firstFetchMs ?? FIRST_FETCH_MS);
  void firstFetch.then(() => {
    out("the TV is connected; save a file to reload it");
  });
  return handle;
}

/** `tizenshelf dev <dir> --tv ADDRESS --code CODE [--id ID] [--port N] [--host IP]`. */
export async function devCommand(
  args: string[],
  out: (line: string) => void,
  deps: DevDeps & { stop?: Promise<void> } = {}
): Promise<number> {
  const parsed = parseArgs(args);
  const tv = parsed.flags.get("tv");
  const code = parsed.flags.get("code");
  if (!tv || !code)
    throw new UsageError(
      "dev needs --tv ADDRESS and --code CODE, from Settings > For developers on the TV"
    );
  const port = parsed.flags.get("port");
  const handle = await startDev(
    {
      dir: target(parsed, "dev"),
      tv,
      code,
      id: parsed.flags.get("id"),
      port: port === undefined ? undefined : Number(port),
      host: parsed.flags.get("host")
    },
    out,
    deps
  );
  await (deps.stop ??
    new Promise<void>((done) => {
      process.once("SIGINT", () => {
        done();
      });
    }));
  handle.close();
  return 0;
}
