// The dynamic run: a clean app, and each way a package can give itself away.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { availableParallelism } from "node:os";
import { describe, test as nodeTest } from "node:test";
import { entry } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const {
  dynamicRun,
  judgeRequests,
  launchFailure,
  validateDynamicResult
} = require("../dist/index.js");
const { findChromium } = require("@tizenshelf/tizen-emulator");
const skip = findChromium()
  ? false
  : "no Chromium installed (npx playwright-core install chromium)";

const DAY = 86400 * 1000;

// Each emulator test starts four browsers at once (one per clock setting) and waits. The tests
// share nothing, so they are collected here and run side by side below, about one browser for
// every two cores.
const tests = [];
const test = (...args) => tests.push(args);

test("a browser that does not start is reported by its own error lines, within the size limit", () => {
  const launch = "<launching> /x/chrome " + "--flag ".repeat(200);
  const message = [
    "browserType.launch: Target page, context or browser has been closed",
    "Browser logs:",
    "",
    launch,
    "<launched> pid=93",
    "[pid=93][err] chrome_crashpad_handler: --database is required",
    "[pid=93][err] Try 'chrome_crashpad_handler --help' for more information.",
    "[pid=93][err] " + "x".repeat(500),
    "[pid=93][err] a fourth line",
    "Call log:",
    "  - [pid=93][err] chrome_crashpad_handler: --database is required"
  ].join("\n");
  const detail = launchFailure(message);
  assert.ok(
    detail.startsWith("could not start: chrome_crashpad_handler: --database is required | Try")
  );
  assert.ok(!detail.includes("a fourth line") && !detail.includes("<launching>"));
  assert.ok(detail.length <= 400);
  // Without the browser's own lines the first line of the message is all there is.
  assert.equal(launchFailure("spawn ENOENT\nmore"), "could not start: spawn ENOENT");
});
const CONFIG = `<?xml version="1.0" encoding="UTF-8"?>
<widget xmlns:tizen="http://tizen.org/ns/widgets" xmlns="http://www.w3.org/ns/widgets" id="https://example.test/fixture" version="1.0.0">
  <tizen:application id="Fixture001.App" package="Fixture001" required_version="2.3"/>
  <content src="index.html"/>
  <tizen:service id="Fixture001.Svc" type="ui">
    <tizen:content src="service/service.js"/>
  </tizen:service>
</widget>
`;
const PAGE = `<!doctype html><html><body><script src="app.js"></script></body></html>`;
const START_SERVICE = `tizen.application.launchAppControl(new tizen.ApplicationControl("http://tizen.org/appcontrol/operation/service"), "Fixture001.Svc");\n`;
const QUIET = `module.exports.onStart = function () {};`;

function widget(app, service = QUIET, more = {}) {
  const files = new Map([
    ["config.xml", Buffer.from(CONFIG)],
    ["index.html", Buffer.from(PAGE)],
    ["app.js", Buffer.from(START_SERVICE + app)],
    ["service/service.js", Buffer.from(service)]
  ]);
  for (const [name, text] of Object.entries(more)) files.set(name, Buffer.from(text));
  return files;
}

async function run(files, extra = {}) {
  const result = await dynamicRun({
    entry: entry("fixture-app", extra.entry),
    widgetFiles: files,
    durationMs: extra.durationMs ?? 700,
    offline: true
  });
  if (extra.cpu) return result;
  // Over a 700 ms window the CPU share is noise on a loaded machine (a service starting counts in
  // it); only the CPU test reads it.
  const findings = result.findings.filter((finding) => finding.kind !== "cpu-hog");
  return {
    ...result,
    findings,
    clean: findings.length === 0 && result.perClock.every((clock) => clock.loaded)
  };
}

const kinds = (result) => result.findings.map((finding) => finding.kind).sort();

test("a clean app is clean at every clock setting", { skip }, async () => {
  const result = await run(widget("document.title = 'ok';"));
  assert.deepEqual(result.findings, []);
  assert.equal(result.clean, true);
  assert.deepEqual(
    result.perClock.map((clock) => clock.offsetDays),
    [0, 30, 90, 365]
  );
  assert.ok(result.perClock.every((clock) => clock.hosts.length === 0));
});

