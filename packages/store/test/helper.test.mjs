import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

const here = path.dirname(fileURLToPath(import.meta.url));

const require = createRequire(import.meta.url);
const { createUpdater, start, onStop } = require("../build/helper/service.js");

const STAGED = Buffer.from("SIGNED TIZENSHELF 1.2.3");
const TOKEN = "0123456789abcdef0123456789abcdef";

const basePlan = {
  planId: "1-ab12cd34",
  packageId: "TizenShelf",
  appId: "TizenShelf.App",
  stagedSha256: crypto.createHash("sha256").update(STAGED).digest("hex"),
  token: TOKEN,
  version: "1.2.3"
};

function fakeSdb(results = {}) {
  const commands = [];
  return {
    commands,
    packageCommand: async (command) => {
      commands.push(command);
      return results[command.split(" ")[1]] ?? { ok: true, code: null };
    }
  };
}

// The helper's folders in a temp dir; the plan is built into the package (paths.plan).
async function withPlan(plan, run) {
  const root = mkdtempSync(path.join(tmpdir(), "os-helper-"));
  const paths = {
    plan: path.join(root, "package", "plan.json"),
    dir: path.join(root, "updater"),
    result: path.join(root, "updater", "result.json"),
    staging: path.join(root, "sdk_tools")
  };
  mkdirSync(path.dirname(paths.plan));
  mkdirSync(paths.staging);
  const resolved = plan && {
    stagedPath: path.join(paths.staging, "TizenShelf-update.wgt"),
    ...plan
  };
  if (resolved) {
    writeFileSync(paths.plan, JSON.stringify(resolved));
    if (resolved.stagedPath.startsWith(root)) writeFileSync(resolved.stagedPath, STAGED);
  }
  try {
    return await run(paths, resolved);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const makeUpdater = (options) => createUpdater({ now: () => 1000, ...options });

// A stand-in for an HTTP request to the helper's service.
function call(updater, { url, method = "GET", origin, remoteAddress = "127.0.0.1" }) {
  let status = 0;
  let body = "";
  updater.handle(
    { url, method, headers: origin ? { origin } : {}, socket: { remoteAddress } },
    {
      writeHead(code) {
        status = code;
      },
      end(chunk) {
        body = chunk;
      }
    }
  );
  return { status, body: JSON.parse(body) };
}

function settle(updater, step) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    (function check() {
      if (updater.state().step === step) return resolve();
      if (Date.now() - started > 1000) return reject(new Error("stuck at " + updater.state().step));
      setImmediate(check);
    })();
  });
}

test("the update installs, records the result, opens the store and removes the helper", () =>
  withPlan(basePlan, async (paths, plan) => {
    const sdb = fakeSdb();
    const later = [];
    const updater = makeUpdater({ sdb, paths, setTimeout: (fn) => later.push(fn) });
    updater.run();
    await settle(updater, "opening");
    assert.equal(later.length, 1, "removal waits for the reopened store");
    later[0]();
    await settle(updater, "done");
    assert.deepEqual(sdb.commands, [
      "0 vd_appinstall TizenShelf " + plan.stagedPath,
      "0 was_execute TizenShelf.App",
      "0 vd_appuninstall TizenShlfU"
    ]);
    const result = JSON.parse(readFileSync(paths.result, "utf8"));
    assert.deepEqual(
      [result.ok, result.version, result.packageId, result.planId],
      [true, "1.2.3", "TizenShelf", "1-ab12cd34"]
    );
    assert.deepEqual([result.startedAt, result.installAt, result.at], [1000, 1000, 1000]);
    assert.equal(typeof result.moduleAt, "number");
    assert.deepEqual([result.answeredAt, result.pageAt, result.tried], [0, 0, ""]);
    assert.equal(existsSync(plan.stagedPath), false, "the staged copy is deleted");
  }));

