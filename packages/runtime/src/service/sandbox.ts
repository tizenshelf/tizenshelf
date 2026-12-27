// SPDX-License-Identifier: GPL-3.0-only
// Runs a TizenBrew module's service the way TizenBrew does, inside the guard.

// The module runs in a fresh vm context that holds only what is listed here:
// the language's own built-ins, console, timers (tracked, so stop() can end
// them), a process stand-in, Buffer, tizen, module/exports and a require that
// is the guard. Everything a module can call is made inside the context
// (`wrap`), so `require.constructor` and `Function` are the context's own and
// lead nowhere. Relative requires load files from the module's folder only.

import * as fs from "fs";
import * as path from "path";
import * as util from "util";
import * as vm from "vm";
import { createGuard, guardError, isAllowedCore, type GuardOptions } from "./guard";

export interface ServiceOptions extends Omit<GuardOptions, "onServer" | "realRequire"> {
  /** What the module sees as `tizen` (the service's own global in the app). */
  tizen?: unknown;
  /** The module's main file, which relative requires start from. */
  entryFile?: string;
}

export interface RunningService {
  /** Closes the servers and cancels the timers the module started. */
  stop(): void;
}

type AnyFunction = (...args: unknown[]) => unknown;

const MAX_MODULE_BYTES = 8 * 1024 * 1024;
const MAX_LOG_LINE = 500;

// Runs inside the context. `host` holds plain functions and strings; every function the
// module can see is a wrapper made here, so the module never holds a host function.
const BOOTSTRAP = `(function (host) {
  var self = this;
  function wrap(fn) {
    return function () { return fn.apply(undefined, arguments); };
  }
  function copyList(list) { var out = []; for (var i = 0; i < list.length; i++) out.push(list[i]); return out; }
  function handle(id) {
    return {
      _id: id,
      ref: function () { return this; },
      unref: function () { host.unref(id); return this; }
    };
  }
  function timer(kind) {
    return function (fn) {
      var rest = copyList(arguments).slice(1);
      return handle(host.timer(kind, fn, rest));
    };
  }
  function clearer(kind) {
    return function (item) { if (item && typeof item._id === "number") host.clear(kind, item._id); };
  }
  var timers = {
    setTimeout: timer("timeout"), setInterval: timer("interval"), setImmediate: timer("immediate"),
    clearTimeout: clearer("timeout"), clearInterval: clearer("interval"), clearImmediate: clearer("immediate")
  };
  function consoleMethod(level) {
    return function () { host.console(level, copyList(arguments)); };
  }
  var consoleObject = {};
  ["log", "info", "warn", "error", "debug", "trace", "dir"].forEach(function (name) {
    consoleObject[name] = consoleMethod(name);
  });
  function quiet() { return processObject; }
  var stream = { write: function () { return true; }, isTTY: false, end: function () {} };
  var processObject = {
    env: JSON.parse(host.env), version: host.version, versions: JSON.parse(host.versions),
    platform: host.platform, arch: host.arch, pid: host.pid, title: "node", argv: [], execArgv: [],
    release: { name: "node" }, exitCode: undefined,
    stdout: stream, stderr: stream,
    cwd: wrap(host.cwd), uptime: wrap(host.uptime),
    hrtime: function (previous) {
      var result = host.hrtime(previous ? [previous[0], previous[1]] : undefined);
      return [result[0], result[1]];
    },
    memoryUsage: function () { return JSON.parse(host.memory()); },
    nextTick: function (fn) { host.tick(fn, copyList(arguments).slice(1)); },
    emitWarning: function () {},
    on: quiet, once: quiet, addListener: quiet, off: quiet, removeListener: quiet,
    removeAllListeners: quiet, setMaxListeners: quiet, listeners: function () { return []; },
    emit: function () { return false; },
    exit: function () { host.exit(); }
  };
  var moduleObject = { exports: {} };
  var context = {
    process: processObject, console: consoleObject, module: moduleObject, exports: moduleObject.exports,
    setTimeout: timers.setTimeout, setInterval: timers.setInterval, setImmediate: timers.setImmediate,
    clearTimeout: timers.clearTimeout, clearInterval: timers.clearInterval, clearImmediate: timers.clearImmediate,
    require: wrap(host.require), timers: timers
  };
  Object.keys(context).forEach(function (name) {
    if (name !== "timers") self[name] = context[name];
  });
  return { timers: timers, wrap: wrap, parseJson: function (text) { return JSON.parse(text); } };
})`;