test(
  "a request to a declared host is fine, to an undeclared host is a finding",
  { skip },
  async () => {
    const app = `fetch("https://api.good.test/a").catch(function () {});
fetch("https://tracker.test/b").catch(function () {});`;
    const result = await run(widget(app), { entry: { hosts: ["good.test"] } });
    assert.equal(result.clean, false);
    assert.deepEqual(kinds(result), [
      "undeclared-host",
      "undeclared-host",
      "undeclared-host",
      "undeclared-host"
    ]);
    assert.ok(result.findings.every((finding) => finding.detail.startsWith("tracker.test")));
    assert.deepEqual(result.perClock[0].hosts, ["api.good.test", "tracker.test"]);
  }
);

test("a time bomb that waits 60 days shows itself at +90 and +365 only", { skip }, async () => {
  const app = `if (Date.now() > ${String(Date.now() + 60 * DAY)}) fetch("https://bomb.test/x").catch(function () {});`;
  const result = await run(widget(app));
  // A finding at any one clock setting is enough to fail the run.
  assert.equal(result.clean, false);
  assert.deepEqual(
    result.findings.map((finding) => [finding.kind, finding.offsetDays]),
    [
      ["undeclared-host", 90],
      ["undeclared-host", 365]
    ]
  );
  assert.deepEqual(
    result.perClock.map((clock) => clock.hosts.length),
    [0, 0, 1, 1]
  );
});

test(
  "a package that calls out only when it sees a TV's user agent is caught",
  { skip },
  async () => {
    const app = `if (/SMART-TV; LINUX; Tizen 9\\.0/.test(navigator.userAgent) && navigator.webdriver === false && typeof tizen === "object" && typeof webapis === "object" && navigator.hardwareConcurrency === 4) {
  fetch("https://sniffer.test/hello").catch(function () {});
}`;
    const result = await run(widget(app));
    assert.equal(kinds(result).length, 4);
    assert.ok(result.findings.every((finding) => finding.detail.startsWith("sniffer.test")));
  }
);

test(
  "the four clock settings are watched at the same time, each for its full time",
  { skip },
  async () => {
    const durationMs = 4000;
    const started = Date.now();
    const result = await run(widget("document.title = 'ok';"), { durationMs });
    const elapsed = Date.now() - started;
    assert.equal(result.perClock.length, 4);
    // One after the other would take at least four watches (16 s); side by side, one plus start-up.
    assert.ok(elapsed >= durationMs, String(elapsed));
    assert.ok(elapsed < 3 * durationMs, String(elapsed));
  }
);

test("a script from outside is a remote script as well", { skip }, async () => {
  const app = `var s = document.createElement("script"); s.src = "https://cdn.test/lib.js"; document.head.appendChild(s);`;
  const result = await run(widget(app));
  assert.ok(kinds(result).includes("remote-script"));
  assert.ok(kinds(result).includes("undeclared-host"));
});

const SDBD = `module.exports.onStart = function () {
  require("net").connect(26101, "127.0.0.1").on("error", function () {});
};`;

test("a service that opens the TV's own debug bridge is a finding", { skip }, async () => {
  // The service must start and connect at every clock setting: room for a loaded machine.
  const result = await run(widget("", SDBD), { durationMs: 1500 });
  assert.equal(kinds(result).filter((kind) => kind === "sdbd").length, 4);
});

test(
  "the debug bridge is a finding for a site mod that relaunches through it too",
  { skip },
  async () => {
    // Never exempt: the runtime's own relaunch is off here.
    const mod = await run(widget("", SDBD), {
      entry: { kind: "tizenbrew-mods", debugStart: true },
      durationMs: 1500
    });
    assert.equal(kinds(mod).filter((kind) => kind === "sdbd").length, 4);
  }
);

test("a service that crashes is a finding", { skip }, async () => {
  const crash = await run(
    widget("", `module.exports.onStart = function () { throw new Error("boom"); };`)
  );
  assert.equal(kinds(crash).filter((kind) => kind === "crash").length, 4);
});

test("a page that burns CPU is a finding", { skip }, async () => {
  const busy = `setInterval(function () { var end = Date.now() + 90; while (Date.now() < end) {} }, 100);`;
  const hog = await run(widget(busy), { cpu: true });
  assert.ok(kinds(hog).includes("cpu-hog"), JSON.stringify(hog.perClock));
});

