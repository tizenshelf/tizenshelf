// SPDX-License-Identifier: GPL-3.0-only
// tizenshelf dev: runs an app from this computer on a TV, and shows what it logs.

// A module folder: the TV runs a development app (installed by the store from the request this
// command sends) whose page loads the module from here. The server adds a small client to every
// page, which reloads it and sends its log; files that change within 300 ms of each other cause one
// reload. When the TV never asks for the first file, the command says which port to open instead of
// waiting silently.
// A .wgt file: the TV gets the whole app, again each time the file changes.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { readFileSync, realpathSync, statSync, unwatchFile, watch, watchFile } from "node:fs";
import { extname, join, resolve, sep } from "node:path";
import { readModuleManifest } from "@tizenshelf/core";
import { parseArgs, target, UsageError } from "../flags.js";
import { logClient, readLines, widgetWithLog, withScript, type PageLine } from "../page-log.js";
import { connectTv, type Tv, type TvDeps } from "../tv.js";

const DEBOUNCE_MS = 300;
/** The TV closes the port a minute after its store page and the last word from a computer. */
const AWAKE_MS = 20000;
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

export interface DevDeps extends TvDeps {
  /** Watches a folder or a file; the callback runs for every change. */
  watch?: (dir: string, onChange: () => void) => { close(): void };
}

export interface DevOptions {
  /** The module's folder, or a .wgt file. */
  dir: string;
  /** The TV's address; found in the network when left out. */
  tv?: string;
  /** The code the TV shows, instead of its question. */
  code?: string;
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

function slug(text: string): string {
  return text
    .replace(/^@[^/]*\//, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 36)
    .replace(/-$/, "");
}

function defaultWatch(path: string, onChange: () => void): { close(): void } {
  if (statSync(path).isDirectory()) return watch(path, { recursive: true }, onChange);
  // (a build writes a new file in the place of the old one: fs.watch would follow the old one)
  watchFile(path, { interval: 500 }, onChange);
  return {
    close: () => {
      unwatchFile(path, onChange);
    }
  };
}

/** The lines of the app's page: printed here, and shown on the TV. */
function createLog(
  tv: Tv,
  out: (line: string) => void,
  app: () => string
): (lines: PageLine[]) => void {
  let sending = Promise.resolve();
  return (lines) => {
    for (const line of lines) out(`[${line.level}] ${line.text}`);
    // (the lines are here: a TV that does not take them stops nothing)
    sending = sending
      .then(() => tv.ask("POST", "/computer/log", { id: app(), lines }))
      .then(
        () => undefined,
        () => undefined
      );
  };
}

function readPost(request: IncomingMessage, max: number): Promise<Buffer> {
  return new Promise((done, fail) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > max) request.destroy(new Error("too large"));
      else chunks.push(chunk);
    });
    request.on("end", () => {
      done(Buffer.concat(chunks));
    });
    request.on("error", fail);
  });
}

type Route = (path: string, response: ServerResponse) => void;

/** Starts the server on this computer that the TV loads from and logs to. */
async function serveTv(
  tv: Tv,
  host: string,
  port: number | undefined,
  log: (lines: PageLine[]) => void,
  route: Route
): Promise<{ server: Server; port: number }> {
  // Only the TV (and this computer) may read the module, under this server's own name: the server
  // listens on every address, and a page of another site can rename itself to it (DNS rebinding).
  const tvIp = tv.address.split(":")[0];
  let own = 0;
  const server = createServer((request, response) => {
    const remote = (request.socket.remoteAddress ?? "").replace(/^::ffff:/, "");
    const names = [host, "127.0.0.1", "localhost"].map((name) => name + ":" + String(own));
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
    if (path === "/__tizenshelf/log" && request.method === "POST") {
      // (the pages of a widget have no origin of this server)
      response.setHeader("Access-Control-Allow-Origin", "*");
      readPost(request, 256 * 1024)
        .then((data) => {
          log(readLines(data));
          response.end();
        })
        .catch(() => response.writeHead(400).end());
      return;
    }
    route(path, response);
  });
  await new Promise<void>((done, fail) => {
    server.once("error", fail);
    server.listen(port ?? 0, "0.0.0.0", done);
  });
  own = (server.address() as { port: number }).port;
  return { server, port: own };
}

/** Calls `change` once for the changes that come within 300 ms of each other. */
function onSave(
  path: string,
  deps: DevDeps,
  change: () => void
): {
  close(): void;
} {
  let timer: NodeJS.Timeout | undefined;
  const watcher = (deps.watch ?? defaultWatch)(path, () => {
    clearTimeout(timer);
    timer = setTimeout(change, DEBOUNCE_MS);
  });
  return {
    close: () => {
      clearTimeout(timer);
      watcher.close();
    }
  };
}

const said = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Keeps the store's port on the TV open while the app covers the store there. */
function keepAwake(tv: Tv): NodeJS.Timeout {
  return setInterval(() => {
    tv.ask("POST", "/computer/log", { lines: [] }).catch(() => undefined);
  }, AWAKE_MS);
}