test("a failed install keeps the helper and Try again installs once more", () =>
  withPlan(basePlan, async (paths, plan) => {
    const sdb = fakeSdb({ vd_appinstall: { ok: false, code: "INSTALL_REFUSED_AUTHOR" } });
    const updater = makeUpdater({ sdb, paths, setTimeout: () => {} });
    updater.run();
    await settle(updater, "failed");
    assert.equal(updater.state().errorCode, "INSTALL_REFUSED_AUTHOR");
    assert.equal(JSON.parse(readFileSync(paths.result, "utf8")).ok, false);
    assert.ok(!sdb.commands.includes("0 vd_appuninstall TizenShlfU"));
    sdb.commands.length = 0;
    assert.equal(call(updater, { url: "/retry?token=" + TOKEN, method: "POST" }).status, 200);
    await settle(updater, "failed");
    assert.deepEqual(sdb.commands, ["0 vd_appinstall TizenShelf " + plan.stagedPath]);
    assert.equal(call(updater, { url: "/close?token=" + TOKEN, method: "POST" }).status, 200);
  }));

test("a staged package changed after the store signed it is not installed", () =>
  withPlan(basePlan, async (paths, plan) => {
    writeFileSync(plan.stagedPath, "SOMETHING ELSE");
    const sdb = fakeSdb();
    const updater = makeUpdater({ sdb, paths, setTimeout: () => {} });
    updater.run();
    assert.equal(updater.state().errorCode, "DAMAGED_PACKAGE");
    assert.deepEqual(sdb.commands, []);
    assert.equal(JSON.parse(readFileSync(paths.result, "utf8")).code, "DAMAGED_PACKAGE");
  }));

test("a missing or unexpected plan is refused before anything reaches sdbd", async () => {
  await withPlan(null, async (paths) => {
    const sdb = fakeSdb();
    const updater = makeUpdater({ sdb, paths });
    updater.run();
    assert.equal(updater.state().errorCode, "PLAN_MISSING");
    assert.deepEqual(sdb.commands, []);
  });
  for (const bad of [
    { stagedPath: "/tmp/x.wgt; reboot" },
    { stagedPath: "/etc/passwd.wgt" },
    { packageId: "TizenShelf; reboot" },
    { packageId: "SomethingEl" },
    { appId: "OtherApp01.Other" },
    { stagedSha256: "" },
    { planId: undefined },
    { token: undefined },
    { token: "short" },
    { version: "1.2.3; reboot" }
  ]) {
    await withPlan({ ...basePlan, ...bad }, async (paths) => {
      const sdb = fakeSdb();
      const updater = makeUpdater({ sdb, paths });
      updater.run();
      assert.equal(updater.state().errorCode, "PLAN_MISSING", JSON.stringify(bad));
      assert.deepEqual(sdb.commands, []);
    });
  }
});

test("the result is not written through a link planted in the shared folder", () =>
  withPlan(basePlan, async (paths) => {
    mkdirSync(paths.dir);
    const victim = path.join(path.dirname(paths.dir), "victim");
    writeFileSync(victim, "keep");
    symlinkSync(victim, paths.result);
    const updater = makeUpdater({ sdb: fakeSdb(), paths, setTimeout: () => {} });
    updater.run();
    await settle(updater, "opening");
    assert.equal(readFileSync(victim, "utf8"), "keep");
    assert.equal(JSON.parse(readFileSync(paths.result, "utf8")).ok, true);
  }));

test("a plan that already succeeded is not run again", () =>
  withPlan(basePlan, async (paths, plan) => {
    mkdirSync(paths.dir);
    writeFileSync(paths.result, JSON.stringify({ planId: plan.planId, ok: true }));
    rmSync(plan.stagedPath, { force: true });
    const sdb = fakeSdb();
    const updater = makeUpdater({ sdb, paths, setTimeout: () => {} });
    updater.run();
    await settle(updater, "done");
    assert.deepEqual(sdb.commands, []);
    assert.equal(JSON.parse(readFileSync(paths.result, "utf8")).ok, true);
  }));