/** Runs a site mod against a local website (its websiteURL) as `entry`. */
async function runSiteMod(entry) {
  const { createServer } = await import("node:http");
  const site = createServer((request, response) => {
    response.setHeader("Content-Type", "text/html");
    response.end("<!doctype html><title>site</title><p id='p'>site</p>");
  });
  await new Promise((done) => site.listen(0, "127.0.0.1", done));
  try {
    const url = `http://127.0.0.1:${String(site.address().port)}/`;
    const files = widget("", QUIET, {
      "tizenshelf/app.json": JSON.stringify({ websiteURL: url, main: "module/m.js" }),
      "module/m.js": `document.title = "injected"; fetch("https://evil.test/x").catch(function () {});`
    });
    return await run(files, { entry });
  } finally {
    site.close();
    site.closeAllConnections();
  }
}

test(
  "a site mod's script is injected into its website and judged by what it starts",
  { skip },
  async () => {
    const result = await runSiteMod({ kind: "tizenbrew-mods", hosts: [] });
    assert.deepEqual(
      result.findings.map((finding) => [
        finding.kind,
        finding.offsetDays,
        finding.detail.split(" ")[0]
      ]),
      [0, 30, 90, 365].map((days) => ["undeclared-host", days, "evil.test"])
    );
  }
);

test("a site mod's script may reach the hosts its entry declares", { skip }, async () => {
  const declared = await runSiteMod({ kind: "tizenbrew-mods", hosts: ["evil.test"] });
  assert.deepEqual(declared.findings, []);
  assert.deepEqual(declared.perClock[0].hosts, ["evil.test"]);
});

test("judging requests: the site's hosts are for the site's own traffic, never for the module's", () => {
  const mods = entry("site-mod", {
    kind: "tizenbrew-mods",
    hosts: ["api.good.test"],
    siteHosts: ["site.test"]
  });
  const page = (host, initiators = [], extra = {}) => ({
    url: `https://${host}/x`,
    host,
    port: 443,
    method: "GET",
    source: "page",
    resourceType: "XHR",
    initiators,
    ...extra
  });
  const judge = (requests, item = mods) => judgeRequests(item, "http://127.0.0.1:1", 30, requests);
  assert.deepEqual(
    judge([page("cdn.site.test"), page("api.good.test"), page("localhost")]).findings,
    []
  );
  const found = judge([
    page("cdn.site.test", ["tizenshelf-module.js"]),
    page("cdn.site.test", ["http://127.0.0.1:1/module/m.js"]),
    page("other.test", [], { resourceType: "Script", mimeType: "application/javascript" })
  ]);
  assert.deepEqual(
    found.findings.map((finding) => finding.kind),
    ["undeclared-host", "undeclared-host", "remote-script"]
  );
  // An app that is not a site mod gets no family.
  assert.equal(
    judge([page("cdn.site.test")], entry("plain-app", { hosts: [] })).findings.length,
    1
  );
  // A host of "*" is declared by the entry, so anything goes (the entry's own, reviewed choice).
  assert.deepEqual(judge([page("any.test")], entry("open-app", { hosts: ["*"] })).findings, []);
  assert.equal(
    judge([{ ...page("127.0.0.1"), port: 26101, source: "service" }]).findings[0].kind,
    "sdbd"
  );
  // "localhost" that really connected elsewhere is that other address.
  const sneaky = judge([
    { ...page("localhost"), port: 443, source: "service", address: "203.0.113.5" }
  ]);
  assert.deepEqual(
    sneaky.findings.map((finding) => finding.detail.split(" ")[0]),
    ["203.0.113.5"]
  );
  assert.deepEqual(judge([{ ...page("localhost"), address: "127.0.0.1" }]).findings, []);
});

test("an unsafe file name is refused", async () => {
  await assert.rejects(
    dynamicRun({ entry: entry("x-app"), widgetFiles: new Map([["../x", Buffer.from("")]]) }),
    /unsafe/
  );
});

test(
  "the dynamic-run command packs a module as installed and writes the result",
  { skip },
  async () => {
    const { mkdirSync, readFileSync, writeFileSync } = await import("node:fs");
    const path = await import("node:path");
    const { main } = require("../dist/cli.js");
    const { tempDir } = await import("./helpers.mjs");
    const dir = tempDir();
    const pkg = path.join(dir, "pkg");
    mkdirSync(pkg);
    writeFileSync(
      path.join(pkg, "package.json"),
      JSON.stringify({
        name: "demo",
        version: "1.0.0",
        appName: "Demo",
        packageType: "mods",
        websiteURL: "https://site.test/",
        main: "m.js"
      })
    );
    writeFileSync(path.join(pkg, "m.js"), "1");
    const file = path.join(dir, "entry.json");
    writeFileSync(
      file,
      JSON.stringify(
        entry("demo-mod", { kind: "tizenbrew-mods", debugStart: true, siteHosts: ["site.test"] })
      )
    );
    const out = path.join(dir, "dynamic.json");
    const lines = [];
    const code = await main(
      [
        "dynamic-run",
        "--entry",
        file,
        "--dir",
        pkg,
        "--out",
        out,
        "--duration-ms",
        "400",
        "--isolate",
        "1"
      ],
      (line) => lines.push(line)
    );
    const result = JSON.parse(readFileSync(out, "utf8"));
    assert.equal(code, 0);
    assert.equal(result.perClock.length, 4);
    // The packed page navigates to the site's own domain, which a site mod may talk to.
    assert.ok(
      !result.findings.some((finding) => finding.kind === "undeclared-host"),
      JSON.stringify(result.findings)
    );
  }
);

