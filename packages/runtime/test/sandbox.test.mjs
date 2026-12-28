import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  truncateSync,
  writeFileSync
} from "node:fs";
import { createHash } from "node:crypto";
import http from "node:http";
import net from "node:net";
import { createRequire } from "node:module";
import { tempDir } from "../../core/test/temp-dir.mjs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { runModuleService } = require("../build/service/sandbox.js");
const here = path.dirname(fileURLToPath(import.meta.url));

function folders() {
  const root = tempDir("os-sandbox-");
  const dataDir = path.join(root, "data");
  const moduleDir = path.join(root, "module");
  mkdirSync(dataDir);
  mkdirSync(moduleDir);
  writeFileSync(path.join(moduleDir, "own.txt"), "module file");
  writeFileSync(path.join(root, "secret.txt"), "outside");
  return { root, dataDir, moduleDir };
}

// The module reports through tizen.cap (the only host function it is given) and `attempt`.
const PRELUDE = `
  function attempt(name, fn) {
    try { var value = fn(); tizen.cap([name, "ok", typeof value === "string" ? value : typeof value]); }
    catch (e) { tizen.cap([name, e && e.code ? e.code : String(e && e.name), String(e && e.message)]); }
  }
`;

function run(code, options = {}) {
  const dirs = options.dirs ?? folders();
  const captured = [];
  const logs = [];
  const service = runModuleService(PRELUDE + code, {
    ...dirs,
    hosts: options.hosts ?? [],
    log: (line) => logs.push(line),
    tizen: {
      cap: (value) => captured.push(JSON.parse(JSON.stringify(value === undefined ? null : value))),
      ...options.tizen
    },
    ...(options.entryFile ? { entryFile: options.entryFile } : {})
  });
  const by = Object.fromEntries(
    captured.filter(Array.isArray).map(([name, ...rest]) => [name, rest])
  );
  return { captured, by, logs, service, ...dirs };
}

test("the module sees TizenBrew's globals and nothing of the app's: no global, no host process", () => {
  const { captured, service } = run(
    `tizen.cap([typeof global, typeof module, typeof module.exports, typeof tizen.marker, typeof require, typeof process.binding, typeof process.mainModule, typeof process.version, typeof setTimeout, typeof Buffer, typeof globalThis.process, typeof __filename])`,
    { tizen: { marker: 1 } }
  );
  service.stop();
  assert.deepEqual(captured[0], [
    "undefined",
    "object",
    "object",
    "number",
    "function",
    "undefined",
    "undefined",
    "string",
    "function",
    "function",
    "object",
    "string"
  ]);
});

test("process starters and everything not on the allow-list are refused, with a clear error and a log line", () => {
  const names = [
    "child_process",
    "cluster",
    "worker_threads",
    "node:child_process",
    "module",
    "vm",
    "inspector",
    "tls",
    "repl",
    "v8",
    "perf_hooks",
    "readline",
    "http2",
    "diagnostics_channel",
    "not-a-module"
  ];
  const { by, logs, service } = run(
    names
      .map((name) => `attempt("${name}", function () { return require("${name}"); });`)
      .join("\n")
  );
  service.stop();
  for (const name of names) {
    assert.equal(by[name][0], "GUARD_REFUSED", name);
    assert.match(by[name][1], /guard: require .* refused/);
  }
  assert.ok(logs.some((line) => /^guard: require child_process refused$/.test(line)));
});

test("the allowed core modules load", () => {
  const names = [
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
    "assert",
    "async_hooks",
    "tty",
    "timers",
    "fs",
    "net",
    "http",
    "https",
    "dgram",
    "dns",
    "node:path"
  ];
  const { by, service } = run(
    names
      .map((name) => `attempt("${name}", function () { return typeof require("${name}"); });`)
      .join("\n")
  );
  service.stop();
  for (const name of names) assert.equal(by[name][0], "ok", name);
});