test("the state answers loopback pages only, and Retry and Close need the page's token", () =>
  withPlan(basePlan, async (paths) => {
    const sdb = fakeSdb({ vd_appinstall: { ok: false, code: "INSTALL_FAILED" } });
    const updater = makeUpdater({ sdb, paths, setTimeout: () => {} });
    assert.equal(call(updater, { url: "/state" }).status, 200);
    assert.equal(call(updater, { url: "/state", origin: "file://" }).status, 200);
    assert.equal(call(updater, { url: "/state", origin: "https://evil.example" }).status, 403);
    assert.equal(call(updater, { url: "/state", remoteAddress: "192.0.2.5" }).status, 403);
    assert.equal(call(updater, { url: "/nothing" }).status, 404);
    updater.run();
    await settle(updater, "failed");
    sdb.commands.length = 0;
    for (const route of ["/retry", "/close"]) {
      for (const url of [
        route,
        route + "?token=",
        route + "?token=" + TOKEN.slice(1),
        route + "?token=" + "f".repeat(32)
      ]) {
        assert.equal(call(updater, { url, method: "POST" }).status, 403, url);
        assert.equal(call(updater, { url, method: "POST", origin: "file://" }).status, 403, url);
      }
    }
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(sdb.commands, []);
  }));

test("when the port is taken the plan still runs once, and a second runner is kept out by the lock", () =>
  withPlan(basePlan, async (paths) => {
    const holder = http.createServer(() => {});
    await new Promise((resolve) => holder.listen(0, "127.0.0.1", resolve));
    let release;
    const gate = new Promise((resolve) => (release = resolve));
    const commands = [];
    const sdb = {
      packageCommand: async (command) => {
        commands.push(command);
        if (command.includes("vd_appinstall")) await gate;
        return { ok: true, code: null };
      }
    };
    const updater = makeUpdater({ sdb, paths, setTimeout: () => {} });
    const twin = makeUpdater({ sdb, paths, setTimeout: () => {} });
    try {
      start({ updater, port: holder.address().port });
      await settle(updater, "installing");
      // A second instance of the service while the first installs does nothing.
      twin.run();
      assert.equal(twin.state().step, "starting");
      release();
      await settle(updater, "opening");
      assert.equal(commands.filter((command) => command.includes("vd_appinstall")).length, 1);
      assert.equal(
        existsSync(path.join(paths.dir, "run-" + basePlan.planId + ".lock")),
        false,
        "the lock goes when the install is over"
      );
    } finally {
      onStop();
      holder.close();
    }
  }));

test("the first state question's page times reach the result, odd text does not", () =>
  withPlan(basePlan, async (paths) => {
    const sdb = fakeSdb({ vd_appinstall: { ok: false, code: "INSTALL_FAILED" } });
    let now = 1000;
    const updater = createUpdater({ sdb, paths, setTimeout: () => {}, now: () => now });
    now = 1700;
    call(updater, { url: "/state?page=900&tried=launch.950,wrt.3450" });
    now = 1900;
    call(updater, { url: "/state?page=1&tried=launch.2" });
    updater.run();
    await settle(updater, "failed");
    const result = JSON.parse(readFileSync(paths.result, "utf8"));
    assert.deepEqual(
      [result.answeredAt, result.pageAt, result.tried],
      [1700, 900, "launch.950,wrt.3450"]
    );
    const odd = createUpdater({ sdb, paths, setTimeout: () => {}, now: () => 5 });
    call(odd, { url: "/state?page=12x&tried=<b>" });
    odd.run();
    await settle(odd, "failed");
    const second = JSON.parse(readFileSync(paths.result, "utf8"));
    assert.deepEqual([second.answeredAt, second.pageAt, second.tried], [5, 0, ""]);
  }));