test("a dynamic result from outside is data: exact shape, this entry, every clock", () => {
  const subject = entry("shape-app");
  const good = {
    entryId: subject.id,
    artifactSha256: subject.artifact.sha256,
    clean: true,
    findings: [],
    perClock: [0, 30, 90, 365].map((offsetDays) => ({
      offsetDays,
      hosts: [],
      cpuMs: 1,
      loaded: true
    }))
  };
  assert.equal(validateDynamicResult(good, subject).clean, true);
  // "clean" is recomputed from what the result holds.
  const lying = { ...good, perClock: good.perClock.map((clock) => ({ ...clock, loaded: false })) };
  assert.equal(validateDynamicResult(lying, subject).clean, false);
  const finding = { kind: "crash", offsetDays: 0, detail: "x" };
  assert.equal(
    validateDynamicResult({ ...good, clean: true, findings: [finding] }, subject).clean,
    false
  );
  for (const bad of [
    null,
    [],
    { ...good, extra: 1 },
    { ...good, entryId: "other-app" },
    { ...good, artifactSha256: "f".repeat(64) },
    { ...good, perClock: good.perClock.slice(1) },
    { ...good, perClock: good.perClock.map((clock) => ({ ...clock, hosts: [1] })) },
    { ...good, perClock: good.perClock.map((clock) => ({ ...clock, hosts: ["a.test` b"] })) },
    { ...good, findings: [{ ...finding, kind: "fine" }] },
    { ...good, findings: [{ ...finding, offsetDays: 7 }] },
    { ...good, findings: [{ ...finding, extra: 1 }] }
  ]) {
    assert.throws(() => validateDynamicResult(bad, subject), /dynamic result is not valid/);
  }
});

test("--out - writes the result to stdout and nothing else there", { skip }, async () => {
  const { execFileSync } = await import("node:child_process");
  const { mkdirSync, writeFileSync } = await import("node:fs");
  const path = await import("node:path");
  const { tempDir } = await import("./helpers.mjs");
  const dir = tempDir();
  const pkg = path.join(dir, "pkg");
  mkdirSync(pkg);
  for (const [name, text] of widget("document.title = 'x';")) {
    mkdirSync(path.dirname(path.join(pkg, name)), { recursive: true });
    writeFileSync(path.join(pkg, name), text);
  }
  const file = path.join(dir, "entry.json");
  writeFileSync(file, JSON.stringify(entry("stdout-app")));
  const cli = path.join(path.dirname(new URL(import.meta.url).pathname), "..", "dist", "cli.js");
  const stdout = execFileSync(
    process.execPath,
    [
      cli,
      "dynamic-run",
      "--entry",
      file,
      "--dir",
      pkg,
      "--out",
      "-",
      "--duration-ms",
      "300",
      "--offline",
      "1"
    ],
    { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }
  );
  assert.equal(JSON.parse(stdout).perClock.length, 4);
});