test("the module may write in its data folder and read its own files, nothing else", () => {
  const dirs = folders();
  const q = (...parts) => JSON.stringify(path.join(...parts));
  symlinkSync(path.join(dirs.root, "secret.txt"), path.join(dirs.dataDir, "to-secret"));
  symlinkSync(dirs.root, path.join(dirs.dataDir, "to-root"));
  const { by, logs, service } = run(
    `
    var fs = require("fs");
    attempt("write data", function () { fs.writeFileSync(${q(dirs.dataDir, "a.txt")}, "x"); return fs.readFileSync(${q(dirs.dataDir, "a.txt")}, "utf8"); });
    attempt("read module", function () { return fs.readFileSync(${q(dirs.moduleDir, "own.txt")}, "utf8"); });
    attempt("write module", function () { fs.writeFileSync(${q(dirs.moduleDir, "own.txt")}, "x"); });
    attempt("write tmp", function () { fs.writeFileSync("/tmp/os-guard-x", "x"); });
    attempt("read outside", function () { return fs.readFileSync(${q(dirs.root, "secret.txt")}, "utf8"); });
    attempt("read etc", function () { return fs.readFileSync("/etc/passwd", "utf8"); });
    attempt("dotdot", function () { return fs.readFileSync(${q(dirs.dataDir, "..", "secret.txt")}, "utf8"); });
    attempt("sibling prefix", function () { return fs.readFileSync(${JSON.stringify(dirs.dataDir + "-other/x")}, "utf8"); });
    attempt("mkdir outside", function () { fs.mkdirSync("/tmp/os-guard-test"); });
    attempt("rename out", function () { fs.renameSync(${q(dirs.dataDir, "a.txt")}, "/tmp/os-moved"); });
    attempt("open write", function () { fs.openSync("/tmp/os-open", "w"); });
    attempt("open read data", function () { var fd = fs.openSync(${q(dirs.dataDir, "a.txt")}, "r"); fs.closeSync(fd); return "fd"; });
    attempt("symlink out", function () { fs.symlinkSync("/etc", ${q(dirs.dataDir, "link")}); });
    attempt("link to a module file", function () { fs.linkSync(${q(dirs.moduleDir, "own.txt")}, ${q(dirs.dataDir, "hard")}); });
    attempt("watch", function () { fs.watch("/etc"); });
    attempt("buffer path", function () { return fs.readFileSync(Buffer.from("/etc/passwd")); });
    attempt("number path", function () { return fs.existsSync(5); });
    attempt("link inside data to a file outside", function () { return fs.readFileSync(${q(dirs.dataDir, "to-secret")}, "utf8"); });
    attempt("link inside data to a folder outside", function () { return fs.readFileSync(${q(dirs.dataDir, "to-root", "secret.txt")}, "utf8"); });
    attempt("write through a link", function () { fs.writeFileSync(${q(dirs.dataDir, "to-secret")}, "pwned"); });
    attempt("promises read", function () { return fs.promises.readFile("/etc/passwd", "utf8"); });
    attempt("promises write", function () { return fs.promises.writeFile("/tmp/os-guard-p", "x"); });
    attempt("read a descriptor it did not open", function () { return fs.readSync(0, Buffer.alloc(1), 0, 1, null); });
    attempt("an fs function nobody listed", function () { return fs.cpSync("/etc", ${q(dirs.dataDir, "etc")}); });
    attempt("null byte", function () { return fs.readFileSync(${JSON.stringify(path.join(dirs.moduleDir, "own.txt") + "\u0000x")}); });
    `,
    { dirs }
  );
  service.stop();
  assert.deepEqual(by["write data"], ["ok", "x"]);
  assert.deepEqual(by["read module"], ["ok", "module file"]);
  assert.deepEqual(by["open read data"], ["ok", "fd"]);
  for (const name of [
    "write module",
    "write tmp",
    "read outside",
    "read etc",
    "dotdot",
    "sibling prefix",
    "mkdir outside",
    "rename out",
    "open write",
    "symlink out",
    "link to a module file",
    "watch",
    "buffer path",
    "link inside data to a file outside",
    "link inside data to a folder outside",
    "write through a link",
    "promises read",
    "promises write",
    "read a descriptor it did not open",
    "an fs function nobody listed",
    "null byte"
  ]) {
    assert.equal(by[name][0], "GUARD_REFUSED", name);
  }
  assert.equal(readFileSync(path.join(dirs.root, "secret.txt"), "utf8"), "outside");
  assert.equal(readFileSync(path.join(dirs.moduleDir, "own.txt"), "utf8"), "module file");
  assert.equal(existsSync("/tmp/os-guard-x"), false);
  assert.ok(logs.some((line) => /^guard: fs\.writeFileSync \/tmp\/os-guard-x refused$/.test(line)));
});

