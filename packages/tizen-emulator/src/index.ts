// SPDX-License-Identifier: GPL-3.0-only
// Runs a Tizen TV app on a laptop the way a Tizen 9 TV runs it, in the open.

// A page in Chromium with the TV's user agent, API surface and speed, and its
// web services in Node processes. Everything the app asks the network for is
// recorded with its host and what started it; so is CPU time. Nothing here
// belongs to a particular owner: the profile holds the figures of a Tizen 9 TV
// and the stubs hold the shapes of the Tizen web API.

import { fork, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { dirname, extname, join, normalize, resolve, sep } from "node:path";
import type { Browser, CDPSession, Page } from "playwright-core";

// Loaded on first use: playwright-core needs Node 20, and importing this package must work on the TV's Node 18.
const chromium = (): typeof import("playwright-core").chromium =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  (require("playwright-core") as typeof import("playwright-core")).chromium;
import { clockSource } from "./stubs/clock.js";
import { pageStubSource } from "./stubs/page.js";
import { SERVICE_RUNNER } from "./stubs/service.js";

export interface Profile {
  id: string;
  tizen: string;
  chromium: string;
  userAgent: string;
  viewport: { width: number; height: number };
  language: string;
  model: string;
  firmware: string;
  hardware: { cores: number; deviceMemoryGB: number };
  performance: {
    cpuSlowdown: number;
    browserCpuPercent: number;
    networkMbps: number;
    jsHeapMB: number;
  };
}

export interface LaunchOptions {
  widgetDir: string;
  profile: "tizen-9";
  /** The clock runs this many days ahead, in the page and in the services. */
  clockOffsetDays?: number;
  record: { network: boolean; cpu: boolean };
  /** Refuse every connection beyond this machine (it is still recorded). */
  offline?: boolean;
  /** A Chromium to run; by default Playwright's own download. */
  executablePath?: string;
  /**
   * A site modification: open `url` instead of the widget's own page and run `script` in it from
   * the start of every document, as TizenBrew's DevTools injection does. The widget's services
   * start at once. Requests the script makes show "tizenshelf-module.js" in their initiators.
   */
  siteMod?: { url: string; script: string };
}

export interface RecordedRequest {
  url: string;
  host: string;
  port: number;
  method: string;
  source: "page" | "service";
  /** Chromium's resource type for a page request ("Script", "XHR"...); "tcp" for a service. */
  resourceType: string;
  /** The script addresses that started a page request (its call stack, or the script tag). */
  initiators: string[];
  /** The response's media type, once known. */
  mimeType?: string;
  /** For a service connection: the address it really connected to, which may differ from `host`. */
  address?: string;
}

export interface TvSession {
  page: Page;
  /** The address the widget is served from. */
  origin: string;
  requests(): RecordedRequest[];
  /** CPU time in milliseconds: the page's main thread (at the TV's speed) and the services. */
  cpuMs(): number;
  /** Reads the page's CPU time now and returns `cpuMs()`; the number alone only moves every 250 ms. */
  sampleCpu(): Promise<number>;
  logs(): string[];
  /** What the page's content security policy refused, as the TV would (config.xml's policy). */
  violations(): string[];
  close(): Promise<void>;
}

const packageRoot = resolve(__dirname, "..");

export function loadProfile(id: string): Profile {
  if (!/^[a-z0-9-]+$/.test(id)) throw new Error("Unknown profile " + id);
  return JSON.parse(readFileSync(join(packageRoot, "profiles", id + ".json"), "utf8")) as Profile;
}

/** The Chromium to use when the caller names none, or null when none is installed. */
export function findChromium(): string | null {
  const given = process.env.TIZENSHELF_CHROMIUM;
  const path = given ?? chromium().executablePath();
  return existsSync(path) ? path : null;
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8"
};

const LOOPBACK = /^(localhost|127\.\d+\.\d+\.\d+|\[?::1\]?)$/;
// How long a service has to stop after SIGTERM before it is killed.
const SERVICE_STOP_MS = 5000;

interface WidgetInfo {
  appId: string;
  packageId: string;
  version: string;
  start: string;
  services: Map<string, string>;
  /** The tizen:content-security-policy the TV puts on the app's pages, if it has one. */
  csp?: string;
}

const ENTITIES: Record<string, string> = { amp: "&", apos: "'", quot: '"', lt: "<", gt: ">" };

function attribute(tag: string, name: string): string | undefined {
  return new RegExp("\\s" + name + '="([^"]*)"').exec(tag)?.[1];
}

/** What the TV reads from config.xml to start an app and its services. */
export function readWidget(widgetDir: string): WidgetInfo {
  const xml = readFileSync(join(widgetDir, "config.xml"), "utf8");
  const application = /<tizen:application\b[^>]*>/.exec(xml)?.[0] ?? "";
  const services = new Map<string, string>();
  for (const block of xml.matchAll(/<tizen:service\b[^>]*>[\s\S]*?<\/tizen:service>/g)) {
    const id = attribute(block[0], "id");
    const src = /<tizen:content\b[^>]*>/.exec(block[0])?.[0];
    const file = src ? attribute(src, "src") : undefined;
    if (id && file) services.set(id, file);
  }
  return {
    appId: attribute(application, "id") ?? "unknown.App",
    packageId: attribute(application, "package") ?? "unknown",
    version: /<widget\b[^>]*\sversion="([^"]*)"/.exec(xml)?.[1] ?? "0.0.0",
    start: /<content\b[^>]*\ssrc="([^"]*)"/.exec(xml)?.[1] ?? "index.html",
    services,
    csp: /<tizen:content-security-policy>([^<]*)<\/tizen:content-security-policy>/
      .exec(xml)?.[1]
      .replace(/&(amp|apos|quot|lt|gt);/g, (_, name: string) => ENTITIES[name])
      .trim()
  };
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