/** Sends a .wgt file to the TV, now and after each change. */
export async function startWidget(
  options: DevOptions,
  out: (line: string) => void,
  deps: DevDeps = {}
): Promise<DevHandle> {
  const file = resolve(options.dir);
  // (read first: a file that is not there needs no TV)
  readFileSync(file);
  const tv = await connectTv(options, out, deps);
  const host = options.host ?? tv.from;
  let fetched: () => void = () => undefined;
  const firstFetch = new Promise<void>((done) => {
    fetched = done;
  });
  let app = "";
  const print = createLog(tv, out, () => app);
  const { server, port } = await serveTv(
    tv,
    host,
    options.port,
    (lines) => {
      fetched();
      print(lines);
    },
    (_path, response) => {
      response.writeHead(404).end();
    }
  );
  const url = `http://${host}:${String(port)}`;
  let reloads = 0;
  const push = async (): Promise<void> => {
    const widget = await widgetWithLog(readFileSync(file), url + "/__tizenshelf/log");
    out(`sending ${file} to ${tv.address}`);
    app = String((await tv.ask("POST", "/computer/widget", widget)).id);
    await tv.installed(app, out);
    out("installed; it opens on the TV");
  };
  try {
    await push();
  } catch (error) {
    server.close();
    throw error;
  }
  const awake = keepAwake(tv);
  let pushing = Promise.resolve();
  const watcher = onSave(file, deps, () => {
    reloads += 1;
    pushing = pushing.then(push).catch((error: unknown) => {
      out(said(error));
    });
  });
  return {
    url,
    port,
    firstFetch,
    reloads: () => reloads,
    close: () => {
      clearInterval(awake);
      watcher.close();
      server.close();
    }
  };
}

/** Starts the dev server and asks the store on the TV to install the dev app. */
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
  const tv = await connectTv(options, out, deps);
  const host = options.host ?? tv.from;

  const streams = new Set<ServerResponse>();
  let app = "";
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
  const realDir = realpathSync(dir);
  const { server, port } = await serveTv(
    tv,
    host,
    options.port,
    createLog(tv, out, () => app),
    (path, response) => {
      if (path === "/__tizenshelf/hello") {
        touch();
        response.end("ok");
        return;
      }
      if (path === "/__tizenshelf/reload.js") {
        response.setHeader("Content-Type", TYPES[".js"]);
        response.end(logClient("/__tizenshelf/log") + RELOAD_CLIENT);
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
          const tag = '<script src="/__tizenshelf/reload.js"></script>';
          data = Buffer.from(withScript(data.toString("utf8"), tag));
        }
        response.writeHead(200, { "Content-Type": type });
        response.end(data);
      } catch {
        response.writeHead(404).end();
      }
    }
  );
  const url = `http://${host}:${String(port)}`;

  const watcher = onSave(dir, deps, () => {
    reloads += 1;
    for (const stream of streams) stream.write("data: reload\n\n");
    out(`reload (${String(streams.size)} page${streams.size === 1 ? "" : "s"})`);
  });
  const awake = keepAwake(tv);
  const watchdog: { timer?: NodeJS.Timeout } = {};
  const handle: DevHandle = {
    url,
    port,
    firstFetch,
    reloads: () => reloads,
    close: () => {
      clearInterval(awake);
      clearTimeout(watchdog.timer);
      watcher.close();
      for (const stream of streams) stream.end();
      server.close();
    }
  };

  try {
    const answer = await tv.ask("POST", "/computer/dev", {
      id,
      name: manifest.appName,
      version: manifest.version,
      appPath: manifest.appPath,
      keys: manifest.keys ?? [],
      devUrl: url
    });
    app = String(answer.id);
    out(`serving ${dir} at ${url}; installing "DEV ${manifest.appName}" on ${tv.address}`);
    await tv.installed(app, out);
    out("installed; it opens on the TV");
  } catch (error) {
    handle.close();
    throw error;
  }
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

/** `tizenshelf dev <dir or .wgt> [--tv ADDRESS] [--code CODE] [--id ID] [--port N] [--host IP]`. */
export async function devCommand(
  args: string[],
  out: (line: string) => void,
  deps: DevDeps & { stop?: Promise<void> } = {}
): Promise<number> {
  const parsed = parseArgs(args, ["tv", "code", "id", "port", "host"]);
  const app = target(parsed, "dev");
  const port = parsed.flags.get("port");
  if (port !== undefined && !(/^\d{1,5}$/.test(port) && Number(port) <= 65535)) {
    throw new UsageError("--port takes a number from 0 to 65535");
  }
  const start = extname(app).toLowerCase() === ".wgt" ? startWidget : startDev;
  const handle = await start(
    {
      dir: app,
      tv: parsed.flags.get("tv"),
      code: parsed.flags.get("code"),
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