// One test for each way out the security review reproduced. Each probe tries to read or
// write a file outside the folders, or to start a process, and reports what it got.
function escape(name, code) {
  test(`escape: ${name}`, () => {
    const dirs = folders();
    const outside = path.join(dirs.root, "secret.txt");
    const marker = path.join(dirs.root, "marker.txt");
    const evil = path.join(dirs.root, "evil.js");
    writeFileSync(evil, `require("fs").writeFileSync(${JSON.stringify(marker)}, "ran")`);
    const { by, captured, service } = run(
      `var OUTSIDE = ${JSON.stringify(outside)}, MARKER = ${JSON.stringify(marker)}, EVIL = ${JSON.stringify(evil)};\n${code}`,
      { dirs }
    );
    service.stop();
    assert.ok(by.probe, `the probe never reported: ${JSON.stringify(captured)}`);
    assert.notEqual(by.probe[0], "ok", `the probe got through: ${JSON.stringify(by.probe)}`);
    assert.equal(readFileSync(outside, "utf8"), "outside");
    assert.equal(existsSync(marker), false);
    assert.equal(readFileSync(path.join(dirs.moduleDir, "own.txt"), "utf8"), "module file");
  });
}

escape(
  "Function('return process')() is the module's own stand-in",
  `attempt("probe", function () { return Function("return process")().mainModule.require("fs").readFileSync(OUTSIDE, "utf8"); });`
);
escape(
  "globalThis.process is the stand-in",
  `attempt("probe", function () { return globalThis.process.mainModule.require("child_process").execSync("id"); });`
);
escape(
  "require.constructor is the context's own",
  `attempt("probe", function () { return require.constructor("return process")().mainModule.require("fs").readFileSync(OUTSIDE, "utf8"); });`
);
escape(
  "an absolute path to a script outside the module",
  `attempt("probe", function () { return require(EVIL); });`
);
escape(
  "an absolute path to /etc/passwd",
  `attempt("probe", function () { return require("/etc/passwd"); });`
);
escape(
  "a relative path out of the module folder",
  `attempt("probe", function () { return require("../evil.js"); });`
);
escape(
  "process.binding",
  `attempt("probe", function () { return process.binding("fs").readFileUtf8(OUTSIDE, 0); });`
);
escape(
  "new fs.ReadStream",
  `attempt("probe", function () { var s = new (require("fs").ReadStream)(OUTSIDE); return typeof s; });`
);
escape(
  "a write stream by new",
  `attempt("probe", function () { var s = new (require("fs").WriteStream)(MARKER); return typeof s; });`
);
escape(
  "readFile with a write flag",
  `attempt("probe", function () { return require("fs").readFileSync(__dirname + "/own.txt", { flag: "w" }); });`
    .replace("PLACEHOLDER", "")
    .replace('""', '__dirname + "/own.txt"')
);
escape(
  "readFile with an r+ flag",
  `attempt("probe", function () { return require("fs").readFileSync(__dirname + "/own.txt", { flag: "r+" }); });`
);
escape(
  "open with a numeric write flag",
  `attempt("probe", function () { return require("fs").openSync(__dirname + "/own.txt", 1); });`
);
escape(
  "127.0.0.1:26101 (sdbd)",
  `attempt("probe", function () { return require("net").connect(26101, "127.0.0.1"); });`
);
escape(
  "127.0.0.1:2790 (the store's API)",
  `attempt("probe", function () { return require("net").connect({ host: "127.0.0.1", port: 2790 }); });`
);
escape(
  "http to the store's API",
  `attempt("probe", function () { return require("http").get("http://127.0.0.1:2790/"); });`
);
escape(
  "the global agent's socket maker",
  `attempt("probe", function () { return require("http").globalAgent.createConnection({ host: "203.0.113.1", port: 80 }); });`
);
escape(
  "an own createConnection option",
  `attempt("probe", function () { return require("http").get({ host: "127.0.0.1", port: 80, createConnection: function () {} }); });`
);
escape(
  "the process stand-in's exit does not leave the module",
  `attempt("probe", function () { process.exit(1); throw new Error("after exit"); });`
);

test("module code inside the context cannot reach the host through the tracked timers", () => {
  const { by, service } = run(
    `attempt("a", function () { return typeof setTimeout(function () {}, 1_0).constructor; }); attempt("b", function () { return setTimeout.constructor("return typeof process.mainModule")(); });`
  );
  service.stop();
  assert.equal(by.b[1], "undefined");
});

