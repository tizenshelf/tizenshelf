// SPDX-License-Identifier: GPL-3.0-only
// The guard around a module service's require(): what a module may do on the TV, and what it may not.

// A packed app's own service may run a module's Node code. The guard is an
// allow-list: only the core modules a module needs are reachable at all, each
// of them either as it is (events, util, ...) or wrapped. Files are readable
// in the data and module folders and writable in the data folder only, judged
// by the real path (links are followed before the check). The network is open
// to the hosts the catalog entry declares and to the TV itself, but never to
// the TV's own debug bridge (26101) or the store's API (2790).
//
// It is a fence, not a boundary: it stops the escapes the reviews found and
// every honest mistake, but objects that core modules hand back still carry
// the host's own Function, so code written to escape can still find a way.

import * as dgram from "dgram";
import * as dns from "dns";
import * as constants from "constants";
import * as fs from "fs";
import * as http from "http";
import * as https from "https";
import * as net from "net";
import * as path from "path";

export interface GuardOptions {
  /** The folder the module may read and write. */
  dataDir: string;
  /** The module's own files, readable only. */
  moduleDir: string;
  /** Hosts from the catalog entry; "*" allows any. 127.0.0.1 and localhost always work. */
  hosts: string[];
  log: (line: string) => void;
  /** The runtime's own require, used for the core modules that need no wrapper. */
  realRequire: (id: string) => unknown;
  /** Called with every server and socket the module starts, so it can be closed. */
  onServer?: (server: { close(): void }) => void;
}

type AnyFunction = (...args: unknown[]) => unknown;

/** Ports a module never reaches, on any host: the TV's debug bridge and the store's API. */
const FORBIDDEN_PORTS = [26101, 2790];
const LOCAL_HOSTS = ["127.0.0.1", "localhost", "::1"];
// Core modules that are safe as they are.
const PLAIN_MODULES = [
  "events",
  "os",
  "util",
  "path",
  "url",
  "querystring",
  "crypto",
  "buffer",
  "stream",
  "string_decoder",
  "zlib",
  // Needed by TizenTube's bundle (express and its helpers); neither reaches files or the network.
  "assert",
  "async_hooks"
];

// What each fs function does with its first path (and a second, for moves and links).
const FS_READ = [
  "readFile",
  "readdir",
  "stat",
  "lstat",
  "exists",
  "access",
  "readlink",
  "realpath",
  "createReadStream",
  "watch",
  "watchFile",
  "unwatchFile",
  "opendir"
];
const FS_WRITE = [
  "writeFile",
  "appendFile",
  "mkdir",
  "rmdir",
  "unlink",
  "truncate",
  "chmod",
  "lchmod",
  "chown",
  "lchown",
  "utimes",
  "lutimes",
  "mkdtemp",
  "rm",
  "createWriteStream"
];
const FS_TWO_PATHS_WRITE = ["rename", "link", "symlink"];
// Work on a file descriptor: allowed only for descriptors the module opened itself.
const FS_DESCRIPTOR = [
  "read",
  "write",
  "close",
  "fstat",
  "fsync",
  "fdatasync",
  "ftruncate",
  "futimes",
  "fchmod",
  "fchown"
];

export function contains(list: string[], value: string): boolean {
  return list.some(function (item) {
    return item === value;
  });
}

/** An Error the module sees; the code lets its callers tell a refusal from a failure. */
export function guardError(what: string): Error {
  const error = new Error("guard: " + what + " refused") as Error & { code: string };
  error.code = "GUARD_REFUSED";
  return error;
}

function copyOf(source: object): Record<string, unknown> {
  const copy: Record<string, unknown> = {};
  Object.keys(source).forEach(function (name) {
    copy[name] = (source as Record<string, unknown>)[name];
  });
  return copy;
}

// Whether open flags (a string or a number) only read.
function readOnlyFlags(flags: unknown): boolean {
  if (flags === undefined || flags === null) return true;
  if (typeof flags === "string") return /^(r|rs|sr)$/.test(flags);
  if (typeof flags === "number") {
    const writing =
      constants.O_WRONLY |
      constants.O_RDWR |
      constants.O_CREAT |
      constants.O_APPEND |
      constants.O_TRUNC;
    return (flags & writing) === 0;
  }
  return false;
}