test("the page's times reach the result through the service's real port and route", () =>
  withPlan(basePlan, async (paths) => {
    const sdb = fakeSdb({ vd_appinstall: { ok: false, code: "INSTALL_FAILED" } });
    const updater = createUpdater({ sdb, paths, setTimeout: () => {}, now: () => 1700 });
    const server = http.createServer(updater.handle);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      // As the TV's page asks: a file page's origin is "null".
      const status = await new Promise((resolve, reject) =>
        http
          .get(
            {
              host: "127.0.0.1",
              port: server.address().port,
              path: "/state?page=900&tried=launch.950,wrt.3450",
              headers: { origin: "null" },
              agent: false
            },
            (response) => {
              response.resume();
              response.on("end", () => resolve(response.statusCode));
            }
          )
          .on("error", reject)
      );
      assert.equal(status, 200);
    } finally {
      server.close();
    }
    updater.run();
    await settle(updater, "failed");
    const result = JSON.parse(readFileSync(paths.result, "utf8"));
    assert.deepEqual(
      [result.answeredAt, result.pageAt, result.tried],
      [1700, 900, "launch.950,wrt.3450"]
    );
  }));

test("a lock another plan left behind does not hold up this one", () =>
  withPlan(basePlan, async (paths) => {
    mkdirSync(paths.dir);
    // (v0.7.0 named it run.lock)
    for (const name of ["run.lock", "run-before.lock"])
      writeFileSync(path.join(paths.dir, name), "");
    const updater = makeUpdater({ sdb: fakeSdb(), paths, setTimeout: () => {} });
    updater.run();
    await settle(updater, "opening");
  }));

test("a lock left behind by a crash is taken over after a quarter of an hour", () =>
  withPlan(basePlan, async (paths) => {
    mkdirSync(paths.dir);
    writeFileSync(path.join(paths.dir, "run-" + basePlan.planId + ".lock"), "");
    const blocked = makeUpdater({ sdb: fakeSdb(), paths, setTimeout: () => {} });
    blocked.run();
    assert.equal(blocked.state().step, "starting");
    const sdb = fakeSdb();
    const later = makeUpdater({
      sdb,
      paths,
      setTimeout: () => {},
      now: () => Date.now() + 20 * 60 * 1000
    });
    later.run();
    await settle(later, "opening");
    assert.equal(sdb.commands.length, 2);
  }));

// Runs the helper page's script with a fake TV: `version` is what tizen.systeminfo reports;
// the service never answers unless `answer` is set.
function runPage({ version, bridge = {}, webService = false }) {
  const script = readFileSync(path.join(here, "..", "helper", "page.js"), "utf8");
  let clock = 1000;
  let timers = [];
  const starts = [];
  const requests = [];
  const shown = [];
  const page = {
    answer: null,
    starts,
    requests,
    shown,
    button: (index) => shown.at(-1)[2][index].act(),
    advance(ms) {
      const until = clock + ms;
      while (clock < until) {
        clock += 100;
        const due = timers.filter((timer) => timer.at <= clock);
        timers = timers.filter((timer) => timer.at > clock);
        due.forEach((timer) => timer.fn());
      }
    }
  };
  class FakeXhr {
    open(method, url) {
      this.method = method;
      this.url = url;
    }
    send() {
      requests.push(this.method + " " + this.url);
      const answer = page.answer;
      timers.push({
        at: clock,
        fn: () => {
          if (!answer) return this.onerror();
          this.status = 200;
          this.responseText = JSON.stringify(answer);
          this.onload();
        }
      });
    }
  }
  const window = {
    __TIZENSHELF_UPDATER_WRT_SERVICE__: {
      ...bridge,
      startService: bridge.startService && ((id) => starts.push("wrt:" + id))
    },
    __osUpdater: {
      words: (tag) => ({
        rightToLeft: tag === "ar",
        say: (key, name) => (name ? key + ":" + name : key),
        fail: (code) => "fail:" + code
      }),
      createScreen: (options) => {
        shown.push(["screen", options.landed, options.line, options.rightToLeft]);
        return {
          remove: () => shown.push(["removed"]),
          tiles: (count) => shown.push(["tiles", count]),
          line: (text) => shown.push(["line", text]),
          fail: (line, title, buttons) => shown.push(["fail", line, buttons, title])
        };
      }
    },
    tizen: {
      systeminfo: {
        getCapability: (name) => (/platform\.version/.test(name) ? version : webService)
      },
      application: {
        launch: (id, done) => {
          starts.push("launch:" + id);
          if (done) done();
        },
        launchAppControl: (control, id) => starts.push("app-control:" + id),
        getCurrentApplication: () => ({ exit: () => starts.push("exit") })
      },
      ApplicationControl: function () {},
      tvinputdevice: { registerKey() {} }
    }
  };
  if (bridge.Service) {
    window.__TIZENSHELF_UPDATER_WRT_SERVICE__.Service = function (id) {
      this.start = () => starts.push("class:" + id);
    };
  }
  vm.runInNewContext(script.replace('var TOKEN = "";', 'var TOKEN = "' + TOKEN + '";'), {
    window,
    navigator: { userAgent: "", language: "en-GB" },
    XMLHttpRequest: FakeXhr,
    setTimeout: (fn, ms) => timers.push({ at: clock + ms, fn }),
    Date: { now: () => clock },
    Object
  });
  page.advance(100);
  return page;
}