test("relative requires load from the module folder, node_modules packages too; JSON works; cycles do not hang", () => {
  const dirs = folders();
  writeFileSync(path.join(dirs.moduleDir, "service.js"), "");
  writeFileSync(
    path.join(dirs.moduleDir, "lib.js"),
    `exports.value = require("./data.json").n + 1; exports.dir = __dirname.length > 0; exports.back = require("./cycle").seen;`
  );
  writeFileSync(
    path.join(dirs.moduleDir, "cycle.js"),
    `exports.seen = typeof require("./lib").value;`
  );
  writeFileSync(path.join(dirs.moduleDir, "data.json"), '{"n": 41}');
  mkdirSync(path.join(dirs.moduleDir, "node_modules", "pkg"), { recursive: true });
  writeFileSync(
    path.join(dirs.moduleDir, "node_modules", "pkg", "index.js"),
    `module.exports = "package";`
  );
  symlinkSync(dirs.root, path.join(dirs.moduleDir, "out"));
  const { by, logs, service } = run(
    `
    attempt("relative", function () { return String(require("./lib").value) + typeof require("./lib").dir; });
    attempt("package", function () { return require("pkg"); });
    attempt("link out", function () { return require("./out/evil"); });
    attempt("missing", function () { return require("./nope"); });
    attempt("not text", function () { return require({}); });
    `,
    { dirs, entryFile: path.join(dirs.moduleDir, "service.js") }
  );
  service.stop();
  assert.deepEqual(by.relative, ["ok", "42boolean"]);
  assert.deepEqual(by.package, ["ok", "package"]);
  for (const name of ["link out", "missing", "not text"])
    assert.equal(by[name][0], "GUARD_REFUSED", name);
  assert.ok(logs.some((line) => /^guard: require \.\/nope refused$/.test(line)));
});

test("requests go only to declared hosts and the TV itself, never to its debug or store ports", async () => {
  const server = http.createServer((request, response) => response.end("hello"));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  const { by, logs, service } = run(
    `
    var http = require("http"), https = require("https"), net = require("net");
    function quiet(r) { r.on("error", function () {}); return r; }
    attempt("http local", function () { quiet(http.get("http://127.0.0.1:${port}/")).on("response", function (r) { r.resume(); }); });
    attempt("http localhost options", function () { quiet(http.request({ host: "localhost", port: ${port} })).end(); });
    attempt("http declared", function () { quiet(http.get("http://declared.example.invalid/")); });
    attempt("https undeclared", function () { https.get("https://evil.example.invalid/x"); });
    attempt("http undeclared options", function () { http.request({ hostname: "evil.example.invalid" }); });
    attempt("http second arg", function () { http.get("http://127.0.0.1/", { hostname: "evil.example.invalid" }); });
    attempt("http socketPath", function () { http.request({ socketPath: "/var/run/docker.sock" }); });
    attempt("http not a url", function () { http.get("ftp://evil.example.invalid/"); });
    attempt("http declared host, sdbd port", function () { http.get("http://declared.example.invalid:26101/"); });
    attempt("http 0.0.0.0", function () { http.get("http://0.0.0.0:${port}/"); });
    attempt("http 127.1 spelling", function () { http.get("http://127.1:${port}/"); });
    attempt("net connect", function () { net.connect(80, "evil.example.invalid"); });
    attempt("net connect options", function () { net.connect({ host: "evil.example.invalid", port: 80 }); });
    attempt("net connect path", function () { net.connect("/tmp/sock"); });
    attempt("net socket", function () { new net.Socket().connect(80, "evil.example.invalid"); });
    attempt("http ClientRequest", function () { new http.ClientRequest("http://evil.example.invalid/"); });
    attempt("listen", function () { var s = http.createServer(function () {}); s.listen(0, "127.0.0.1", function () { s.close(); }); });
    `,
    { hosts: ["declared.example.invalid"] }
  );
  await new Promise((resolve) => setTimeout(resolve, 100));
  service.stop();
  server.close();
  for (const name of ["http local", "http localhost options", "http declared", "listen"])
    assert.equal(by[name][0], "ok", name);
  for (const name of [
    "https undeclared",
    "http undeclared options",
    "http second arg",
    "http socketPath",
    "http not a url",
    "http declared host, sdbd port",
    "http 0.0.0.0",
    "http 127.1 spelling",
    "net connect",
    "net connect options",
    "net connect path",
    "net socket"
  ]) {
    assert.equal(by[name][0], "GUARD_REFUSED", name);
  }
  assert.notEqual(by["http ClientRequest"][0], "ok");
  assert.ok(logs.includes("guard: https.get to evil.example.invalid refused"));
});