/** Whether a name is one of the core modules a module may require. */
export function isAllowedCore(name: string): boolean {
  return (
    contains(PLAIN_MODULES, name) ||
    contains(["fs", "net", "http", "https", "dgram", "dns", "tty", "timers"], name)
  );
}

/** Logs the refusal and throws the error the module sees. */
type Refuse = (what: string) => never;
/** Hands a server or socket the module started to `onServer`; returns it. */
type Track = (server: unknown) => unknown;
type Constructor = new (...args: unknown[]) => unknown;

// --- files: the real path decides ---

/** The real path of the nearest part that exists, with the rest added back. */
function realOf(target: string): string {
  let current = path.resolve(target);
  const rest: string[] = [];
  for (;;) {
    try {
      return path.join(fs.realpathSync(current), ...rest.reverse());
    } catch {
      const parent = path.dirname(current);
      /* c8 ignore next 2 -- unreachable: realpath of the root always succeeds, so the walk stops there */
      if (parent === current) return path.resolve(target);
      rest.push(path.basename(current));
      current = parent;
    }
  }
}

function inside(dir: string, target: string): boolean {
  return target === dir || target.startsWith(dir + path.sep);
}

/** What a path may be used for: read in the data and module folders, written in the data folder. */
interface PathRules {
  checkRead: (name: string, value: unknown) => void;
  checkWrite: (name: string, value: unknown) => void;
  /** Read or write by the open flags in the arguments (args[flagsAt], or a `flag` option). */
  checkByFlags: (name: string, args: unknown[], flagsAt?: number) => void;
}

function createPathRules(options: GuardOptions, refuse: Refuse): PathRules {
  const toPath = function (value: unknown, what: string): string {
    let text: string | undefined;
    if (typeof value === "string") text = value;
    else if (Buffer.isBuffer(value)) text = value.toString("utf8");
    if (text === undefined || text.includes("\0"))
      return refuse(what + " with a path that is not plain text");
    return text;
  };
  const checkRead = function (name: string, value: unknown): void {
    const target = realOf(toPath(value, "fs." + name));
    if (!inside(realOf(options.dataDir), target) && !inside(realOf(options.moduleDir), target))
      refuse("fs." + name + " " + target);
  };
  const checkWrite = function (name: string, value: unknown): void {
    const target = realOf(toPath(value, "fs." + name));
    if (!inside(realOf(options.dataDir), target)) refuse("fs." + name + " " + target);
  };
  // `{ flag: "w" }` on a read function, or "r+" on open, makes it a write.
  const checkByFlags = function (name: string, args: unknown[], flagsAt?: number): void {
    let flags: unknown = flagsAt === undefined ? undefined : args[flagsAt];
    args.forEach(function (arg, index) {
      if (index > 0 && typeof arg === "object" && arg !== null) {
        const given = arg as { flag?: unknown; flags?: unknown; fd?: unknown };
        if (given.fd !== undefined) refuse("fs." + name + " with a descriptor option");
        if (given.flag !== undefined) flags = given.flag;
        if (given.flags !== undefined) flags = given.flags;
      }
    });
    (readOnlyFlags(flags) ? checkRead : checkWrite)(name, args[0]);
  };
  return { checkRead: checkRead, checkWrite: checkWrite, checkByFlags: checkByFlags };
}

/** The file descriptors the module opened itself: the only ones it may use. */
interface Descriptors {
  opened: (fd: number) => void;
  check: (name: string, fd: unknown) => void;
  forget: (fd: unknown) => void;
}

function createDescriptors(refuse: Refuse): Descriptors {
  const fds: number[] = [];
  return {
    opened: function (fd) {
      fds.push(fd);
    },
    check: function (name, fd) {
      if (typeof fd !== "number" || !fds.some((open) => open === fd))
        refuse("fs." + name + " on a descriptor the module did not open");
    },
    forget: function (fd) {
      const at = fds.indexOf(fd as number);
      if (at >= 0) fds.splice(at, 1);
    }
  };
}

/** What both guards of the fs functions need. */
interface FileGuard {
  rules: PathRules;
  descriptors: Descriptors;
  refuse: Refuse;
}