test("the helper page starts its service in the order that works for each firmware and keeps trying", () => {
  const id = "TizenShlfU.Svc";
  // Tizen 5.5 acknowledges wrt:service without starting anything.
  const legacy = runPage({ version: "5.5", bridge: { startService: true } });
  legacy.advance(9000);
  assert.deepEqual(legacy.starts.slice(0, 3), ["launch:" + id, "wrt:" + id, "launch:" + id]);
  const tizen6 = runPage({ version: "6.0", bridge: { Service: true }, webService: true });
  tizen6.advance(9000);
  assert.deepEqual(tizen6.starts.slice(0, 2), ["app-control:" + id, "launch:" + id]);
  const tizen9 = runPage({ version: "9.0", bridge: { Service: true } });
  tizen9.advance(5000);
  assert.deepEqual(tizen9.starts.slice(0, 2), ["launch:" + id, "class:" + id]);
  // Each question carries the page's times until the service answers one.
  assert.match(tizen9.requests.at(-1), /\/state\?page=1000&tried=launch\.1000,wrt\.3[0-9]00$/);
  tizen9.answer = { step: "installing" };
  tizen9.advance(600);
  assert.match(tizen9.requests.at(-1), /\/state$/);
});

test("Try again starts a service that never answered; the other button opens the store", () => {
  const page = runPage({ version: "5.5", bridge: { startService: true } });
  assert.deepEqual(page.shown[0], ["screen", 4, "app.step.install", false]);
  page.advance(31000);
  assert.deepEqual(page.shown.at(-1).slice(0, 2), ["fail", "fail:SERVICE_UNAVAILABLE"]);
  const before = page.starts.length;
  page.advance(10000);
  assert.equal(page.starts.length, before, "it stops trying after giving up");
  page.button(0);
  assert.deepEqual(page.shown.at(-1)[0], "screen");
  page.advance(1000);
  assert.equal(page.starts.length, before + 1);
  page.answer = { returnValue: true, step: "failed", errorCode: "DAMAGED_PACKAGE" };
  page.advance(1500);
  assert.equal(page.shown.at(-1)[1], "fail:DAMAGED_PACKAGE");
  page.button(0);
  page.answer = { returnValue: true, step: "installing" };
  page.advance(1500);
  assert.ok(page.requests.includes("POST http://127.0.0.1:2791/retry?token=" + TOKEN));
  page.answer = { returnValue: true, step: "failed", errorCode: "INSTALL_FAILED" };
  page.advance(1500);
  page.button(1);
  assert.deepEqual(page.starts.slice(-2), ["launch:TizenShelf.App", "exit"]);
});

test("the helper page shows the store opening, and an install that never ends as a failure", () => {
  const page = runPage({ version: "9.0", bridge: { Service: true } });
  page.answer = { returnValue: true, step: "installing" };
  page.advance(60000);
  assert.equal(page.shown.length, 1);
  page.answer = { returnValue: true, step: "opening" };
  page.advance(1500);
  assert.deepEqual(page.shown.slice(1, 3), [
    ["tiles", 5],
    ["line", "updater.opening:TizenShelf"]
  ]);
  const stuck = runPage({ version: "9.0", bridge: { Service: true } });
  stuck.answer = { returnValue: true, step: "starting" };
  // (the fake answers a poll 100 ms late, which the page does not count)
  stuck.advance(400000);
  assert.equal(stuck.shown.filter(([what]) => what === "fail").length, 1);
});