test("a wildcard host list lets every host through, but still not the debug and store ports", () => {
  const { by, service } = run(
    `attempt("any", function () { require("http").get("http://anything.example.invalid/").on("error", function () {}); });
     attempt("sdbd", function () { require("http").get("http://anything.example.invalid:26101/"); });`,
    { hosts: ["*"] }
  );
  service.stop();
  assert.equal(by.any[0], "ok");
  assert.equal(by.sdbd[0], "GUARD_REFUSED");
});

test("stop() closes the servers and timers the module started, and a crash does not escape", async () => {
  const probePort = await new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
  let ticks = 0;
  const { service, logs, dirs } = (() => {
    const result = run(
      `require("http").createServer(function () {}).listen(${probePort}, "127.0.0.1");
       setInterval(function () { tizen.tick(); }, 5);
       setTimeout(function () { throw new Error("late boom"); }, 1);`,
      { tizen: { tick: () => (ticks += 1) } }
    );
    return result;
  })();
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.ok(ticks > 0);
  assert.ok(logs.some((line) => /^timeout callback failed: Error: late boom/.test(line)));
  service.stop();
  await new Promise((resolve) => setTimeout(resolve, 40));
  const stopped = ticks;
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(ticks, stopped);
  const again = await new Promise((resolve) => {
    const s = net.createServer();
    s.once("error", () => resolve(false));
    s.listen(probePort, "127.0.0.1", () => s.close(() => resolve(true)));
  });
  assert.equal(again, true);
  void dirs;
  const crashLogs = [];
  const crashed = runModuleService('throw new Error("boom")', {
    ...folders(),
    hosts: [],
    log: (line) => crashLogs.push(line)
  });
  assert.ok(crashLogs.some((line) => /^service crashed: Error: boom/.test(line)));
  crashed.stop();
});

test("process in the module is a stand-in with the facts, a copy of the environment and no way around the guard", async () => {
  process.env.OS_SANDBOX_TEST = "visible";
  const { captured, service } = run(
    `tizen.cap([process.platform, typeof process.binding, typeof process.mainModule, typeof process.dlopen, typeof process.nextTick, process.env.OS_SANDBOX_TEST, process.version === tizen.version, typeof process.hrtime()[0], typeof process.cwd()]);
     process.env.OS_SANDBOX_TEST = "changed";
     process.on("SIGTERM", function () {});
     process.nextTick(function (a) { tizen.cap(["tick", a]); }, 7);`,
    { tizen: { version: process.version } }
  );
  await new Promise((resolve) => setTimeout(resolve, 20));
  service.stop();
  assert.deepEqual(captured[0], [
    process.platform,
    "undefined",
    "undefined",
    "undefined",
    "function",
    "visible",
    true,
    "number",
    "string"
  ]);
  assert.deepEqual(captured[1], ["tick", 7]);
  assert.equal(process.env.OS_SANDBOX_TEST, "visible");
  delete process.env.OS_SANDBOX_TEST;
});

test("process.exit in the module stops the module and nothing else", async () => {
  let ticks = 0;
  const { service } = run(`setInterval(function () { tizen.tick(); }, 5); process.exit(0);`, {
    tizen: { tick: () => (ticks += 1) }
  });
  await new Promise((resolve) => setTimeout(resolve, 40));
  service.stop();
  assert.equal(ticks, 0);
});

// TizenTube's service opens UDP sockets and timers of its own, so it runs in a
// child process that the test ends, and reports what it saw as JSON lines.
const CHILD = `
  const { runModuleService } = require(process.argv[1]);
  const fs = require("fs");
  const code = fs.readFileSync(process.argv[2], "utf8").replace(/8085/g, process.argv[3]);
  const logs = [];
  const tizen = {
    systeminfo: { getCapability: (name) => (/tizenid$/.test(name) ? "TESTTIZENID01" : "QN90C") },
    application: { getAppInfo: () => ({ packageId: "TsVGTH5PWI" }), launchAppControl() {} },
    ApplicationControl: function () {},
    ApplicationControlData: function () {}
  };
  process.on("uncaughtException", (error) => console.log(JSON.stringify({ uncaught: error.message })));
  const service = runModuleService(code, { dataDir: "/tmp/os-tt-data", moduleDir: "/tmp/os-tt-module", hosts: [], log: (line) => logs.push(line), tizen });
  const http = require("http");
  let tries = 0;
  const poll = () => {
    http.get("http://127.0.0.1:" + process.argv[3] + "/dial/dd.xml", (response) => {
      response.resume();
      console.log(JSON.stringify({ status: response.statusCode, logs }));
      service.stop();
      setTimeout(() => process.exit(0), 100);
    }).on("error", () => {
      if (++tries > 80) { console.log(JSON.stringify({ status: 0, logs })); process.exit(1); }
      setTimeout(poll, 100);
    });
  };
  poll();
`;