/** open: checked by its flags, and the descriptor it gives is remembered. */
function guardOpen(
  files: FileGuard,
  name: string,
  original: AnyFunction,
  owner: object,
  promise: boolean
): AnyFunction {
  const sync = name.endsWith("Sync");
  return function (...args: unknown[]): unknown {
    files.rules.checkByFlags(name, args, 1);
    if (promise) return original.apply(owner, args);
    if (sync) {
      const fd = original.apply(owner, args) as number;
      files.descriptors.opened(fd);
      return fd;
    }
    const last = args.length - 1;
    const done = args[last];
    if (typeof done === "function") {
      args[last] = function (error: unknown, fd: unknown): unknown {
        if (!error) files.descriptors.opened(fd as number);
        return (done as AnyFunction)(error, fd);
      };
    }
    return original.apply(owner, args);
  };
}

/** The checks to run before an fs function by its name without Sync; null for none it allows. */
function checksFor(
  files: FileGuard,
  base: string,
  promise: boolean
): ((name: string, args: unknown[]) => void) | null {
  const rules = files.rules;
  if (base === "createReadStream" || base === "readFile") return rules.checkByFlags;
  if (contains(FS_READ, base)) {
    return function (name, args) {
      rules.checkRead(name, args[0]);
    };
  }
  if (contains(FS_WRITE, base)) {
    return function (name, args) {
      rules.checkWrite(name, args[0]);
    };
  }
  if (contains(FS_TWO_PATHS_WRITE, base)) {
    return function (name, args) {
      rules.checkWrite(name, args[0]);
      rules.checkWrite(name, args[1]);
    };
  }
  if (base === "copyFile" || base === "cp") {
    return function (name, args) {
      rules.checkRead(name, args[0]);
      rules.checkWrite(name, args[1]);
    };
  }
  if (!promise && contains(FS_DESCRIPTOR, base)) {
    return function (name, args) {
      files.descriptors.check(name, args[0]);
      if (base === "close") files.descriptors.forget(args[0]);
    };
  }
  return null;
}

/** The same rules for fs and fs.promises; a function no rule allows is refused when called. */
function guardFunction(
  files: FileGuard,
  name: string,
  original: AnyFunction,
  owner: object,
  promise: boolean,
  label: string
): AnyFunction {
  const base = name.replace(/Sync$/, "");
  if (base === "open") return guardOpen(files, name, original, owner, promise);
  const check = checksFor(files, base, promise);
  if (!check) {
    return function (): never {
      return files.refuse(label);
    };
  }
  return function (...args: unknown[]): unknown {
    check(name, args);
    return original.apply(owner, args);
  };
}

/** Streams made with `new` go through the same check as the functions that make them. */
function guardStream(
  Real: Constructor,
  check: (name: string, args: unknown[]) => void,
  label: string
): unknown {
  const Guarded = function (this: unknown, ...args: unknown[]): unknown {
    check(label, args);
    return new Real(...args);
  };
  (Guarded as { prototype: unknown }).prototype = Real.prototype as unknown;
  return Guarded;
}

function guardPromises(
  files: FileGuard,
  promises: Record<string, unknown>
): Record<string, unknown> {
  const guarded: Record<string, unknown> = {};
  Object.keys(promises).forEach(function (name) {
    const value = promises[name];
    if (typeof value !== "function") return;
    guarded[name] = guardFunction(
      files,
      name,
      value as AnyFunction,
      promises,
      true,
      "fs.promises." + name
    );
  });
  return guarded;
}