const TICKS_PER_SECOND = 100;

/** User plus system CPU time of a process, from the kernel; 0 when it cannot be read. */
function processCpuMs(pid: number | undefined): number {
  if (pid === undefined) return 0;
  try {
    const stat = readFileSync("/proc/" + String(pid) + "/stat", "utf8");
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    return ((Number(fields[11]) + Number(fields[12])) * 1000) / TICKS_PER_SECOND;
  } catch {
    return 0;
  }
}

function insideOf(root: string, file: string): boolean {
  return file === root || file.startsWith(root + sep);
}

interface Host {
  server: Server;
  origin: string;
}

/**
 * The policy as the TV applies it to the app's pages. The page stubs reach the emulator's control
 * path from the page (the TV's own APIs need no network): only that path is added to connect-src.
 */
export function pagePolicy(csp: string, control: string): string {
  const parts = csp
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean);
  const at = parts.findIndex((part) => /^connect-src\s/.test(part));
  if (at >= 0) parts[at] += " " + control;
  else {
    // no connect-src: connections fall back to default-src, so the control path joins a copy of it
    const fallback = parts.find((part) => /^default-src\s/.test(part));
    if (fallback) parts.push(fallback.replace(/^default-src/, "connect-src") + " " + control);
  }
  return parts.join("; ");
}

function startHost(
  widgetDir: string,
  onControl: (action: string, body: Record<string, unknown>) => Record<string, unknown>,
  csp?: string
): Promise<Host> {
  const root = resolve(widgetDir);
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (request.method === "POST" && url.pathname.startsWith("/__tv/")) {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        let answer: Record<string, unknown> = {};
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<
            string,
            unknown
          >;
          answer = onControl(url.pathname.slice(6), body);
        } catch {
          answer = { error: true };
        }
        response.setHeader("Content-Type", "application/json");
        response.end(JSON.stringify(answer));
      });
      return;
    }
    const file = normalize(join(root, decodeURIComponent(url.pathname)));
    if (!insideOf(root, file) || !existsSync(file) || file === root) {
      response.statusCode = 404;
      response.end();
      return;
    }
    response.setHeader("Content-Type", TYPES[extname(file)] ?? "application/octet-stream");
    if (csp && extname(file) === ".html") {
      const address = server.address();
      const port = address && typeof address === "object" ? address.port : 0;
      response.setHeader(
        "Content-Security-Policy",
        pagePolicy(csp, "http://127.0.0.1:" + String(port) + "/__tv/")
      );
    }
    try {
      response.end(readFileSync(file));
    } catch {
      response.statusCode = 404;
      response.end();
    }
  });
  return new Promise((done) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      done({ server, origin: "http://127.0.0.1:" + String(port) });
    });
  });
}