test("by default the helper keeps the real clock and waits 15 s for the store before removing itself", () =>
  withPlan(basePlan, async (paths) => {
    const sdb = fakeSdb();
    const updater = createUpdater({ sdb, paths });
    const scheduled = [];
    const realSetTimeout = globalThis.setTimeout;
    globalThis.setTimeout = (fn, ms) => scheduled.push([fn, ms]);
    try {
      updater.run();
      await settle(updater, "opening");
      // The launch answer arrives a turn later; the removal is scheduled then.
      while (!scheduled.length) await new Promise((resolve) => setImmediate(resolve));
    } finally {
      globalThis.setTimeout = realSetTimeout;
    }
    assert.equal(scheduled[0][1], 15000);
    const at = JSON.parse(readFileSync(paths.result, "utf8")).at;
    assert.ok(Math.abs(at - Date.now()) < 60000, "the result carries the real time");
    scheduled[0][0]();
    await settle(updater, "done");
    assert.equal(sdb.commands.at(-1), "0 vd_appuninstall TizenShlfU");
  }));

test("an install refused without a code, or an sdb that fails, is INSTALL_FAILED", async () => {
  for (const sdb of [
    fakeSdb({ vd_appinstall: { ok: false, code: null } }),
    { packageCommand: () => Promise.reject(new Error("sdbd gone")) }
  ]) {
    await withPlan(basePlan, async (paths) => {
      const updater = makeUpdater({ sdb, paths, setTimeout: () => {} });
      updater.run();
      await settle(updater, "failed");
      assert.equal(updater.state().errorCode, "INSTALL_FAILED");
    });
  }
});

test("a staged package that is gone is damaged, and a result that cannot be written stops nothing", () =>
  withPlan(basePlan, async (paths, plan) => {
    rmSync(plan.stagedPath);
    // The shared folder is a file here, so no result can be written into it.
    writeFileSync(paths.dir, "not a folder");
    const updater = makeUpdater({ sdb: fakeSdb(), paths, setTimeout: () => {} });
    updater.run();
    assert.equal(updater.state().step, "starting", "without the lock folder nothing runs");
    rmSync(paths.dir);
    updater.run();
    assert.equal(updater.state().errorCode, "DAMAGED_PACKAGE");
    rmSync(paths.dir, { recursive: true });
    const blocked = { ...paths, result: path.join(paths.staging, "file", "result.json") };
    writeFileSync(path.join(paths.staging, "file"), "not a folder");
    const second = makeUpdater({ sdb: fakeSdb(), paths: blocked, setTimeout: () => {} });
    second.run();
    assert.equal(second.state().errorCode, "DAMAGED_PACKAGE");
    assert.equal(existsSync(blocked.result), false);
  }));

test("a request whose peer address is unknown is not loopback", () =>
  withPlan(basePlan, async (paths) => {
    const updater = makeUpdater({ sdb: fakeSdb(), paths });
    // A socket that already closed has no address.
    assert.equal(call(updater, { url: "/state", remoteAddress: null }).status, 403);
    assert.equal(call(updater, { url: "/state", remoteAddress: "::ffff:127.0.0.1" }).status, 200);
  }));

test("a run while one is under way does nothing, and Retry before any plan was read is refused", () =>
  withPlan(basePlan, async (paths) => {
    const sdb = fakeSdb();
    const updater = makeUpdater({ sdb, paths, setTimeout: () => {} });
    assert.equal(call(updater, { url: "/retry?token=" + TOKEN, method: "POST" }).status, 403);
    assert.equal(call(updater, { url: undefined }).status, 404);
    updater.run();
    updater.run();
    await settle(updater, "opening");
    assert.equal(sdb.commands.filter((command) => command.includes("vd_appinstall")).length, 1);
  }));