function guardFs(files: FileGuard): Record<string, unknown> {
  const real = fs as unknown as Record<string, unknown>;
  const guarded: Record<string, unknown> = {};
  Object.keys(real).forEach(function (name) {
    const value = real[name];
    if (name === "promises" || name === "constants") return;
    guarded[name] =
      typeof value === "function"
        ? guardFunction(files, name, value as AnyFunction, fs, false, "fs." + name)
        : value;
  });
  guarded.constants = fs.constants;
  // Read-only classes that hold no file.
  ["Stats", "Dirent"].forEach(function (name) {
    guarded[name] = real[name];
  });
  guarded.ReadStream = guardStream(
    fs.ReadStream as unknown as Constructor,
    function (name, args) {
      files.rules.checkByFlags(name, args);
    },
    "ReadStream"
  );
  guarded.WriteStream = guardStream(
    fs.WriteStream as unknown as Constructor,
    function (name, args) {
      files.rules.checkWrite(name, args[0]);
      files.rules.checkByFlags(name, args);
    },
    "WriteStream"
  );
  guarded.FileReadStream = guarded.ReadStream;
  guarded.FileWriteStream = guarded.WriteStream;
  const promises = (fs as unknown as { promises?: Record<string, unknown> }).promises;
  if (promises) guarded.promises = guardPromises(files, promises);
  return guarded;
}

// --- the network ---

/** Where a connection or request may go: the declared hosts and the TV, never the forbidden ports. */
interface NetRules {
  /** net.connect's arguments: options, or a port and a host. */
  connectTarget: (what: string, args: unknown[]) => void;
  /** http.request's arguments: a URL, options, or both. */
  requestTarget: (what: string, args: unknown[], secure: boolean) => void;
}