interface Bootstrapped {
  timers: Record<string, unknown>;
  wrap(fn: AnyFunction): AnyFunction;
  parseJson(text: string): unknown;
}

const EXTENSIONS = ["", ".js", ".json", "/index.js"];

export function runModuleService(code: string, options: ServiceOptions): RunningService {
  const servers: { close(): void }[] = [];
  const timers = new Map<number, { kind: string; handle: unknown }>();
  let lastTimer = 0;
  let stopped = false;
  const moduleDir = path.resolve(options.moduleDir);
  const entryFile = options.entryFile ?? path.join(moduleDir, "service.js");
  const context = vm.createContext({});

  // A host callback that must never throw into the host's event loop.
  const guarded = function (what: string, fn: () => void): void {
    try {
      fn();
    } catch (error) {
      const failure = error as { name?: unknown; message?: unknown };
      options.log(what + " failed: " + String(failure.name) + ": " + String(failure.message));
    }
  };
  const realOf = function (target: string): string {
    try {
      return fs.realpathSync(target);
    } catch {
      return target;
    }
  };

  const guardRequire = createGuard({
    dataDir: options.dataDir,
    moduleDir: options.moduleDir,
    hosts: options.hosts,
    log: options.log,
    realRequire: require,
    onServer: function (server) {
      servers.push(server);
    }
  });

  const loaded: Record<string, unknown> = {};

  // A file of the module's own folder, found by the usual extensions, judged by its real path.
  const resolveFile = function (base: string): string | undefined {
    for (let i = 0; i < EXTENSIONS.length; i += 1) {
      const candidate = base + EXTENSIONS[i];
      try {
        if (!fs.statSync(candidate).isFile()) continue;
      } catch {
        continue;
      }
      const real = realOf(candidate);
      if (real === realOf(moduleDir) || real.startsWith(realOf(moduleDir) + path.sep)) return real;
    }
    return undefined;
  };

  const requireFrom = function (fromDir: string, id: string): unknown {
    if (typeof id !== "string") throw guardError("require of a name that is not text");
    if (/^\.\.?(\/|$)/.test(id)) {
      const found = resolveFile(path.resolve(fromDir, id));
      if (!found) {
        options.log("guard: require " + id + " refused");
        throw guardError("require " + id);
      }
      return loadFile(found);
    }
    const name = id.replace(/^node:/, "");
    if (name === "timers") return boot.timers;
    // A package in the module's own node_modules, unless the name is a core module.
    if (!isAllowedCore(name) && /^[@0-9A-Za-z._~][0-9A-Za-z._~/@-]*$/.test(id)) {
      let dir = fromDir;
      for (;;) {
        const found = resolveFile(path.join(dir, "node_modules", id));
        if (found) return loadFile(found);
        if (dir === moduleDir || !dir.startsWith(moduleDir)) break;
        dir = path.dirname(dir);
      }
    }
    return guardRequire(name);
  };

  const loadFile = function (file: string): unknown {
    if (Object.prototype.hasOwnProperty.call(loaded, file))
      return (loaded[file] as { exports: unknown }).exports;
    const size = fs.statSync(file).size;
    if (size > MAX_MODULE_BYTES) throw guardError("require of a file above 8 MiB");
    const text = fs.readFileSync(file, "utf8");
    const holder = { exports: boot.parseJson("{}") };
    loaded[file] = holder;
    if (file.endsWith(".json")) {
      holder.exports = boot.parseJson(text);
      return holder.exports;
    }
    const wrapper = vm.runInContext(
      "(function (exports, require, module, __filename, __dirname) {" + text + "\n})",
      context,
      { filename: file }
    ) as AnyFunction;
    const dir = path.dirname(file);
    const moduleObject = vm.runInContext("({})", context) as { exports: unknown };
    moduleObject.exports = holder.exports;
    loaded[file] = moduleObject;
    wrapper.call(
      moduleObject.exports,
      moduleObject.exports,
      boot.wrap(function (id) {
        return requireFrom(dir, id as string);
      }),
      moduleObject,
      file,
      dir
    );
    return moduleObject.exports;
  };

  const host = {
    env: JSON.stringify(process.env),
    version: process.version,
    versions: JSON.stringify(process.versions),
    platform: process.platform,
    arch: process.arch,
    pid: process.pid,
    cwd: function () {
      return process.cwd();
    },
    uptime: function () {
      return process.uptime();
    },
    hrtime: function (previous: unknown) {
      return process.hrtime(previous as [number, number] | undefined);
    },
    memory: function () {
      return JSON.stringify(process.memoryUsage());
    },
    tick: function (fn: unknown, args: unknown[]) {
      if (stopped || typeof fn !== "function") return;
      process.nextTick(function () {
        guarded("nextTick callback", function () {
          (fn as AnyFunction)(...args);
        });
      });
    },
    timer: function (kind: string, fn: unknown, args: unknown[]) {
      if (typeof fn !== "function") throw new TypeError("callback must be a function");
      const id = (lastTimer += 1);
      const callback = function (): void {
        if (kind !== "interval") timers.delete(id);
        guarded(kind + " callback", function () {
          (fn as AnyFunction)(...args);
        });
      };
      const make =
        kind === "interval" ? setInterval : kind === "immediate" ? setImmediate : setTimeout;
      const extra = kind === "immediate" ? [] : [Number(args.shift()) || 0];
      const handle = (make as unknown as AnyFunction)(callback, ...extra);
      timers.set(id, { kind: kind, handle: handle });
      return id;
    },
    clear: function (kind: string, id: number) {
      const entry = timers.get(id);
      if (entry?.kind !== kind) return;
      timers.delete(id);
      clearTimeout(entry.handle as NodeJS.Timeout);
      clearInterval(entry.handle as NodeJS.Timeout);
      clearImmediate(entry.handle as NodeJS.Immediate);
    },
    unref: function (id: number) {
      const entry = timers.get(id);
      if (entry && typeof (entry.handle as { unref?: unknown }).unref === "function")
        (entry.handle as { unref(): void }).unref();
    },
    console: function (level: string, args: unknown[]) {
      options.log(
        "console." + level + ": " + util.format(...(args as [string])).slice(0, MAX_LOG_LINE)
      );
    },
    exit: function () {
      // process.exit in the module ends the module, not the app.
      stop();
    },
    require: function (id: unknown) {
      return requireFrom(path.dirname(entryFile), id as string);
    }
  };

  const stop = function (): void {
    stopped = true;
    servers.splice(0).forEach(function (server) {
      try {
        server.close();
      } catch {
        // Already closed.
      }
    });
    timers.forEach(function (entry) {
      clearTimeout(entry.handle as NodeJS.Timeout);
      clearInterval(entry.handle as NodeJS.Timeout);
      clearImmediate(entry.handle as NodeJS.Immediate);
    });
    timers.clear();
  };

  const boot = (
    vm.runInContext(BOOTSTRAP, context, { filename: "tizenshelf-bootstrap.js" }) as AnyFunction
  ).call(context, host) as Bootstrapped;
  // The few values a module needs that no wrapper can make.
  const inContextSet = vm.runInContext(
    "(function (name, value) { this[name] = value; })",
    context
  ) as AnyFunction;
  inContextSet.call(context, "Buffer", Buffer);
  if (options.tizen !== undefined) inContextSet.call(context, "tizen", options.tizen);
  inContextSet.call(context, "__filename", entryFile);
  inContextSet.call(context, "__dirname", path.dirname(entryFile));

  try {
    vm.runInContext(code, context, { filename: entryFile });
  } catch (error) {
    // The module crashed on start; the app goes on without its service.
    const failure = error as { name?: unknown; message?: unknown };
    options.log("service crashed: " + String(failure.name) + ": " + String(failure.message));
  }
  return { stop: stop };
}