interface Stack {
  callFrames: { url: string }[];
  parent?: Stack;
}

function scriptUrls(initiator: { url?: string; stack?: Stack }): string[] {
  const urls = new Set<string>();
  if (initiator.url) urls.add(initiator.url);
  let stack = initiator.stack;
  while (stack) {
    for (const frame of stack.callFrames) if (frame.url) urls.add(frame.url);
    stack = stack.parent;
  }
  return [...urls];
}

/** Starts a widget's page in Chromium, ready to look at. Services start when the page asks. */
export async function launchTv(options: LaunchOptions): Promise<TvSession> {
  const profile = loadProfile(options.profile);
  const widget = readWidget(options.widgetDir);
  const offsetMs = (options.clockOffsetDays ?? 0) * 86400 * 1000;
  const work = mkdtempSync(join(tmpdir(), "tizenshelf-tv-"));
  // The app's private storage ("wgt-private" and friends) lives here, and nowhere else.
  const dataDir = join(work, "data");
  mkdirSync(dataDir);
  const runner = join(work, "service-runner.cjs");
  writeFileSync(runner, SERVICE_RUNNER);

  const recorded: RecordedRequest[] = [];
  const logLines: string[] = [];
  const children = new Map<string, ChildProcess>();
  let pageCpuMs = 0;
  let serviceCpuMs = 0;

  const dataPath = (location: string): string | null => {
    const file = resolve(
      dataDir,
      "." + sep + location.replace(/^[a-z-]+:\/\//, "").replace(/^\/+/, "")
    );
    return insideOf(dataDir, file) ? file : null;
  };

  const startService = (id: string): boolean => {
    const file = widget.services.get(id);
    if (!file) return false;
    if (children.has(id)) return true;
    const serviceFile = resolve(options.widgetDir, file);
    if (!insideOf(resolve(options.widgetDir), serviceFile) || !existsSync(serviceFile)) {
      return false;
    }
    // Only PATH is in the environment; the rest is sent as a message the runner reads first.
    const child = fork(runner, [], { silent: true, env: { PATH: process.env.PATH ?? "" } });
    child.send({
      clock: clockSource(offsetMs),
      offline: options.offline === true,
      appId: widget.appId,
      packageId: widget.packageId,
      file: serviceFile
    });
    children.set(id, child);
    for (const stream of [child.stdout, child.stderr]) {
      stream?.on("data", (chunk: Buffer) => {
        for (const line of chunk.toString("utf8").split("\n")) {
          if (line) logLines.push("[service " + id + "] " + line);
        }
      });
    }
    child.on(
      "message",
      (message: {
        type: string;
        host?: string;
        port?: number;
        address?: string;
        method?: string;
      }) => {
        if (!options.record.network) return;
        const name = message.host ?? "";
        const port = message.port ?? 0;
        if (message.type === "connected") {
          const open = recorded.find(
            (item) =>
              item.source === "service" &&
              item.host === name &&
              item.port === port &&
              item.address === undefined
          );
          if (open) open.address = message.address;
          return;
        }
        recorded.push({
          url: "tcp://" + name + ":" + String(port),
          host: name,
          port,
          method: message.method ?? "CONNECT",
          source: "service",
          resourceType: "tcp",
          initiators: []
        });
      }
    );
    child.on("exit", (code, signal) => {
      if (code !== 0 && signal === null)
        logLines.push("crash: service " + id + " exited " + String(code));
    });
    return true;
  };

  const host = await startHost(
    options.widgetDir,
    (action, body) => {
      if (action === "service-start") return { ok: startService(text(body.id)) };
      if (action === "fs") {
        const file = dataPath(text(body.path));
        if (!file) return {};
        const op = body.op;
        if (op === "read") return existsSync(file) ? { text: readFileSync(file, "utf8") } : {};
        if (op === "write") {
          mkdirSync(dirname(file), { recursive: true });
          writeFileSync(file, text(body.text));
          return {};
        }
        if (op === "stat") {
          if (!existsSync(file)) return {};
          return { kind: file.endsWith(sep) || !/\.[^/]+$/.test(file) ? "dir" : "file" };
        }
        return {};
      }
      return {};
    },
    widget.csp
  );

  // Everything started so far is stopped again when the rest fails (a browser that cannot start,
  // a page that does not load): an open server here kept the caller's process alive for good.
  let launched: Browser | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  const release = async (): Promise<void> => {
    clearInterval(timer);
    for (const child of children.values()) child.kill("SIGKILL");
    await launched?.close().catch(() => undefined);
    host.server.close();
    host.server.closeAllConnections();
    rmSync(work, { recursive: true, force: true });
  };
  const start = async (): Promise<TvSession> => {
    const browser: Browser = await chromium().launch({
      headless: true,
      executablePath: options.executablePath ?? findChromium() ?? undefined,
      args: [
        "--disable-gpu",
        "--num-raster-threads=1",
        "--disable-blink-features=AutomationControlled",
        "--autoplay-policy=no-user-gesture-required",
        "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
        "--js-flags=--max-old-space-size=" + String(profile.performance.jsHeapMB)
      ]
    });
    launched = browser;
    const context = await browser.newContext({
      userAgent: profile.userAgent,
      viewport: profile.viewport,
      locale: profile.language
    });
    await context.addInitScript(
      pageStubSource({
        appId: widget.appId,
        packageId: widget.packageId,
        version: widget.version,
        services: [...widget.services.keys()],
        control: host.origin + "/__tv",
        profile
      }) +
        "\n" +
        clockSource(offsetMs)
    );
    if (options.siteMod) {
      // A separate script, so the page stubs survive a module that throws.
      await context.addInitScript(
        options.siteMod.script + "\n//# sourceURL=tizenshelf-module.js\n"
      );
    }
    if (options.offline) {
      await context.route(/^https?:\/\//, (route) => {
        const url = new URL(route.request().url());
        return LOOPBACK.test(url.hostname) ? route.continue() : route.abort("internetdisconnected");
      });
    }
    const page = await context.newPage();
    const violations: string[] = [];
    page.on("console", (message) => {
      if (message.type() !== "error") return;
      logLines.push("[page] " + message.text());
    });
    page.on("pageerror", (error) => logLines.push("[page] " + error.message));
    page.on("crash", () => logLines.push("crash: the page crashed"));

    const session: CDPSession = await context.newCDPSession(page);
    const pending = new Map<string, RecordedRequest>();
    // What the TV's Chromium says about itself, so userAgentData agrees with the user agent string.
    await session.send("Emulation.setUserAgentOverride", {
      userAgent: profile.userAgent,
      platform: "Linux armv7l",
      userAgentMetadata: {
        brands: [
          { brand: "Chromium", version: "120" },
          { brand: "Not_A Brand", version: "24" }
        ],
        fullVersion: profile.chromium,
        platform: "Linux",
        platformVersion: "",
        architecture: "arm",
        model: "",
        mobile: false
      }
    });
    const byUrl = new Map<string, RecordedRequest>();
    await session.send("Network.enable");
    // The browser reports what the policy refused in its log, not on the page's console.
    session.on("Log.entryAdded", (event) => {
      if (event.entry.text.includes("Content Security Policy")) violations.push(event.entry.text);
    });
    await session.send("Log.enable");
    if (options.record.network) {
      const own = host.origin + "/__tv/";
      session.on("Network.requestWillBeSent", (event) => {
        if (event.request.url.startsWith(own)) return;
        let parsed: URL;
        try {
          parsed = new URL(event.request.url);
        } catch {
          return;
        }
        // blob: and other local schemes have no host; only the network counts.
        if (!/^(https?|wss?):$/.test(parsed.protocol)) return;
        const entry: RecordedRequest = {
          url: event.request.url,
          host: parsed.hostname,
          port:
            Number(parsed.port) ||
            (parsed.protocol === "https:" || parsed.protocol === "wss:" ? 443 : 80),
          method: event.request.method,
          source: "page",
          resourceType: event.type ?? "Other",
          initiators: scriptUrls(event.initiator)
        };
        // The context's own event may have come first, without initiators: fill that one in.
        const early = byUrl.get(event.request.url);
        if (early?.initiators.length === 0 && early.mimeType === undefined) {
          Object.assign(early, entry);
          pending.set(event.requestId, early);
          return;
        }
        pending.set(event.requestId, entry);
        byUrl.set(event.request.url, entry);
        recorded.push(entry);
      });
      // What the CDP session on the page does not see: WebSockets, and workers' own requests.
      const add = (url: string, resourceType: string) => {
        let parsed: URL;
        try {
          parsed = new URL(url);
        } catch {
          return;
        }
        if (url.startsWith(own) || byUrl.has(url) || !/^(https?|wss?):$/.test(parsed.protocol))
          return;
        const entry: RecordedRequest = {
          url,
          host: parsed.hostname,
          port: Number(parsed.port) || (/^(https|wss):$/.test(parsed.protocol) ? 443 : 80),
          method: "GET",
          source: "page",
          resourceType,
          initiators: []
        };
        byUrl.set(url, entry);
        recorded.push(entry);
      };
      page.on("websocket", (socket) => {
        add(socket.url(), "WebSocket");
      });
      context.on("request", (request) => {
        add(request.url(), request.resourceType());
      });
      session.on("Network.responseReceived", (event) => {
        const entry = pending.get(event.requestId);
        if (entry) entry.mimeType = event.response.mimeType;
      });
    }
    // The TV's speed: slower code, a 92 Mbit/s line, and the TV's cores and heap above.
    await session.send("Emulation.setCPUThrottlingRate", { rate: profile.performance.cpuSlowdown });
    const bytesPerSecond = (profile.performance.networkMbps * 1e6) / 8;
    await session.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 0,
      downloadThroughput: bytesPerSecond,
      uploadThroughput: bytesPerSecond
    });
    if (options.record.cpu) await session.send("Performance.enable");
    const sample = async () => {
      if (!options.record.cpu) return;
      // The services' CPU is read from outside (the kernel's count for the process), never from their own word.
      let total = 0;
      for (const child of children.values()) total += processCpuMs(child.pid);
      serviceCpuMs = Math.max(serviceCpuMs, total);
      try {
        const { metrics } = await session.send("Performance.getMetrics");
        pageCpuMs = (metrics.find((metric) => metric.name === "TaskDuration")?.value ?? 0) * 1000;
      } catch {
        // The page is gone.
      }
    };
    timer = setInterval(() => void sample(), 250);

    if (options.siteMod) {
      for (const id of widget.services.keys()) startService(id);
      // A site that is down or refuses is not a finding about the module.
      await page
        .goto(options.siteMod.url, { waitUntil: "load", timeout: 30000 })
        .catch((error: unknown) => {
          logLines.push("[page] could not open the site: " + String(error).slice(0, 200));
        });
    } else {
      await page.goto(host.origin + "/" + widget.start.replace(/^\/+/, ""), {
        waitUntil: "load",
        timeout: 30000
      });
    }

    const cpuMs = () => pageCpuMs + serviceCpuMs;
    return {
      page,
      origin: host.origin,
      requests: () => recorded.slice(),
      cpuMs,
      async sampleCpu() {
        await sample();
        return cpuMs();
      },
      logs: () => logLines.slice(),
      violations: () => violations.slice(),
      async close() {
        clearInterval(timer);
        await sample();
        for (const child of children.values()) child.kill("SIGTERM");
        // onStop() gets a few seconds; a service whose code never yields never sees SIGTERM.
        await Promise.all(
          [...children.values()].map(
            (child) =>
              new Promise<void>((done) => {
                if (child.exitCode !== null || child.signalCode !== null) {
                  done();
                  return;
                }
                const kill = setTimeout(() => child.kill("SIGKILL"), SERVICE_STOP_MS);
                child.once("exit", () => {
                  clearTimeout(kill);
                  done();
                });
              })
          )
        );
        await browser.close().catch(() => undefined);
        host.server.close();
        host.server.closeAllConnections();
        rmSync(work, { recursive: true, force: true });
      }
    };
  };
  try {
    return await start();
  } catch (error) {
    await release();
    throw error;
  }
}
