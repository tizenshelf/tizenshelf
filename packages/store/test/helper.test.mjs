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
  utimesSync,
  writeFileSync
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

import { testIdentity } from "./helpers.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));

const require = createRequire(import.meta.url);
const {
  createUpdater,
  start,
  onStop,
  PLAN_LIFE_MS,
  START_WAIT_MS,
  REOPEN_MS
} = require("../build/helper/service.js");

const STAGED = Buffer.from("SIGNED TIZENSHELF 1.2.3");
const TOKEN = "0123456789abcdef0123456789abcdef";

const basePlan = {
  planId: "1-ab12cd34",
  packageId: "TizenShelf",
  appId: "TizenShelf.App",
  stagedSha256: crypto.createHash("sha256").update(STAGED).digest("hex"),
  version: "1.2.3",
  createdAt: 1,
  expires: 1 + PLAN_LIFE_MS
};

// The store's author key signs plans; the helper carries its certificate.
const identity = testIdentity();
const pem = (der) =>
  "-----BEGIN CERTIFICATE-----\n" +
  der
    .toString("base64")
    .match(/.{1,64}/g)
    .join("\n") +
  "\n-----END CERTIFICATE-----\n";
const sign = (text, keyPem = identity.author.keyPem) =>
  crypto.createSign("sha256").update(text).sign(keyPem, "base64");

/** Writes a plan and its signature where the helper looks for them. */
function writePlan(paths, plan, signature) {
  const text = JSON.stringify(plan);
  mkdirSync(path.dirname(paths.plan), { recursive: true });
  writeFileSync(paths.plan, text);
  writeFileSync(paths.signature, signature ?? sign(text));
}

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