function createNetRules(options: GuardOptions, refuse: Refuse): NetRules {
  const hostAllowed = function (host: string): boolean {
    const name = host.toLowerCase().replace(/^\[|\]$/g, "");
    return (
      contains(LOCAL_HOSTS, name) || contains(options.hosts, "*") || contains(options.hosts, name)
    );
  };
  const checkHost = function (what: string, host: unknown): void {
    const name = typeof host === "string" && host !== "" ? host : "localhost";
    if (!hostAllowed(name)) refuse(what + " to " + name);
  };
  const checkPort = function (what: string, port: unknown, fallback: number): void {
    const number = port === undefined || port === null || port === "" ? fallback : Number(port);
    if (contains(FORBIDDEN_PORTS.map(String), String(number)))
      refuse(what + " to port " + String(number));
  };
  // A connection with its own socket maker or name lookup could end anywhere.
  const checkConnectionOptions = function (what: string, given: Record<string, unknown>): void {
    ["lookup", "createConnection", "socketPath", "path", "agent", "fd", "handle"].forEach(
      function (key) {
        if (given[key] !== undefined && !(key === "agent" && given[key] === false))
          refuse(what + " with option " + key);
      }
    );
  };
  const connectTarget = function (what: string, args: unknown[]): void {
    const first = args[0];
    if (typeof first === "object" && first !== null) {
      const given = first as Record<string, unknown>;
      checkConnectionOptions(what, given);
      checkHost(what, given.host ?? given.hostname);
      checkPort(what, given.port, 0);
      return;
    }
    if (typeof first === "string" && !/^[0-9]+$/.test(first))
      return void refuse("a socket on a path");
    checkHost(what, args[1]);
    checkPort(what, first, 0);
  };
  const urlTarget = function (what: string, text: string): void {
    const match = /^(https?):\/\/(?:[^/@?#]*@)?(\[[^\]]+\]|[^/:?#]+)(?::([0-9]*))?/i.exec(text);
    if (!match) return void refuse("a request to an address that is not http or https");
    checkHost(what, match[2]);
    checkPort(what, match[3], match[1].toLowerCase() === "https" ? 443 : 80);
  };
  const requestTarget = function (what: string, args: unknown[], secure: boolean): void {
    args.forEach(function (arg) {
      if (typeof arg === "string") urlTarget(what, arg);
      else if (typeof arg === "object" && arg !== null) {
        const given = arg as Record<string, unknown>;
        checkConnectionOptions(what, given);
        if (given.hostname !== undefined) checkHost(what, given.hostname);
        if (given.host !== undefined) checkHost(what, given.host);
        checkPort(what, given.port, secure ? 443 : 80);
      }
    });
  };
  return { connectTarget: connectTarget, requestTarget: requestTarget };
}

function guardNet(rules: NetRules, track: Track): Record<string, unknown> {
  const guarded = copyOf(net);
  const connect = function (...args: unknown[]): unknown {
    rules.connectTarget("net.connect", args);
    return track((net.connect as AnyFunction).apply(net, args));
  };
  guarded.connect = connect;
  guarded.createConnection = connect;
  guarded.createServer = function (...args: unknown[]): unknown {
    return track((net.createServer as AnyFunction).apply(net, args));
  };
  // A Socket whose connect is checked; instanceof net.Socket still holds.
  const GuardedSocket = function (this: unknown, ...args: unknown[]): unknown {
    const socket = new (net.Socket as unknown as new (...a: unknown[]) => net.Socket)(...args);
    const original = (socket as unknown as Record<string, AnyFunction>).connect;
    (socket as unknown as Record<string, unknown>).connect = function (
      ...connectArgs: unknown[]
    ): unknown {
      rules.connectTarget("net.Socket.connect", connectArgs);
      return original.apply(socket, connectArgs);
    };
    return track(socket);
  };
  GuardedSocket.prototype = net.Socket.prototype;
  guarded.Socket = GuardedSocket;
  return guarded;
}

function guardHttp(
  module: typeof http | typeof https,
  secure: boolean,
  rules: NetRules,
  track: Track
): object {
  const label = secure ? "https" : "http";
  const guarded = copyOf(module);
  const request = function (original: AnyFunction, name: string): AnyFunction {
    return function (...args: unknown[]): unknown {
      rules.requestTarget(label + "." + name, args, secure);
      return original.apply(module, args);
    };
  };
  guarded.request = request(module.request as unknown as AnyFunction, "request");
  guarded.get = request(module.get as unknown as AnyFunction, "get");
  // The agents hold the real socket maker, and a request class would skip the check above.
  guarded.ClientRequest = undefined;
  guarded.Agent = undefined;
  guarded.globalAgent = undefined;
  guarded.createServer = function (...args: unknown[]): unknown {
    return track(
      (module as unknown as Record<string, AnyFunction>).createServer.apply(module, args)
    );
  };
  return guarded;
}

// UDP (DIAL's discovery) is allowed; the sockets are tracked so stop() can close them.
function guardDgram(track: Track): Record<string, unknown> {
  const guarded = copyOf(dgram);
  guarded.createSocket = function (...args: unknown[]): unknown {
    return track((dgram.createSocket as unknown as AnyFunction).apply(dgram, args));
  };
  return guarded;
}

// Name resolution, but no way to change the resolver.
function guardDns(): Record<string, unknown> {
  const guarded: Record<string, unknown> = {};
  ["lookup", "resolve", "resolve4", "resolve6"].forEach(function (name) {
    const original = (dns as unknown as Record<string, AnyFunction | undefined>)[name];
    if (original) {
      guarded[name] = function (...args: unknown[]): unknown {
        return original.apply(dns, args);
      };
    }
  });
  return guarded;
}

export function createGuard(options: GuardOptions): (id: string) => unknown {
  const refuse: Refuse = function (what) {
    options.log("guard: " + what + " refused");
    throw guardError(what);
  };
  const track: Track = function (server) {
    if (options.onServer && server && typeof (server as { close?: unknown }).close === "function")
      options.onServer(server as { close(): void });
    return server;
  };
  const files: FileGuard = {
    rules: createPathRules(options, refuse),
    descriptors: createDescriptors(refuse),
    refuse: refuse
  };
  const netRules = createNetRules(options, refuse);

  const made: Record<string, object> = {};
  const makers: Record<string, () => object> = {
    fs: function () {
      return guardFs(files);
    },
    net: function () {
      return guardNet(netRules, track);
    },
    http: function () {
      return guardHttp(http, false, netRules, track);
    },
    https: function () {
      return guardHttp(https, true, netRules, track);
    },
    dgram: function () {
      return guardDgram(track);
    },
    dns: guardDns,
    // Only the question whether a descriptor is a terminal; never a terminal stream.
    tty: function () {
      return {
        isatty: function () {
          return false;
        }
      };
    }
  };

  return function guardedRequire(id: string): unknown {
    const name = id.replace(/^node:/, "");
    if (Object.prototype.hasOwnProperty.call(makers, name)) {
      if (!Object.prototype.hasOwnProperty.call(made, name)) made[name] = makers[name]();
      return made[name];
    }
    if (contains(PLAIN_MODULES, name)) return options.realRequire(name);
    return refuse("require " + name);
  };
}