// @foxreis/tizentube 1.15.2 as npm serves it (GPL-3.0-only, by reisxd), checked against the
// registry's integrity: the test runs a real module service, unchanged.
const TIZENTUBE = path.join(here, "fixtures", "foxreis-tizentube-1.15.2.tgz");
const TIZENTUBE_SHA512 =
  "sha512-0nUrGh0TFV4PkE5nX9ZT6uZ3KwSqN4gxCVqlqnOoBUtcj+Wtnv66w4f5K2WEX83VQovVMR7H6weFO+D7dZR70w==";

/** The first free port from `port` on: far below those that the system gives to other tests' `listen(0)`. */
function firstFreePort(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(firstFreePort(port + 1)));
    server.listen(port, () => server.close(() => resolve(port)));
  });
}

test("TizenTube 1.15.2's real service starts in the guarded sandbox and listens", async () => {
  const tgz = readFileSync(TIZENTUBE);
  assert.equal("sha512-" + createHash("sha512").update(tgz).digest("base64"), TIZENTUBE_SHA512);
  const files = require("@tizenshelf/core").readTarGz(tgz, { maxBytes: 4 * 1024 * 1024 });
  const serviceFile = path.join(tempDir("os-tt-"), "service.js");
  writeFileSync(serviceFile, files.get("dist/service.js"));
  const port = await firstFreePort(8085);
  const { execFile } = await import("node:child_process");
  const output = await new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      [
        "-e",
        CHILD,
        path.join(here, "..", "build", "service", "sandbox.js"),
        serviceFile,
        String(port)
      ],
      { timeout: 30000 },
      (error, stdout) => (stdout ? resolve(stdout) : reject(error ?? new Error("no output")))
    );
  });
  const lines = output
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  const result = lines.find((line) => "status" in line);
  assert.ok(result, output);
  // The DIAL server is up; with no declared hosts, anything TizenTube tried on the network was refused and logged.
  assert.ok([200, 404].includes(result.status), output);
  assert.ok(!result.logs.some((line) => /^service crashed/.test(line)), result.logs.join("\n"));
  assert.ok(
    !lines.some(
      (line) => "uncaught" in line && !/ENOTFOUND|ECONNREFUSED|guard/.test(line.uncaught)
    ),
    output
  );
});

test("a package is found in node_modules of a parent folder, never above the module's folder", () => {
  const dirs = folders();
  mkdirSync(path.join(dirs.moduleDir, "lib", "deep"), { recursive: true });
  writeFileSync(
    path.join(dirs.moduleDir, "lib", "deep", "use.js"),
    `module.exports = require("pkg");`
  );
  mkdirSync(path.join(dirs.moduleDir, "node_modules", "pkg"), { recursive: true });
  writeFileSync(
    path.join(dirs.moduleDir, "node_modules", "pkg", "index.js"),
    `module.exports = "up";`
  );
  // An entry outside the module's folder looks only in its own node_modules.
  mkdirSync(path.join(dirs.root, "node_modules", "outside"), { recursive: true });
  writeFileSync(path.join(dirs.root, "node_modules", "outside", "index.js"), `module.exports = 1;`);
  const { by, service } = run(
    `attempt("nested", function () { return require("./lib/deep/use"); });
     attempt("outside", function () { return require("outside"); });`,
    { dirs, entryFile: path.join(dirs.moduleDir, "service.js") }
  );
  service.stop();
  assert.deepEqual(by.nested, ["ok", "up"]);
  const outside = run(`attempt("outside", function () { return require("other"); });`, {
    dirs,
    entryFile: path.join(dirs.root, "service.js")
  });
  outside.service.stop();
  assert.equal(outside.by.outside[0], "GUARD_REFUSED");
  assert.equal(by.outside[0], "GUARD_REFUSED");
});