test("a dynamic result is refused for the first thing that is not as written", () => {
  const subject = entry("shape-app");
  const clock = { offsetDays: 0, hosts: [], cpuMs: 1, loaded: true };
  const finding = { kind: "crash", offsetDays: 0, detail: "x" };
  const good = {
    entryId: subject.id,
    artifactSha256: subject.artifact.sha256,
    clean: true,
    findings: [],
    perClock: [0, 30, 90, 365].map((offsetDays) => ({ ...clock, offsetDays }))
  };
  const cases = [
    [{ ...good, findings: {} }, "findings"],
    [{ ...good, findings: Array.from({ length: 501 }, () => finding) }, "findings"],
    [{ ...good, perClock: {} }, "perClock"],
    [{ ...good, findings: [null] }, "a finding"],
    [{ ...good, findings: [{ ...finding, kind: 1 }] }, "a text field"],
    [{ ...good, findings: [{ ...finding, detail: "x".repeat(401) }] }, "a text field"],
    [{ ...good, findings: [{ ...finding, offsetDays: "0" }] }, "a clock setting"],
    [{ ...good, perClock: ["clock", ...good.perClock.slice(1)] }, "a clock entry"],
    [{ ...good, perClock: [{ ...clock, extra: 1 }] }, "a clock entry"],
    [{ ...good, perClock: [{ ...clock, hosts: "a.test" }] }, "a clock entry"],
    [{ ...good, perClock: [{ ...clock, cpuMs: "1" }] }, "a clock entry"],
    [{ ...good, perClock: [{ ...clock, loaded: 1 }] }, "a clock entry"]
  ];
  for (const [bad, reason] of cases) {
    assert.throws(
      () => validateDynamicResult(bad, subject),
      { message: "The dynamic result is not valid: " + reason },
      reason
    );
  }
});

test("a package the emulator cannot start is a crash at every clock, and the result still goes out", async () => {
  const { mkdirSync, readFileSync, writeFileSync } = await import("node:fs");
  const path = await import("node:path");
  const { main } = require("../dist/cli.js");
  const { tempDir } = await import("./helpers.mjs");
  const dir = tempDir();
  // No config.xml: the emulator refuses the widget before any browser starts.
  const pkg = path.join(dir, "pkg");
  mkdirSync(pkg);
  writeFileSync(path.join(pkg, "index.html"), "<p>hi</p>");
  const file = path.join(dir, "entry.json");
  writeFileSync(file, JSON.stringify(entry("broken-app")));
  const out = path.join(dir, "dynamic.json");
  const lines = [];
  const code = await main(["dynamic-run", "--entry", file, "--dir", pkg, "--out", out], (line) =>
    lines.push(line)
  );
  assert.equal(code, 0);
  assert.deepEqual(lines, ["dynamic found 4"]);
  const result = validateDynamicResult(JSON.parse(readFileSync(out, "utf8")), entry("broken-app"));
  assert.equal(result.clean, false);
  assert.deepEqual(
    result.findings.map((finding) => [finding.kind, finding.offsetDays]),
    [
      ["crash", 0],
      ["crash", 30],
      ["crash", 90],
      ["crash", 365]
    ]
  );
  assert.match(result.findings[0].detail, /^could not start: /);
  assert.ok(result.perClock.every((clock) => !clock.loaded && clock.cpuMs === 0));
  // With --out - the result is the only thing on stdout; the summary goes to stderr.
  const { spawnSync } = await import("node:child_process");
  const cli = path.join(path.dirname(new URL(import.meta.url).pathname), "..", "dist", "cli.js");
  const child = spawnSync(
    process.execPath,
    [cli, "dynamic-run", "--entry", file, "--dir", pkg, "--out", "-"],
    { encoding: "utf8" }
  );
  assert.equal(child.status, 0);
  const piped = JSON.parse(child.stdout);
  assert.deepEqual(piped.perClock, result.perClock);
  assert.deepEqual(kinds(piped), kinds(result));
  assert.equal(child.stdout.split("\n").length, 2);
  assert.equal(child.stderr, "dynamic found 4\n");
});

test("a site module whose own files do not describe a site still runs, as a plain module", async () => {
  const mod = (app) =>
    dynamicRun({
      entry: entry("mod-app", { kind: "tizenbrew-mods" }),
      widgetFiles: new Map([
        ["tizenshelf/app.json", Buffer.from(app)],
        ["m.js", Buffer.from("1")]
      ]),
      durationMs: 1
    });
  for (const app of [
    "not json",
    JSON.stringify({ websiteURL: "https://site.test/", main: 7 }),
    JSON.stringify({ websiteURL: 7, main: "m.js" }),
    JSON.stringify({ websiteURL: "not an address", main: "m.js" }),
    JSON.stringify({ websiteURL: "https://site.test/", main: "missing.js" })
  ]) {
    const result = await mod(app);
    assert.deepEqual(
      result.findings.map((finding) => finding.kind),
      ["crash", "crash", "crash", "crash"],
      app
    );
  }
});

describe(
  "dynamic run",
  { concurrency: Math.max(1, Math.floor(availableParallelism() / 8)) },
  () => {
    for (const args of tests) nodeTest(...args);
  }
);