// The helper's folders in a temp dir: its keys built into the package, the signed plan in the
// shared folder, its record of the last plan in its private folder.
async function withPlan(plan, run) {
  const root = mkdtempSync(path.join(tmpdir(), "os-helper-"));
  const paths = {
    keys: path.join(root, "package", "keys.json"),
    plan: path.join(root, "share", "plan.json"),
    signature: path.join(root, "share", "plan.sig"),
    last: path.join(root, "data", "last-plan.json"),
    dir: path.join(root, "updater"),
    result: path.join(root, "updater", "result.json"),
    staging: path.join(root, "sdk_tools"),
    notice: path.join(root, "tizenshelf", "updates.json")
  };
  mkdirSync(path.dirname(paths.keys));
  mkdirSync(paths.staging);
  writeFileSync(
    paths.keys,
    JSON.stringify({ token: TOKEN, certificate: pem(identity.author.chain[0]) })
  );
  const resolved = plan && {
    stagedPath: path.join(paths.staging, "TizenShelf-update.wgt"),
    ...plan
  };
  if (resolved) {
    writePlan(paths, resolved);
    if (resolved.stagedPath?.startsWith(root)) writeFileSync(resolved.stagedPath, STAGED);
  }
  try {
    return await run(paths, resolved);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

// The installed store is older than the plan's.
// Where the helper copies the staged update before it checks and installs it.
const copyOf = (paths) => path.join(path.dirname(paths.last), "update.wgt");

const makeUpdater = (options) =>
  createUpdater({ now: () => 1000, storeVersion: () => "1.2.2", exit: () => {}, ...options });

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

test("the update installs, records the result and opens the store; the helper stays", () =>
  withPlan(basePlan, async (paths, plan) => {
    const sdb = fakeSdb();
    const updater = makeUpdater({ sdb, paths, setTimeout: () => {} });
    updater.run();
    await settle(updater, "done");
    assert.deepEqual(sdb.commands, [
      "0 vd_appinstall TizenShelf " + copyOf(paths),
      "0 was_execute TizenShelf.App"
    ]);
    assert.deepEqual(JSON.parse(readFileSync(paths.last, "utf8")), {
      planId: plan.planId,
      ok: true
    });
    assert.equal(existsSync(copyOf(paths)), false, "the private copy goes too");
    assert.equal(JSON.parse(readFileSync(paths.result, "utf8")).installFrom, "private");
    assert.equal(
      existsSync(paths.plan) || existsSync(paths.signature),
      false,
      "the plan is used up"
    );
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

const removePlan = {
  kind: "remove",
  planId: "2-ab12cd34",
  packageId: "TizenShelf",
  appId: "TizenShelf.App",
  version: "1.2.2",
  createdAt: 1,
  expires: 1 + PLAN_LIFE_MS,
  stagedPath: undefined
};

test("a removal uninstalls the store, deletes its shared files, then the helper itself", () =>
  withPlan(removePlan, async (paths) => {
    mkdirSync(path.dirname(paths.notice));
    writeFileSync(paths.notice, "{}");
    const sdb = fakeSdb();
    let exited = false;
    const updater = makeUpdater({ sdb, paths, exit: () => (exited = true) });
    updater.run();
    await settle(updater, "removed");
    await new Promise(setImmediate);
    assert.deepEqual(sdb.commands, [
      "0 vd_appuninstall TizenShelf",
      "0 vd_appuninstall TizenShlfU"
    ]);
    assert.deepEqual(
      [paths.plan, paths.signature, paths.result, paths.notice].filter((f) => existsSync(f)),
      []
    );
    assert.equal(exited, true);
  }));

test("a removal right after an update is done by the service that the TV did not tell of it", () =>
  withPlan(basePlan, async (paths) => {
    const sdb = fakeSdb();
    let version = "1.2.2";
    const updater = makeUpdater({ sdb, paths, storeVersion: () => version, setTimeout: () => {} });
    const ask = () => call(updater, { url: "/state?page=1&tried=launch.1" }).body.step;
    updater.run();
    await settle(updater, "done");
    version = "1.2.3";
    assert.equal(ask(), "done", "the page of the update still asks");
    sdb.commands.length = 0;
    writePlan(paths, { ...removePlan, version });
    assert.equal(ask(), "removing");
    await settle(updater, "removed");
    assert.equal(sdb.commands[0], "0 vd_appuninstall TizenShelf");
  }));

test("a page's questions do not try a failed plan again", () =>
  withPlan(basePlan, async (paths) => {
    const sdb = fakeSdb({ vd_appinstall: { ok: false, code: "INSTALL_REFUSED_AUTHOR" } });
    const updater = makeUpdater({ sdb, paths, setTimeout: () => {} });
    updater.run();
    await settle(updater, "failed");
    const tries = sdb.commands.length;
    assert.equal(call(updater, { url: "/state" }).body.step, "failed");
    assert.equal(sdb.commands.length, tries);
  }));

test("an updater that the TV keeps after a removal says so, and tries again", () =>
  withPlan(removePlan, async (paths) => {
    const sdb = fakeSdb();
    const { packageCommand } = sdb;
    let keeps = true;
    sdb.packageCommand = (command, options) =>
      keeps && command.includes("TizenShlfU")
        ? Promise.resolve({ ok: false, code: "UNINSTALL_FAILED" })
        : packageCommand(command, options);
    let ended;
    const end = new Promise((resolve) => (ended = resolve));
    const updater = makeUpdater({ sdb, paths, exit: () => ended() });
    updater.run();
    await settle(updater, "failed");
    assert.equal(updater.state().errorCode, "UNINSTALL_FAILED");
    keeps = false;
    updater.run();
    await end;
    assert.deepEqual(sdb.commands, [
      "0 vd_appuninstall TizenShelf",
      "0 vd_appuninstall TizenShlfU"
    ]);
  }));

test("a removal of another store version is refused; a refused uninstall keeps the helper", async () => {
  await withPlan({ ...removePlan, version: "1.2.1" }, async (paths) => {
    const sdb = fakeSdb();
    const updater = makeUpdater({ sdb, paths });
    updater.run();
    assert.deepEqual([updater.state().errorCode, sdb.commands], ["PLAN_INVALID", []]);
  });
  await withPlan(removePlan, async (paths) => {
    const sdb = fakeSdb({ vd_appuninstall: { ok: false, code: "INSTALL_FAILED" } });
    const updater = makeUpdater({ sdb, paths });
    updater.run();
    await settle(updater, "failed");
    assert.deepEqual(sdb.commands, ["0 vd_appuninstall TizenShelf"]);
    assert.equal(JSON.parse(readFileSync(paths.result, "utf8")).ok, false);
  });
});

test("a failed install keeps the helper and Try again installs once more", () =>
  withPlan(basePlan, async (paths) => {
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
    assert.deepEqual(sdb.commands, ["0 vd_appinstall TizenShelf " + copyOf(paths)]);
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
    { version: "1.2.3; reboot" },
    { version: "v1.2.3" },
    { createdAt: "1" },
    { expires: undefined }
  ]) {
    await withPlan({ ...basePlan, ...bad }, async (paths) => {
      const sdb = fakeSdb();
      const updater = makeUpdater({ sdb, paths });
      updater.run();
      assert.equal(updater.state().errorCode, "PLAN_INVALID", JSON.stringify(bad));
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
    await settle(updater, "done");
    assert.equal(readFileSync(victim, "utf8"), "keep");
    assert.equal(JSON.parse(readFileSync(paths.result, "utf8")).ok, true);
  }));

test("a plan that already succeeded is not run again", () =>
  withPlan(basePlan, async (paths, plan) => {
    mkdirSync(path.dirname(paths.last));
    writeFileSync(paths.last, JSON.stringify({ planId: plan.planId, createdAt: 1, ok: true }));
    rmSync(plan.stagedPath, { force: true });
    const sdb = fakeSdb();
    const updater = makeUpdater({ sdb, paths, setTimeout: () => {} });
    updater.run();
    await settle(updater, "done");
    assert.deepEqual(sdb.commands, []);
  }));

test("a helper still running after one update installs the next plan", () =>
  withPlan(basePlan, async (paths, plan) => {
    let installed = "1.2.2";
    const sdb = fakeSdb();
    const updater = makeUpdater({
      sdb,
      paths,
      storeVersion: () => installed,
      setTimeout: () => {}
    });
    updater.run();
    await settle(updater, "done");
    installed = "1.2.3";
    // A start with no new plan has nothing to do: the finished update stays shown.
    updater.run();
    assert.equal(updater.state().step, "done");
    // The TV keeps the service alive; the store hands it the next update.
    const next = { ...plan, planId: "2-ef56ab78", version: "1.2.4", createdAt: 2 };
    writePlan(paths, next);
    writeFileSync(next.stagedPath, STAGED);
    updater.run();
    await settle(updater, "done");
    assert.equal(sdb.commands.filter((command) => command.includes("vd_appinstall")).length, 2);
    assert.equal(JSON.parse(readFileSync(paths.result, "utf8")).planId, "2-ef56ab78");
  }));

test("a forged, stale or older plan installs nothing", async () => {
  const other = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
  const cases = [
    // Signed by another key, or the signature of another plan, or a plan changed after signing.
    ["forged", (paths, plan) => writePlan(paths, plan, sign(JSON.stringify(plan), other))],
    [
      "other plan",
      (paths, plan) => writePlan(paths, plan, sign(JSON.stringify({ ...plan, version: "9.9.9" })))
    ],
    [
      "changed",
      (paths, plan) => {
        const signature = sign(JSON.stringify(plan));
        writePlan(paths, { ...plan, stagedSha256: "0".repeat(64) }, signature);
      }
    ],
    ["no signature", (paths) => rmSync(paths.signature)],
    // Expired, or made to live longer than a plan may.
    [
      "stale",
      (paths, plan) => writePlan(paths, { ...plan, createdAt: -PLAN_LIFE_MS, expires: 1000 })
    ],
    ["long-lived", (paths, plan) => writePlan(paths, { ...plan, expires: 2 + PLAN_LIFE_MS })],
    // Not newer than the installed store, or the TV does not say which that is.
    ["older", null, "1.2.3"],
    ["much older", null, "1.10.0"],
    ["unknown store", null, null]
  ];
  for (const [name, change, storeVersion = "1.2.2"] of cases) {
    await withPlan(basePlan, async (paths, plan) => {
      const used = (change && change(paths, plan)) || paths;
      const sdb = fakeSdb();
      const updater = makeUpdater({ sdb, paths: used, storeVersion: () => storeVersion });
      updater.run();
      const code = name === "no signature" ? "PLAN_MISSING" : "PLAN_INVALID";
      assert.equal(updater.state().errorCode, code, name);
      assert.deepEqual(sdb.commands, [], name);
      assert.equal(existsSync(paths.result), false, name);
    });
  }
});

test("Try again runs a failed plan once more; a plan dated before the last one still runs", () =>
  withPlan(basePlan, async (paths, plan) => {
    const sdb = fakeSdb({ vd_appinstall: { ok: false, code: "INSTALL_REFUSED_CERT" } });
    const updater = makeUpdater({ sdb, paths, setTimeout: () => {} });
    updater.run();
    await settle(updater, "failed");
    assert.equal(JSON.parse(readFileSync(paths.last, "utf8")).ok, false);
    // The TV's clock was ahead when the last plan was made: an earlier date holds nothing up.
    writeFileSync(paths.last, JSON.stringify({ planId: "9999999999999-ab", ok: true }));
    const good = fakeSdb();
    const later = makeUpdater({ sdb: good, paths, setTimeout: () => {} });
    later.run();
    await settle(later, "done");
    assert.equal(JSON.parse(readFileSync(paths.last, "utf8")).planId, plan.planId);
    // The plan that ran to the end, signed and not expired, is not run again.
    writePlan(paths, plan);
    writeFileSync(plan.stagedPath, STAGED);
    const again = makeUpdater({ sdb: good, paths });
    again.run();
    assert.equal(again.state().step, "done");
    assert.equal(good.commands.filter((command) => command.includes("vd_appinstall")).length, 1);
  }));

test("the update is installed from a private copy; a refused copy falls back to the shared file", async () => {
  // Changing the shared file after the copy was checked changes nothing that is installed.
  await withPlan(basePlan, async (paths, plan) => {
    const sdb = {
      commands: [],
      packageCommand: async (command) => {
        sdb.commands.push(command);
        writeFileSync(plan.stagedPath, "SWAPPED");
        return { ok: true, code: null };
      }
    };
    const updater = makeUpdater({ sdb, paths, setTimeout: () => {} });
    updater.run();
    await settle(updater, "done");
    assert.equal(sdb.commands[0], "0 vd_appinstall TizenShelf " + copyOf(paths));
  });
  // The TV's installer may not read the helper's private folder: the shared file, checked again.
  await withPlan(basePlan, async (paths, plan) => {
    const sdb = fakeSdb();
    const refused = {
      commands: sdb.commands,
      packageCommand: async (command) =>
        command.includes(copyOf(paths))
          ? (sdb.commands.push(command), { ok: false, code: "INSTALL_STAGING_FAILED" })
          : sdb.packageCommand(command)
    };
    const updater = makeUpdater({ sdb: refused, paths, setTimeout: () => {} });
    updater.run();
    await settle(updater, "done");
    assert.deepEqual(sdb.commands.slice(0, 2), [
      "0 vd_appinstall TizenShelf " + copyOf(paths),
      "0 vd_appinstall TizenShelf " + plan.stagedPath
    ]);
    assert.equal(JSON.parse(readFileSync(paths.result, "utf8")).installFrom, "shared");
  });
  // ...but not when the shared file changed meanwhile, nor after a refusal the shared file
  // would get too.
  await withPlan(basePlan, async (paths, plan) => {
    const sdb = {
      commands: [],
      packageCommand: async (command) => {
        sdb.commands.push(command);
        writeFileSync(plan.stagedPath, "SWAPPED");
        return { ok: false, code: "INSTALL_FAILED" };
      }
    };
    const updater = makeUpdater({ sdb, paths, setTimeout: () => {} });
    updater.run();
    await settle(updater, "failed");
    assert.equal(updater.state().errorCode, "DAMAGED_PACKAGE");
    assert.equal(sdb.commands.length, 1);
  });
  // Without a private folder the shared file is installed, as before.
  await withPlan(basePlan, async (paths, plan) => {
    const sdb = fakeSdb();
    const updater = makeUpdater({ sdb, paths: { ...paths, last: null }, setTimeout: () => {} });
    updater.run();
    await settle(updater, "done");
    assert.equal(sdb.commands[0], "0 vd_appinstall TizenShelf " + plan.stagedPath);
  });
});

test("an install that the TV took without an answer is waited for, never run twice", async () => {
  // The new version is in after `lands` ms, or never.
  const attempt = (result, lands) =>
    withPlan(basePlan, async (paths) => {
      let clock = 1000;
      const timers = [];
      const sdb = fakeSdb({ vd_appinstall: { ok: false, accepted: true, ...result } });
      const updater = makeUpdater({
        sdb,
        paths,
        now: () => clock,
        storeVersion: () => (clock >= 1000 + lands ? basePlan.version : "1.2.2"),
        setTimeout: (fn) => timers.push(fn)
      });
      updater.run();
      await new Promise((resolve) => setImmediate(resolve));
      while (updater.state().step === "installing") {
        assert.ok(existsSync(copyOf(paths)), "the TV may still read the package");
        clock += 1000;
        timers.splice(0).forEach((fn) => fn());
        await new Promise((resolve) => setImmediate(resolve));
      }
      assert.equal(existsSync(copyOf(paths)), false);
      const installs = sdb.commands.filter((command) => command.includes("vd_appinstall"));
      return [installs.length, updater.state().errorCode, clock - 1000];
    });
  for (const result of [
    { code: "SDB_TIMEOUT" },
    { code: "SDB_CLOSED" },
    { code: "INSTALL_FAILED", noResult: true }
  ]) {
    assert.deepEqual(await attempt(result, 9000), [1, null, 9000]);
  }
  const [installs, code, waited] = await attempt({ code: "SDB_CLOSED" }, Infinity);
  assert.deepEqual([installs, code], [1, "INSTALL_UNCONFIRMED"]);
  assert.ok(waited < 240000, "the page still asks (STUCK_MS)");
});

test("the store installed before goes back when the new one does not start", async () => {
  const PREVIOUS = Buffer.from("SIGNED TIZENSHELF 1.2.2");
  const withPrevious = {
    ...basePlan,
    previousSha256: crypto.createHash("sha256").update(PREVIOUS).digest("hex"),
    previousVersion: "1.2.2"
  };
  // The new store's service starts (it takes the result) or does not, as the clock runs on.
  const attempt = (started) =>
    withPlan(withPrevious, async (paths, plan) => {
      const previousPath = path.join(paths.staging, "TizenShelf-previous.wgt");
      writeFileSync(previousPath, PREVIOUS);
      writePlan(paths, { ...plan, previousPath });
      let clock = 1000;
      const timers = [];
      const installed = [];
      const sdb = fakeSdb();
      const updater = makeUpdater({
        sdb: {
          commands: sdb.commands,
          packageCommand: async (command) => {
            if (command.includes("vd_appinstall"))
              installed.push(readFileSync(command.split(" ")[3]));
            return sdb.packageCommand(command);
          }
        },
        paths,
        now: () => clock,
        setTimeout: (fn) => timers.push(fn)
      });
      updater.run();
      await settle(updater, "opening");
      while (updater.state().step === "opening") {
        await new Promise((resolve) => setImmediate(resolve));
        if (started) rmSync(paths.result, { force: true });
        clock += 1000;
        timers.splice(0).forEach((fn) => fn());
        assert.ok(clock < 1000 + START_WAIT_MS + 10000, "stuck waiting");
      }
      if (!started) await settle(updater, "failed");
      const result = existsSync(paths.result) && JSON.parse(readFileSync(paths.result, "utf8"));
      return { sdb, updater, installed, result };
    });
  const fine = await attempt(true);
  assert.equal(fine.updater.state().step, "done");
  assert.deepEqual(fine.installed, [STAGED]);
  const broken = await attempt(false);
  assert.equal(broken.updater.state().errorCode, "UPDATE_ROLLED_BACK");
  assert.deepEqual(broken.installed, [STAGED, PREVIOUS]);
  assert.equal(broken.sdb.commands.at(-1), "0 was_execute TizenShelf.App");
  // The store put back reads it as the result of the plan it made.
  assert.deepEqual(
    [broken.result.ok, broken.result.code, broken.result.planId],
    [false, "UPDATE_ROLLED_BACK", basePlan.planId]
  );
  // A way back to anything but the installed store, or a damaged one, installs nothing.
  for (const [change, code] of [
    [{ previousVersion: "1.2.1" }, "PLAN_INVALID"],
    [{ previousSha256: "0".repeat(64) }, "DAMAGED_PACKAGE"]
  ]) {
    await withPlan({ ...withPrevious, ...change }, async (paths, plan) => {
      const previousPath = path.join(paths.staging, "TizenShelf-previous.wgt");
      writeFileSync(previousPath, PREVIOUS);
      writePlan(paths, { ...plan, previousPath });
      const sdb = fakeSdb();
      const updater = makeUpdater({ sdb, paths });
      updater.run();
      assert.equal(updater.state().errorCode, code);
      assert.deepEqual(sdb.commands, []);
    });
  }
});

test("the new store is opened again while the updater's page is still the one in sight", async () => {
  const opened = (pageAsks) =>
    withPlan(basePlan, async (paths, plan) => {
      const previousPath = path.join(paths.staging, "TizenShelf-previous.wgt");
      writeFileSync(previousPath, "SIGNED TIZENSHELF 1.2.2");
      const previousSha256 = crypto
        .createHash("sha256")
        .update(readFileSync(previousPath))
        .digest("hex");
      writePlan(paths, { ...plan, previousPath, previousSha256, previousVersion: "1.2.2" });
      let clock = 1000;
      const timers = [];
      const sdb = fakeSdb();
      const updater = makeUpdater({
        sdb,
        paths,
        now: () => clock,
        setTimeout: (fn) => timers.push(fn)
      });
      updater.run();
      await settle(updater, "opening");
      const launches = () => sdb.commands.filter((c) => c.includes("was_execute")).length;
      while (clock < 1000 + REOPEN_MS + 5000) {
        if (pageAsks) call(updater, { url: "/state" });
        await new Promise((resolve) => setImmediate(resolve));
        clock += 1000;
        timers.splice(0).forEach((fn) => fn());
      }
      return launches();
    });
  assert.equal(await opened(true), 2);
  // Another app may be in sight then: it is left alone.
  assert.equal(await opened(false), 1);
});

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
      assert.deepEqual([twin.state().step, twin.state().errorCode], ["failed", "BUSY"]);
      release();
      await settle(updater, "done");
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
    const updater = makeUpdater({ sdb, paths, setTimeout: () => {}, now: () => now });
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
    const odd = makeUpdater({ sdb, paths, setTimeout: () => {}, now: () => 5 });
    call(odd, { url: "/state?page=12x&tried=<b>" });
    odd.run();
    await settle(odd, "failed");
    const second = JSON.parse(readFileSync(paths.result, "utf8"));
    assert.deepEqual([second.answeredAt, second.pageAt, second.tried], [5, 0, ""]);
  }));

test("the page's times reach the result through the service's real port and route", () =>
  withPlan(basePlan, async (paths) => {
    const sdb = fakeSdb({ vd_appinstall: { ok: false, code: "INSTALL_FAILED" } });
    const updater = makeUpdater({ sdb, paths, setTimeout: () => {}, now: () => 1700 });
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
    await settle(updater, "done");
  }));

const inTwenty = Date.now() + 20 * 60 * 1000;
test("a lock left behind by a crash is taken over after a quarter of an hour", () =>
  withPlan({ ...basePlan, createdAt: inTwenty - 1, expires: inTwenty + 60000 }, async (paths) => {
    mkdirSync(paths.dir);
    writeFileSync(path.join(paths.dir, "run-" + basePlan.planId + ".lock"), "");
    const blocked = makeUpdater({ sdb: fakeSdb(), paths, setTimeout: () => {} });
    blocked.run();
    assert.equal(blocked.state().errorCode, "BUSY");
    const sdb = fakeSdb();
    const later = makeUpdater({
      sdb,
      paths,
      setTimeout: () => {},
      now: () => inTwenty
    });
    later.run();
    await settle(later, "done");
    assert.equal(sdb.commands.length, 2);
  }));

test("after a service that died in its install, the new version is waited for before another install", async () => {
  // The lock is `age` ms old. The new version is in after `lands` ms, or never. The TV is on for `up` s.
  const attempt = (age, lands, up = 3600) =>
    withPlan(basePlan, async (paths) => {
      const start = 350000;
      const lock = path.join(paths.dir, "run-" + basePlan.planId + ".lock");
      mkdirSync(paths.dir);
      writeFileSync(lock, "");
      utimesSync(lock, (start - age) / 1000, (start - age) / 1000);
      let clock = start;
      const timers = [];
      const sdb = fakeSdb();
      const updater = makeUpdater({
        sdb,
        paths,
        now: () => clock,
        uptime: () => up,
        storeVersion: () => (clock >= start + lands ? basePlan.version : "1.2.2"),
        setTimeout: (fn) => timers.push(fn)
      });
      updater.dropOldLocks();
      updater.run();
      const turn = () => new Promise((resolve) => setImmediate(resolve));
      await turn();
      while (updater.state().step === "installing" && timers.length > 0) {
        clock += 1000;
        timers.splice(0).forEach((fn) => fn());
        await turn();
      }
      await settle(updater, "done");
      const installs = sdb.commands.filter((command) => command.includes("vd_appinstall"));
      return [installs.length, clock - start];
    });
  assert.deepEqual(await attempt(5000, 9000), [0, 9000]);
  assert.deepEqual(await attempt(5000, Infinity), [1, 220000]);
  assert.deepEqual(await attempt(300000, Infinity), [1, 0]);
  // it is in before the next service starts: no failure, and nothing to install
  assert.deepEqual(await attempt(5000, 0), [0, 0]);
  // the power went in the install: nothing lands any more
  assert.deepEqual(await attempt(60000, Infinity, 20), [1, 0]);
});

test("a service drops the locks before it runs its plan", () => {
  // (the module as a new service loads it: it keeps the updater of its first start)
  const file = require.resolve("../build/helper/service.js");
  const loaded = require.cache[file];
  delete require.cache[file];
  const service = require(file);
  require.cache[file] = loaded;
  return new Promise((resolve) => {
    const calls = [];
    const updater = {
      handle: () => {},
      dropOldLocks: () => calls.push("drop"),
      run: () => resolve(calls)
    };
    service.start({ updater, port: 0 });
  }).then((calls) => {
    service.onStop();
    assert.deepEqual(calls, ["drop"]);
  });
});

// Runs the helper page's script with a fake TV: `version` is what tizen.systeminfo reports;
// the service never answers unless `answer` is set; `plan` is the plan's file, null when the page
// cannot read it.
function runPage({ version, bridge = {}, webService = false, plan = {} }) {
  const script = readFileSync(path.join(here, "..", "helper", "page.js"), "utf8");
  let clock = 1000;
  // how far the TV's time of day has been set forward
  let jumped = 0;
  let timers = [];
  const starts = [];
  const requests = [];
  const shown = [];
  const titles = [];
  const page = {
    answer: null,
    titles,
    starts,
    requests,
    shown,
    button: (index) => shown.at(-1)[2][index].act(),
    jump(ms) {
      jumped += ms;
    },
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
      if (this.url.startsWith("file:")) {
        if (plan === null) throw new Error("NetworkError");
        this.responseText = JSON.stringify(plan);
        return;
      }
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
        titles.push(options.title);
        return {
          remove: () => shown.push(["removed"]),
          tiles: (count) => shown.push(["tiles", count]),
          line: (text) => shown.push(["line", text]),
          title: (text) => shown.push(["title", text]),
          done: (title, line, then) => (shown.push(["done", title]), then()),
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
  const document = {
    hidden: false,
    addEventListener: (type, fn) => {
      if (type === "visibilitychange") page.covered = () => ((document.hidden = true), fn());
    }
  };
  vm.runInNewContext(script.replace('var TOKEN = "";', 'var TOKEN = "' + TOKEN + '";'), {
    window,
    document,
    navigator: { userAgent: "", language: "en-GB" },
    XMLHttpRequest: FakeXhr,
    setTimeout: (fn, ms) => timers.push({ at: clock + ms, fn }),
    Date: { now: () => clock + jumped },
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
  tizen6.advance(14000);
  assert.deepEqual(tizen6.starts.slice(0, 2), ["app-control:" + id, "launch:" + id]);
  // An id that Tizen 6.0 blocked does not come up in any way: then the other one.
  assert.deepEqual(tizen6.starts.slice(2, 4), [
    "app-control:TizenShlfU.Svc2",
    "launch:TizenShlfU.Svc2"
  ]);
  assert.ok(!legacy.starts.some((start) => start.endsWith("Svc2")));
  // Tizen 9 without the Service class or web.service: wrt starts nothing there, launch does.
  const bare9 = runPage({ version: "9.0", bridge: { startService: true } });
  bare9.advance(5000);
  assert.deepEqual(bare9.starts.slice(0, 2), ["launch:" + id, "wrt:" + id]);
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
  assert.deepEqual(page.shown.slice(1), [
    ["tiles", 5],
    ["line", "updater.opening:TizenShelf"]
  ]);
  // The helper stays installed: once the store covers it, the page ends.
  assert.ok(!page.starts.includes("exit"));
  page.covered();
  assert.equal(page.starts.at(-1), "exit");
  const late = runPage({ version: "9.0", bridge: { Service: true } });
  late.covered();
  assert.ok(!late.starts.includes("exit"), "covered before the store opens: it stays");
  late.answer = { returnValue: true, step: "done" };
  late.advance(500);
  assert.equal(late.starts.filter((what) => what === "exit").length, 1);
  const stuck = runPage({ version: "9.0", bridge: { Service: true } });
  stuck.answer = { returnValue: true, step: "starting" };
  // (the fake answers a poll 100 ms late, which the page does not count)
  stuck.advance(400000);
  assert.equal(stuck.shown.filter(([what]) => what === "fail").length, 1);
});

test("one late answer is no failure, and an answer after a long silence takes the failure away", () => {
  const page = runPage({ version: "9.0", bridge: { Service: true } });
  const failures = () => page.shown.filter(([what]) => what === "fail").length;
  page.answer = { returnValue: true, step: "installing" };
  page.advance(60000);
  page.answer = null;
  page.advance(3500);
  page.jump(3600000);
  page.advance(3500);
  assert.equal(failures(), 0, "the TV set its clock in a short silence");
  page.advance(30000);
  assert.equal(failures(), 1);
  page.answer = { returnValue: true, step: "opening" };
  page.advance(500);
  assert.deepEqual(page.shown.slice(-4), [
    ["removed"],
    ["screen", 4, "app.step.install", false],
    ["tiles", 5],
    ["line", "updater.opening:TizenShelf"]
  ]);
  // what the service itself calls a failure stays, also when the service goes silent after it
  page.answer = { returnValue: true, step: "failed", errorCode: "INSTALL_FAILED" };
  page.advance(500);
  page.answer = null;
  page.advance(40000);
  assert.deepEqual([failures(), page.shown.at(-1)[1]], [2, "fail:INSTALL_FAILED"]);
});

test("the helper page's first words are true", () => {
  const run = (plan) => runPage({ version: "9.0", bridge: { Service: true }, plan });
  const removal = run({ kind: "remove" });
  assert.deepEqual(removal.titles, ["updater.removing:TizenShelf"]);
  assert.deepEqual(removal.shown, [["screen", 0, "app.step.remove", false]]);
  // a removal that failed is tried again as one
  removal.answer = { returnValue: true, step: "failed", errorCode: "UNINSTALL_FAILED" };
  removal.advance(500);
  assert.equal(removal.shown.at(-1)[3], "updater.notRemoved:TizenShelf");
  removal.button(0);
  removal.advance(500);
  assert.deepEqual(removal.titles, Array(2).fill("updater.removing:TizenShelf"));
  assert.deepEqual(run({}).titles, ["updater.title:TizenShelf"]);
  // not known: no words until the service says it
  const unknown = run(null);
  unknown.answer = { returnValue: true, step: "starting" };
  unknown.advance(500);
  assert.deepEqual([unknown.titles, unknown.shown], [[""], [["screen", 0, "", false]]]);
  unknown.answer = { returnValue: true, step: "installing" };
  unknown.advance(500);
  assert.deepEqual(unknown.shown.slice(1), [
    ["title", "updater.title:TizenShelf"],
    ["line", "app.step.install"],
    ["tiles", 4]
  ]);
});

test("the helper page says it removes the store, then ends", () => {
  const page = runPage({ version: "9.0", bridge: { Service: true }, plan: null });
  page.answer = { returnValue: true, step: "removing" };
  page.advance(500);
  page.answer = { returnValue: true, step: "removed" };
  page.advance(500);
  assert.deepEqual(page.shown.slice(1), [
    ["title", "updater.removing:TizenShelf"],
    ["line", "app.step.remove"],
    ["done", "updater.removed:TizenShelf"]
  ]);
  assert.ok(!page.starts.includes("exit"), "the TV may still keep the updater");
  const starts = page.starts.length;
  const kept = { returnValue: true, step: "failed", errorCode: "UNINSTALL_FAILED" };
  page.answer = kept;
  page.advance(500);
  assert.equal(page.shown.at(-1)[3], "updater.notRemoved:TizenShelf Updater");
  page.button(0);
  assert.equal(page.requests.at(-1), "POST http://127.0.0.1:2791/retry?token=" + TOKEN);
  page.advance(500);
  page.button(1);
  assert.deepEqual(page.starts.slice(starts), ["exit"], "the store is gone: nothing opens it");
  const gone = runPage({ version: "9.0", bridge: { Service: true }, plan: null });
  gone.answer = { returnValue: true, step: "removed" };
  gone.advance(500);
  gone.answer = null;
  gone.advance(3500);
  assert.equal(gone.starts.at(-1), "exit", "the updater ended and the TV left its page");
  const failed = runPage({ version: "9.0", bridge: { Service: true } });
  failed.answer = { returnValue: true, step: "removing" };
  failed.advance(500);
  failed.answer = { returnValue: true, step: "failed", errorCode: "UNINSTALL_FAILED" };
  failed.advance(500);
  assert.equal(
    failed.shown.at(-1)[3],
    "updater.notRemoved:TizenShelf",
    "a removal never says update"
  );
});

test("by default the helper keeps the real clock, and ends a minute after the last question", () =>
  withPlan({ ...basePlan, createdAt: Date.now(), expires: Date.now() + 1000 }, async (paths) => {
    const sdb = fakeSdb();
    const updater = createUpdater({ sdb, paths, storeVersion: () => "1.2.2" });
    updater.run();
    await settle(updater, "done");
    const at = JSON.parse(readFileSync(paths.result, "utf8")).at;
    assert.ok(Math.abs(at - Date.now()) < 60000, "the result carries the real time");
    // Without a TV the service cannot ask which store is installed, nor end itself.
    assert.equal(createUpdater({ sdb, paths }).state().step, "starting");
    let now = 0;
    let ended = 0;
    const timers = [];
    const idle = makeUpdater({
      sdb,
      paths,
      now: () => now,
      setTimeout: (fn, ms) => timers.push([fn, ms]),
      exit: () => (ended += 1)
    });
    idle.watchIdle();
    now = 30000;
    call(idle, { url: "/state" });
    now = 60000;
    timers.shift()[0]();
    assert.equal(ended, 0, "asked 30 s ago");
    now = 90000;
    timers.shift()[0]();
    assert.equal(ended, 1);
    assert.equal(timers[0]?.[1] ?? 60000, 60000);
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
    assert.equal(updater.state().errorCode, "BUSY", "without the lock folder nothing runs");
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

test("the shipped service ends itself through the TV, and asks it which store is installed", async () => {
  let exited = 0;
  globalThis.tizen = {
    application: {
      getAppInfo: (id) => (id === "TizenShelf.App" ? { version: "1.2.2" } : null),
      getCurrentApplication: () => ({ exit: () => (exited += 1) })
    }
  };
  try {
    await withPlan(basePlan, async (paths) => {
      const timers = [];
      const updater = createUpdater({
        sdb: fakeSdb(),
        paths,
        now: () => 1000,
        setTimeout: (fn) => timers.push(fn)
      });
      updater.run();
      await settle(updater, "done");
      updater.watchIdle();
      timers[0]();
      assert.equal(exited, 0, "asked nothing yet, but started less than a minute ago");
    });
    globalThis.tizen.application.getAppInfo = () => {
      throw new Error("NotFoundError");
    };
    await withPlan(basePlan, async (paths) => {
      const updater = createUpdater({ sdb: fakeSdb(), paths, now: () => 1000 });
      updater.run();
      assert.equal(updater.state().errorCode, "PLAN_INVALID");
    });
  } finally {
    delete globalThis.tizen;
  }
});

test("a run while one is under way does nothing, and Retry before any plan was read is refused", () =>
  withPlan(basePlan, async (paths) => {
    const sdb = fakeSdb();
    const updater = makeUpdater({ sdb, paths, setTimeout: () => {} });
    assert.equal(call(updater, { url: "/retry?token=" + TOKEN, method: "POST" }).status, 403);
    assert.equal(call(updater, { url: undefined }).status, 404);
    updater.run();
    updater.run();
    await settle(updater, "done");
    assert.equal(sdb.commands.filter((command) => command.includes("vd_appinstall")).length, 1);
  }));