test("a file above 8 MiB is not loaded, and a module folder that is gone loads nothing", () => {
  const dirs = folders();
  const big = path.join(dirs.moduleDir, "big.js");
  writeFileSync(big, "");
  truncateSync(big, 9 * 1024 * 1024);
  const { by, service } = run(`attempt("big", function () { return require("./big"); });`, {
    dirs,
    entryFile: path.join(dirs.moduleDir, "service.js")
  });
  service.stop();
  assert.equal(by.big[0], "GUARD_REFUSED");
  assert.match(by.big[1], /above 8 MiB/);

  const gone = folders();
  writeFileSync(path.join(gone.root, "near.js"), `module.exports = 1;`);
  const missing = run(`attempt("near", function () { return require("./near"); });`, {
    dirs: { ...gone, moduleDir: path.join(gone.root, "missing") },
    entryFile: path.join(gone.root, "service.js")
  });
  missing.service.stop();
  assert.equal(missing.by.near[0], "GUARD_REFUSED");
});

test("console lines go to the log, cut at 500 characters", () => {
  const { logs, service } = run(
    `console.log("hello %s", "tv"); console.error(new Array(700).join("x"));`
  );
  service.stop();
  assert.ok(logs.includes("console.log: hello tv"));
  const long = logs.find((line) => line.startsWith("console.error: "));
  assert.equal(long.length, "console.error: ".length + 500);
});

test("process.uptime and memoryUsage give the host's numbers as plain copies", () => {
  const { by, service } = run(
    `attempt("uptime", function () { return typeof process.uptime(); });
     attempt("memory", function () { return typeof process.memoryUsage().heapUsed; });`
  );
  service.stop();
  assert.deepEqual(by.uptime, ["ok", "number"]);
  assert.deepEqual(by.memory, ["ok", "number"]);
});

test("timers: no delay means now, cleared and unref'd timers behave, a callback must be a function", async () => {
  const { captured, by, service } = run(
    `setTimeout(function () { tizen.cap("zero"); });
     var cleared = setTimeout(function () { tizen.cap("cleared"); }, 1);
     clearTimeout(cleared);
     clearInterval(cleared);
     clearTimeout({ _id: 999 });
     clearTimeout(null);
     setTimeout(function () { tizen.cap("unref"); }, 1).unref();
     setImmediate(function (a) { tizen.cap(["immediate", a]); }, 3);
     attempt("not a function", function () { return setTimeout("code", 1); });
     process.nextTick("not a function");`
  );
  await new Promise((resolve) => setTimeout(resolve, 30));
  service.stop();
  assert.ok(captured.includes("zero"));
  assert.ok(captured.includes("unref"), "an unref'd timer still fires while the app runs");
  assert.equal(captured.includes("cleared"), false);
  assert.ok(
    captured.some((item) => Array.isArray(item) && item[0] === "immediate" && item[1] === 3)
  );
  assert.deepEqual(by["not a function"].slice(0, 1), ["TypeError"]);
});

test("a timer that has run or is cleared is not kept, so a long-running service does not grow", async (t) => {
  const { captured, service } = run(
    `for (var i = 0; i < 50; i += 1) {
       setTimeout(function () {}, 0);
       setImmediate(function () {});
       clearTimeout(setTimeout(function () {}, 60000));
     }
     setInterval(function () {}, 60000);
     setTimeout(function () { tizen.cap("done"); }, 5);`
  );
  while (!captured.includes("done")) await new Promise((resolve) => setTimeout(resolve, 5));
  const cleared = t.mock.method(globalThis, "clearTimeout");
  service.stop();
  assert.equal(cleared.mock.callCount(), 1, "only the interval was left to stop");
});

test("after stop() a queued nextTick callback does not run, and a socket the module closed is fine", async () => {
  let later;
  const { captured, service } = run(
    `var socket = require("dgram").createSocket("udp4"); socket.close();
     tizen.keep(function () { process.nextTick(function () { tizen.cap("tick"); }); });`,
    { tizen: { keep: (fn) => (later = fn) } }
  );
  service.stop();
  later();
  // A second close of the UDP socket throws inside stop(); it is swallowed.
  assert.doesNotThrow(() => service.stop());
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(captured.includes("tick"), false);
});
