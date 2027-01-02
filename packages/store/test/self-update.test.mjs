import assert from "node:assert/strict";
import crypto from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import path from "node:path";
import test from "node:test";
import { buildWidget } from "../scripts/build-widget.mjs";
import { fakeCatalog, NOW, tempDir, testIdentity } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const core = require("@tizenshelf/core");
const { createSelfUpdate } = require("../build/service/self-update.js");
const { validPlan, signedBy } = require("../build/helper/service.js");

const outDir = tempDir("os-self-build-");
const { stage: widgetStage } = await buildWidget({ outDir, env: {} });
const helperDir = path.join(widgetStage, "helper");

// The store's own release: an unsigned widget of package TizenShelf.
function storeRelease(version, packageId = "TizenShelf") {
  const config = core.configXml.buildConfigXml({
    packageId,
    appName: "TizenShelf",
    version,
    widgetId: "https://tizenshelf.github.io/tizenshelf",
    contentSrc: "index.html",
    icon: "icon.png",
    privileges: ["http://tizen.org/privilege/internet"],
    accessOrigins: ["*"],
    allowNavigation: []
  });
  const data = core.zip.writeZip([
    { name: "config.xml", data: Buffer.from(config) },
    { name: "index.html", data: Buffer.from("<html></html>") },
    { name: "icon.png", data: Buffer.from([1, 2, 3]) }
  ]);
  const entry = core.validateEntry({
    id: "tizenshelf",
    name: "TizenShelf",
    summary: "The store.",
    category: "tools",
    kind: "wgt",
    source: {
      type: "github-release",
      repo: "tizenshelf/tizenshelf",
      ownerId: 1,
      tag: "v" + version,
      asset: "o.zip"
    },
    artifact: {
      url: "https://example.invalid/o.zip",
      sha256: crypto.createHash("sha256").update(data).digest("hex"),
      size: data.length
    },
    author: { name: "A", confirmed: true },
    badge: "reviewed",
    privileges: [],
    hosts: [],
    minTizen: "5.5",
    debugStart: false,
    rollout: { approvedBy: "human", mergedAt: "2026-12-01T00:00:00Z" }
  });
  return { entry, data };
}

function setup({
  identity = testIdentity(),
  release = storeRelease("1.2.3"),
  results = {},
  ownVersion = "1.2.2",
  updaterPort = 1,
  inFront = () => false
} = {}) {
  const dir = tempDir("os-self-");
  const stageDir = path.join(dir, "sdk_tools");
  const commands = [];
  const logs = [];
  const staged = {};
  const stagedFiles = [];
  const pendingFile = path.join(dir, "pending.json");
  const resultFile = path.join(dir, "result.json");
  const planFile = path.join(dir, "plan.json");
  const helperFile = path.join(dir, "helper.json");
  const installed = new Set();
  const catalog = fakeCatalog(release);
  const deps = {
    catalog,
    identity: () => identity,
    sdb: {
      packageCommand: async (command) => {
        commands.push(command);
        const [, verb, packageId, file] = command.split(" ");
        if (verb === "vd_appinstall") staged[packageId] = readFileSync(file);
        if (verb === "vd_appinstall") stagedFiles.push(file);
        const result = results[verb] ?? {
          ok: true,
          code: null,
          line: "",
          output: "",
          accepted: true
        };
        const answer = typeof result === "function" ? result() : result;
        if (verb === "vd_appinstall" && answer.ok) installed.add(packageId + ".App");
        if (verb === "vd_appuninstall") installed.delete(packageId + ".App");
        return answer;
      }
    },
    stageDir,
    helperDir,
    ownVersion,
    language: () => "pt-BR",
    now: () => NOW,
    resultFile,
    pendingFile,
    helperFile,
    updaterPort,
    installed: async (appId) => installed.has(appId),
    storeInFront: () => inFront(),
    log: (event, detail) => logs.push([event, detail])
  };
  const selfUpdate = createSelfUpdate(deps);
  const events = [];
  const run = (kind = "update", reason = "user") =>
    selfUpdate.run({ kind, entryId: "tizenshelf", reason }, (event) => events.push(event.step));
  return {
    dir,
    deps,
    catalog,
    stageDir,
    commands,
    staged,
    stagedFiles,
    selfUpdate,
    run,
    events,
    resultFile,
    pendingFile,
    planFile,
    helperFile,
    installed,
    logs
  };
}

const planOf = (s) => JSON.parse(readFileSync(s.planFile, "utf8"));
const signatureOf = (s) => readFileSync(path.join(path.dirname(s.planFile), "plan.sig"), "utf8");

const names = (archive) => core.zip.readZip(archive).map((entry) => entry.name);
const text = (archive, name) =>
  core.zip
    .inflateEntry(core.zip.readZip(archive).find((entry) => entry.name === name))
    .toString("utf8");

test("the store signs its update, installs its helper, writes the signed plan and starts it", async () => {
  const s = setup();
  const result = await s.run();
  assert.deepEqual(result, { entryId: "tizenshelf", kind: "update", ok: true });
  assert.deepEqual(
    s.events.filter((step, i) => step !== "download" || s.events[i - 1] !== "download"),
    ["download", "verify", "sign", "install", "install"]
  );
  assert.ok(s.events.filter((step) => step === "download").length > 10, "the bar moves");
  assert.deepEqual(s.commands, [
    "0 vd_appinstall TizenShlfU " + s.stagedFiles[0],
    "0 was_execute TizenShlfU.App"
  ]);
  const helper = s.staged.TizenShlfU;
  for (const name of [
    "config.xml",
    "index.html",
    "page.js",
    "wrt.js",
    "updater.js",
    "overpass.woff2",
    "icon.png",
    "service/service.js",
    "service/keys.json",
    "signature1.xml",
    "author-signature.xml"
  ]) {
    assert.ok(names(helper).includes(name), name + " is in the helper");
  }
  const config = core.configXml.readConfigXml(text(helper, "config.xml"));
  assert.equal(config.packageId, "TizenShlfU");
  assert.match(text(helper, "config.xml"), /<tizen:service id="TizenShlfU\.Svc"/);
  assert.match(text(helper, "config.xml"), /<tizen:content src="service\/service\.js"\/>/);
  // The TV lets the page reach its service's port only through an access rule.
  assert.match(text(helper, "config.xml"), /<access origin="\*" subdomains="true"\/>/);
  // It stays out of the TV's app list, and keeps its record in its own private folder.
  assert.match(text(helper, "config.xml"), /<tizen:setting [^>]*nodisplay="true"/);
  assert.match(text(helper, "config.xml"), /privilege\/filesystem\.write"/);
  assert.ok(!names(helper).includes("service/plan.json"), "no plan is built in");
  // Its page speaks the store's language.
  assert.match(text(helper, "page.js"), /var LANGUAGE = "pt-BR";/);
  // No inline script anywhere in the page.
  assert.doesNotMatch(text(helper, "index.html"), /<script(?![^>]*\ssrc=)[^>]*>/);
  const keys = JSON.parse(text(helper, "service/keys.json"));
  assert.match(text(helper, "page.js"), new RegExp('var TOKEN = "' + keys.token + '";'));
  // The plan, in the shared folder, is signed with the key of the certificate the helper carries.
  const plan = planOf(s);
  assert.ok(signedBy(keys.certificate, readFileSync(s.planFile, "utf8"), signatureOf(s)));
  assert.ok(validPlan(plan, { staging: s.stageDir }), "the helper accepts the plan");
  assert.equal(plan.version, "1.2.3");
  assert.equal(plan.packageId, "TizenShelf");
  assert.deepEqual([plan.createdAt, plan.expires], [NOW.getTime(), NOW.getTime() + 600000]);
  // The staged update is the signed package, and the plan pins its hash.
  const update = readFileSync(plan.stagedPath);
  assert.equal(core.hash.sha256Hex(update), plan.stagedSha256);
  assert.ok(
    names(update).includes("signature1.xml") && names(update).includes("author-signature.xml")
  );
  assert.equal(core.configXml.readConfigXml(text(update, "config.xml")).version, "1.2.3");
  assert.equal(path.dirname(plan.stagedPath), s.stageDir);
  // Random names, and the helper's file is gone as soon as it was installed; the update waits for the helper.
  assert.match(path.basename(plan.stagedPath), /^[0-9a-f]{32}\.wgt$/);
  assert.match(path.basename(s.stagedFiles[0]), /^[0-9a-f]{32}\.wgt$/);
  assert.notEqual(plan.stagedPath, s.stagedFiles[0]);
  assert.deepEqual(
    readdirSync(s.stageDir).sort(),
    [path.basename(plan.stagedPath), path.basename(plan.previousPath)].sort()
  );
  // Beside it the store as it is installed, signed again, for the helper to put back.
  const previous = readFileSync(plan.previousPath);
  const installed = readFileSync(path.join(widgetStage, "config.xml"), "utf8");
  assert.equal(core.hash.sha256Hex(previous), plan.previousSha256);
  assert.equal(text(previous, "config.xml"), installed);
  assert.equal(plan.previousVersion, core.configXml.readConfigXml(installed).version);
  assert.ok(
    names(previous).includes("helper/service.js") && names(previous).includes("signature1.xml")
  );
  assert.deepEqual(JSON.parse(readFileSync(s.pendingFile, "utf8")), {
    planId: plan.planId,
    version: "1.2.3",
    entryVersion: "v1.2.3",
    stagedPath: plan.stagedPath,
    previousPath: plan.previousPath
  });
});

test("the packaged helper service runs the plan the store wrote, on its own", async () => {
  const s = setup();
  await s.run();
  const dir = tempDir("os-helper-pkg-");
  for (const entry of core.zip.readZip(s.staged.TizenShlfU)) {
    if (entry.name.startsWith("service/")) {
      mkdirSync(path.dirname(path.join(dir, entry.name)), { recursive: true });
      writeFileSync(path.join(dir, entry.name), core.zip.inflateEntry(entry));
    }
  }
  const packaged = require(path.join(dir, "service", "service.js"));
  assert.equal(typeof packaged.onStart, "function");
  const commands = [];
  const later = [];
  const updater = packaged.createUpdater({
    paths: {
      keys: path.join(dir, "service", "keys.json"),
      plan: s.planFile,
      signature: path.join(path.dirname(s.planFile), "plan.sig"),
      last: path.join(dir, "data", "last-plan.json"),
      dir: path.join(dir, "share"),
      result: path.join(dir, "share", "result.json"),
      staging: s.stageDir
    },
    storeVersion: () => planOf(s).previousVersion,
    sdb: {
      packageCommand: async (command) => {
        commands.push(command);
        return { ok: true, code: null };
      }
    },
    setTimeout: (fn) => later.push(fn),
    now: () => NOW.getTime() + 5
  });
  const plan = planOf(s);
  updater.run();
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(commands, [
    "0 vd_appinstall TizenShelf " + path.join(dir, "data", "update.wgt"),
    "0 was_execute TizenShelf.App"
  ]);
  assert.ok(plan.stagedPath);
  assert.equal(JSON.parse(readFileSync(path.join(dir, "share", "result.json"), "utf8")).ok, true);
});

test("with its helper ready an update only starts it; a new store or certificate installs it again", async () => {
  const s = setup();
  await s.run();
  const count = s.commands.length;
  await s.run();
  assert.deepEqual(s.commands.slice(count), ["0 was_execute TizenShlfU.App"]);
  // Removed meanwhile: installed again.
  s.installed.clear();
  await s.run();
  assert.equal(s.commands.at(-2).split(" ").slice(0, 3).join(" "), "0 vd_appinstall TizenShlfU");
  // Built from other files (another store) or for another certificate: installed again.
  writeFileSync(s.helperFile, JSON.stringify({ key: "another store" }));
  rmSync(s.pendingFile);
  const before = s.commands.length;
  await s.selfUpdate.prepare();
  assert.match(s.commands[before], /^0 vd_appinstall TizenShlfU /);
  await s.selfUpdate.prepare();
  assert.equal(s.commands.length, before + 1, "and only once");
});

test("a helper the TV will not replace is removed and installed again; its version only rises", async () => {
  // Another author after a certificate renewal, or a higher version an older store left.
  for (const code of ["INSTALL_REFUSED_AUTHOR", "INSTALL_FAILED"]) {
    let refusals = 1;
    const s = setup({
      results: {
        vd_appinstall: () =>
          refusals-- > 0
            ? { ok: false, code, line: "no" }
            : { ok: true, code: null, line: "", output: "", accepted: true }
      }
    });
    s.installed.add("TizenShlfU.App");
    assert.equal((await s.run()).ok, true, code);
    assert.deepEqual(
      s.commands.map((command) => command.split(" ").slice(0, 3).join(" ")),
      [
        "0 vd_appinstall TizenShlfU",
        "0 vd_appuninstall TizenShlfU",
        "0 vd_appinstall TizenShlfU",
        "0 was_execute TizenShlfU.App"
      ],
      code
    );
    assert.deepEqual(readdirSync(s.stageDir).length, 2, "only the update and the way back");
  }
  // Not installed at all: the refusal is the answer, nothing is removed.
  const refused = setup({
    results: { vd_appinstall: { ok: false, code: "INSTALL_FAILED", line: "no" } }
  });
  assert.equal((await refused.run()).code, "INSTALL_FAILED");
  assert.ok(!refused.commands.some((command) => command.includes("vd_appuninstall")));
  // Each build counts up from the record, whatever the clock says, and starts again after the last.
  const s = setup();
  const version = () =>
    core.configXml.readConfigXml(text(s.staged.TizenShlfU, "config.xml")).version;
  await s.selfUpdate.prepare();
  assert.equal(version(), core.widgetVersionFor(1));
  writeFileSync(s.helperFile, JSON.stringify({ key: "old", counter: 300 }));
  await s.selfUpdate.prepare();
  assert.equal(version(), core.widgetVersionFor(301));
  assert.equal(JSON.parse(readFileSync(s.helperFile, "utf8")).counter, 301);
  writeFileSync(s.helperFile, JSON.stringify({ key: "old", counter: 65535 }));
  await s.selfUpdate.prepare();
  assert.equal(version(), core.widgetVersionFor(1));
});

test("a helper whose install was cut off is removed and installed again, whether the TV lists it or not", async () => {
  // The TV keeps the empty files of the first install under the next one, and answers that it is done.
  const verbs = (s) => s.commands.map((command) => command.split(" ")[1]);
  for (const listed of [false, true]) {
    const s = setup();
    writeFileSync(s.helperFile, JSON.stringify({ counter: 4 }));
    if (listed) s.installed.add("TizenShlfU.App");
    await s.selfUpdate.prepare();
    const clean = ["vd_appuninstall", "vd_appinstall"];
    assert.deepEqual(verbs(s), listed ? clean : ["vd_appinstall", ...clean]);
    assert.ok(s.installed.has("TizenShlfU.App"));
    await s.selfUpdate.prepare();
    assert.deepEqual(verbs(s).slice(-2), clean, "it is ready now");
    assert.equal(s.commands.length, listed ? 2 : 3);
  }
});

test("the helper installed after a start and the one an update needs are one install", async () => {
  const s = setup();
  await Promise.all([s.selfUpdate.prepare(), s.run()]);
  assert.equal(
    s.commands.filter((command) => / vd_appinstall TizenShlfU /.test(command)).length,
    1
  );
  // No certificate yet: nothing to build the helper with.
  const none = setup({ identity: null });
  await none.selfUpdate.prepare();
  assert.deepEqual(none.commands, []);
});

test("a plan waits for the older updater that the TV kept loaded, and an updater without one does not", async () => {
  const older = net.createServer();
  await new Promise((resolve) => older.listen(0, "127.0.0.1", resolve));
  const s = setup({ updaterPort: older.address().port });
  const asked = new Promise((resolve) => older.once("connection", resolve));
  const removal = s.run("remove");
  await asked;
  assert.equal(s.installed.has("TizenShlfU.App"), true);
  assert.equal(existsSync(s.planFile), false);
  // The store ends now: its next start does not take this updater for ready.
  assert.equal(JSON.parse(readFileSync(s.helperFile, "utf8")).key, undefined);
  older.close();
  assert.equal((await removal).ok, true);
  assert.equal(planOf(s).kind, "remove");
});

test("a stuck service process is ended, a working one is kept", async () => {
  const LAST_LOOK = 40 + 12;
  const ended = [];
  // an update whose updater's page covers the store after so many looks
  const start = async (name, inFront, version = "6.0") => {
    const tv = {};
    tv.lastLook = new Promise((resolve) => {
      const look = () => {
        tv.looks += 1;
        if (tv.looks === LAST_LOOK) resolve();
        return tv.looks <= inFront;
      };
      Object.assign(tv, { looks: 0 }, setup({ inFront: look }));
    });
    tv.end = new Promise((resolve) => (tv.deps.endHost = () => resolve(ended.push(name))));
    tv.deps.platformVersion = () => version;
    tv.deps.helperLookMs = 1;
    assert.equal((await tv.run()).ok, true);
    return tv;
  };
  const updater = net.createServer((socket) => socket.resume());
  await new Promise((resolve) => updater.listen(0, "127.0.0.1", resolve));

  const well = await start("the updater comes", 0);
  well.deps.updaterPort = updater.address().port;
  await start("a TV that does not get stuck", 0, "6.5");
  const lost = await start("the updater's page never comes", Infinity);
  await lost.lastLook;
  const stuck = await start("stuck", 40);
  await stuck.end;
  updater.close();
  assert.deepEqual(ended, ["stuck"]);
  assert.deepEqual([lost.looks, stuck.looks], [LAST_LOOK, LAST_LOOK]);
  assert.deepEqual(stuck.logs.at(-1), ["self-update-host-stuck", undefined]);
});

test("nothing is staged or started when the update cannot be trusted", async () => {
  const none = setup({ identity: null });
  assert.equal((await none.run()).code, "NO_IDENTITY");
  assert.deepEqual(none.commands, []);
  assert.equal(existsSync(none.stageDir), false);

  const other = setup({ release: storeRelease("1.2.3", "OtherApp01") });
  assert.equal((await other.run()).code, "SELF_UPDATE_INVALID");
  assert.deepEqual(other.commands, []);

  const flipped = storeRelease("1.2.3");
  const bad = setup({
    release: { entry: flipped.entry, data: Buffer.concat([flipped.data, Buffer.from("x")]) }
  });
  assert.equal((await bad.run()).code, "HASH_MISMATCH");
  assert.deepEqual(bad.commands, []);

  // The helper would refuse a plan for the installed version or an older one.
  for (const ownVersion of ["1.2.3", "1.3.0"]) {
    const same = setup({ ownVersion });
    assert.equal((await same.run()).code, "SELF_UPDATE_NOT_NEWER");
    assert.deepEqual(same.commands, []);
  }

  const install = setup();
  assert.equal((await install.run("install")).code, "UNSUPPORTED");
  const missing = createSelfUpdate({
    catalog: fakeCatalog(),
    identity: () => testIdentity(),
    sdb: { packageCommand: async () => assert.fail("no command") },
    stageDir: tempDir(),
    helperDir,
    ownVersion: "1.2.2",
    now: () => NOW,
    pendingFile: path.join(tempDir(), "pending.json"),
    helperFile: path.join(tempDir(), "helper.json"),
    installed: async () => false
  });
  assert.equal(
    (await missing.run({ kind: "update", entryId: "tizenshelf", reason: "user" }, () => {})).code,
    "UNKNOWN_ENTRY"
  );
});

test("an update that nobody asked for does not open once the person left the store", async () => {
  const s = setup();
  const result = await s.run("update", "quiet-hours");
  assert.equal(result.code, "BUSY_APP_RUNNING");
  assert.ok(!s.commands.some((command) => command.includes("was_execute")));
  assert.equal(existsSync(s.planFile), false);
  assert.deepEqual(readdirSync(s.stageDir), []);
  assert.equal((await setup({ inFront: () => true }).run("update", "quiet-hours")).ok, true);
});

test("a TV that refuses the helper is reported with its code", async () => {
  const s = setup({
    results: { vd_appinstall: { ok: false, code: "INSTALL_REFUSED_CERT", line: "no" } }
  });
  const result = await s.run();
  assert.equal(result.ok, false);
  assert.equal(result.code, "INSTALL_REFUSED_CERT");
  assert.deepEqual(s.commands.length, 1);
});

test("a refused helper install leaves nothing staged", async () => {
  const s = setup({
    results: { vd_appinstall: { ok: false, code: "INSTALL_REFUSED_CERT", line: "no" } }
  });
  assert.equal((await s.run()).ok, false);
  assert.deepEqual(readdirSync(s.stageDir), []);
});

test("only the result of the update this store launched is believed", async () => {
  const s = setup();
  assert.equal(s.selfUpdate.collectResult(), null);
  await s.run();
  const pending = JSON.parse(readFileSync(s.pendingFile, "utf8"));
  const planAt = Number(pending.planId.split("-")[0]);
  const result = {
    planId: pending.planId,
    version: "1.2.3",
    ok: true,
    code: null,
    startedAt: planAt + 2000,
    installAt: "soon",
    at: planAt + 6000,
    pageAt: planAt + 1000,
    moduleAt: planAt + 1500,
    answeredAt: planAt + 2100,
    tried: "launch." + (planAt + 1100) + ",wrt.x,<b>.1",
    installFrom: "private"
  };
  writeFileSync(s.resultFile, JSON.stringify(result));
  assert.deepEqual(s.selfUpdate.collectResult(), {
    ok: true,
    code: null,
    version: "1.2.3",
    planId: pending.planId,
    entryVersion: "v1.2.3"
  });
  // the helper's times, after the plan; what is not a time is -1
  assert.deepEqual(s.logs.at(-1), ["self-update-from", "private"]);
  assert.deepEqual(s.logs.at(-2), [
    "self-update-times",
    "2000 -1 6000 1000 1500 2100 launch:1100 ? ?"
  ]);
  assert.equal(existsSync(s.resultFile), false);
  assert.equal(s.selfUpdate.underWay(), false, "the plan is over");
  writeFileSync(s.resultFile, JSON.stringify(result));
  assert.equal(s.selfUpdate.collectResult(), null, "its result is used up");
});

test("a store that started too late and was put back leaves the plan to the one before it", async () => {
  const s = setup();
  await s.run();
  const { planId } = JSON.parse(readFileSync(s.pendingFile, "utf8"));
  const result = { planId, version: "1.2.3", ok: true, code: null };
  const newer = createSelfUpdate({ ...s.deps, ownVersion: "1.2.3" });
  writeFileSync(s.resultFile, JSON.stringify(result));
  assert.equal(newer.collectResult().ok, true);
  const back = JSON.stringify({ ...result, ok: false, code: "UPDATE_ROLLED_BACK" });
  writeFileSync(s.resultFile, back);
  assert.equal(newer.collectResult(), null, "the new store runs: it was not put back");
  writeFileSync(s.resultFile, back);
  const told = s.selfUpdate.collectResult();
  assert.deepEqual([told.code, told.entryVersion], ["UPDATE_ROLLED_BACK", "v1.2.3"]);
  assert.equal(existsSync(s.pendingFile), false);
});

test("a result nobody asked for is ignored, logged and deleted", async () => {
  const s = setup();
  await s.run();
  const pending = JSON.parse(readFileSync(s.pendingFile, "utf8"));
  for (const forged of [
    { planId: "x", version: "9.9.9", ok: true },
    { planId: pending.planId, version: "9.9.9", ok: true },
    { planId: pending.planId, version: "1.2.3", ok: "yes" },
    { planId: "../../x", version: "1.2.3", ok: true }
  ]) {
    writeFileSync(s.resultFile, JSON.stringify(forged));
    assert.equal(s.selfUpdate.collectResult(), null, JSON.stringify(forged));
    assert.equal(existsSync(s.resultFile), false);
  }
  assert.ok(s.logs.some(([event]) => event === "self-update-result-ignored"));
  // The pending record is still there for the real result.
  assert.equal(existsSync(s.pendingFile), true);
  writeFileSync(s.resultFile, "not json");
  assert.equal(s.selfUpdate.collectResult(), null);
  // A result with nothing pending is not believed either.
  const idle = setup();
  writeFileSync(idle.resultFile, JSON.stringify({ planId: "a", version: "1.2.3", ok: true }));
  assert.equal(idle.selfUpdate.collectResult(), null);
});

test("a link, a FIFO or a huge file in place of the result never hangs or crashes the start", () => {
  const s = setup();
  symlinkSync("/dev/zero", s.resultFile);
  assert.equal(s.selfUpdate.collectResult(), null);
  assert.equal(existsSync(s.resultFile), false);
  require("node:child_process").execFileSync("mkfifo", [s.resultFile]);
  assert.equal(s.selfUpdate.collectResult(), null);
  assert.equal(existsSync(s.resultFile), false);
  writeFileSync(s.resultFile, " ".repeat(10000));
  assert.equal(s.selfUpdate.collectResult(), null);
});

test("an answer to was_execute that the TV cut short still hands the update off, and keeps the staged update", async () => {
  // The helper coming to the front pauses this service: sdbd took the command, the answer never came.
  for (const answer of [
    { ok: false, code: "SDB_CLOSED", line: "closed", output: "", accepted: true },
    {
      ok: false,
      code: "INSTALL_FAILED",
      line: "no result from the TV",
      output: "launch app",
      accepted: true
    }
  ]) {
    const s = setup({ results: { was_execute: answer } });
    assert.deepEqual(await s.run(), { entryId: "tizenshelf", kind: "update", ok: true });
    const plan = planOf(s);
    assert.equal(existsSync(plan.stagedPath), true, "the helper owns the staged update now");
  }
});

test("a launch the TV reported as failed, or never took, fails the update and removes the staged update", async () => {
  for (const answer of [
    {
      ok: false,
      code: "INSTALL_FAILED",
      line: "launch failed",
      output: "launch failed",
      accepted: true
    },
    { ok: false, code: "SDB_CONNECT", line: "refused", output: "", accepted: false }
  ]) {
    const s = setup({ results: { was_execute: answer } });
    const result = await s.run();
    assert.equal(result.ok, false);
    assert.deepEqual(readdirSync(s.stageDir), [], "nothing is left staged");
  }
});

test("an expired catalog does not update the store either", async () => {
  const s = setup();
  s.catalog.expired = true;
  assert.equal((await s.run()).code, "CATALOG_EXPIRED");
  assert.deepEqual(s.commands, []);
});

test("a TV that refuses without saying why, or a launch failure without a line, gets the generic code and text", async () => {
  const refused = setup({ results: { vd_appinstall: { ok: false, code: null, line: "" } } });
  assert.deepEqual(await refused.run(), {
    entryId: "tizenshelf",
    kind: "update",
    ok: false,
    code: "INSTALL_FAILED",
    message: "The TV refused"
  });
  const silent = setup({
    results: { was_execute: { ok: false, code: null, line: "", output: "", accepted: false } }
  });
  assert.deepEqual(await silent.run(), {
    entryId: "tizenshelf",
    kind: "update",
    ok: false,
    code: "LAUNCH_FAILED",
    message: "The TV did not start the updater"
  });
});

test("an update without config.xml or with a second manifest, a helper that cannot be built, or sdb failing oddly stages and starts nothing", async () => {
  const release = storeRelease("1.2.3");
  const files = core.zip.readZip(release.data);
  const updateOf = (items) => {
    const data = core.zip.writeZip(items);
    const sha256 = crypto.createHash("sha256").update(data).digest("hex");
    const artifact = { ...release.entry.artifact, sha256, size: data.length };
    return setup({ release: { entry: { ...release.entry, artifact }, data } });
  };
  const second = updateOf([...files, { name: "delta_info.xml", data: Buffer.from("<delta/>") }]);
  assert.match((await second.run()).message, /second manifest/);
  assert.deepEqual(second.commands, []);

  const bare = updateOf(files.filter((item) => item.name !== "config.xml"));
  const result = await bare.run();
  assert.equal(result.code, "SELF_UPDATE_INVALID");
  assert.match(result.message, /no config.xml/);
  assert.deepEqual(bare.commands, []);

  // The widget's helper folder is missing: the update staged so far is removed again.
  const dir = tempDir("os-self-");
  const stageDir = path.join(dir, "sdk_tools");
  const broken = createSelfUpdate({
    catalog: fakeCatalog(storeRelease("1.2.3")),
    identity: () => testIdentity(),
    sdb: { packageCommand: async () => assert.fail("no command") },
    stageDir,
    helperDir: path.join(dir, "no-helper"),
    ownVersion: "1.2.2",
    now: () => NOW,
    pendingFile: path.join(dir, "pending.json"),
    helperFile: path.join(tempDir(), "helper.json"),
    installed: async () => false
  });
  const job = { kind: "update", entryId: "tizenshelf", reason: "user" };
  assert.equal((await broken.run(job, () => {})).ok, false);
  assert.deepEqual(readdirSync(stageDir), []);

  const odd = createSelfUpdate({
    catalog: fakeCatalog(storeRelease("1.2.3")),
    identity: () => testIdentity(),
    sdb: { packageCommand: () => Promise.reject("sdbd went away") },
    stageDir: path.join(dir, "odd"),
    helperDir,
    ownVersion: "1.2.2",
    now: () => NOW,
    pendingFile: path.join(dir, "pending.json"),
    helperFile: path.join(tempDir(), "helper.json"),
    installed: async () => false
  });
  assert.deepEqual(await odd.run(job, () => {}), {
    entryId: "tizenshelf",
    kind: "update",
    ok: false,
    code: "INSTALL_FAILED",
    message: "The update failed"
  });
  assert.deepEqual(readdirSync(path.join(dir, "odd")), []);
});

test("a failed update's code is passed on, and a result whose files cannot be deleted is still read once", async () => {
  const s = setup();
  await s.run();
  const pending = JSON.parse(readFileSync(s.pendingFile, "utf8"));
  writeFileSync(
    s.resultFile,
    JSON.stringify({ planId: pending.planId, version: "1.2.3", ok: false, code: "INSTALL_REFUSED" })
  );
  chmodSync(s.dir, 0o555);
  try {
    assert.deepEqual(s.selfUpdate.collectResult(), {
      ok: false,
      code: "INSTALL_REFUSED",
      version: "1.2.3",
      planId: pending.planId,
      entryVersion: "v1.2.3"
    });
  } finally {
    chmodSync(s.dir, 0o755);
  }
});

test("a store without a log ignores a bad result quietly", () => {
  const dir = tempDir("os-self-");
  const resultFile = path.join(dir, "result.json");
  const quiet = createSelfUpdate({
    catalog: fakeCatalog(),
    identity: () => null,
    sdb: { packageCommand: async () => assert.fail("no command") },
    stageDir: dir,
    helperDir,
    ownVersion: "1.2.2",
    now: () => NOW,
    resultFile,
    pendingFile: path.join(dir, "pending.json"),
    helperFile: path.join(tempDir(), "helper.json"),
    installed: async () => false
  });
  writeFileSync(resultFile, "not json");
  assert.equal(quiet.collectResult(), null);
  writeFileSync(resultFile, JSON.stringify({ planId: "a", version: "1.2.3", ok: true }));
  assert.equal(quiet.collectResult(), null);
  assert.equal(existsSync(resultFile), false);
});

test("after a failed update the staged packages go and the helper stays for the next one", async () => {
  const s = setup();
  await s.run();
  const pending = JSON.parse(readFileSync(s.pendingFile, "utf8"));
  assert.ok(existsSync(pending.stagedPath));
  writeFileSync(
    s.resultFile,
    JSON.stringify({ planId: pending.planId, version: "1.2.3", ok: false, code: "SDB_TIMEOUT" })
  );
  assert.equal(s.selfUpdate.collectResult().code, "SDB_TIMEOUT");
  assert.equal(existsSync(pending.stagedPath) || existsSync(pending.previousPath), false);
  const count = s.commands.length;
  await s.selfUpdate.prepare();
  assert.equal(s.commands.length, count, "the helper is ready: nothing to do");
  assert.ok(s.installed.has("TizenShlfU.App"));
});

test("a plan still under way is left alone; one abandoned for an hour is cleaned up", async () => {
  const s = setup();
  await s.run();
  const pending = JSON.parse(readFileSync(s.pendingFile, "utf8"));
  const count = s.commands.length;
  await s.selfUpdate.prepare();
  assert.equal(s.commands.length, count, "the helper may still be installing");
  assert.ok(existsSync(pending.stagedPath));
  // An hour later, still no result: the helper never ran or died.
  writeFileSync(
    s.pendingFile,
    JSON.stringify({ ...pending, planId: String(NOW.getTime() - 61 * 60 * 1000) + "-00" })
  );
  await s.selfUpdate.prepare();
  assert.equal(existsSync(pending.stagedPath), false);
  assert.equal(existsSync(s.pendingFile), false);
  assert.equal(s.commands[count], "0 vd_appuninstall TizenShlfU", "it is not taken for ready");
  assert.match(s.commands.at(-1), /^0 vd_appinstall TizenShlfU /);
});

test("a plan that names a file outside the staging folder, or no plan at all, deletes nothing of it", async () => {
  const s = setup();
  const outside = path.join(s.dir, "keep.wgt");
  writeFileSync(outside, "x");
  const odd = path.join(s.stageDir, "not-random.wgt");
  mkdirSync(s.stageDir, { recursive: true });
  writeFileSync(odd, "x");
  for (const stagedPath of [outside, odd, 7]) {
    writeFileSync(s.pendingFile, JSON.stringify({ planId: "old", stagedPath }));
    await s.selfUpdate.prepare();
  }
  assert.ok(existsSync(outside) && existsSync(odd));
});

test("a helper that cannot be installed after a start fails the start's task only", async () => {
  const s = setup({
    results: { vd_appinstall: { ok: false, code: "INSTALL_REFUSED_CERT", line: "no" } }
  });
  await assert.rejects(s.selfUpdate.prepare(), { code: "INSTALL_REFUSED_CERT" });
  assert.equal(JSON.parse(readFileSync(s.helperFile, "utf8")).key, undefined, "not ready");
  assert.deepEqual(readdirSync(s.stageDir), []);
});

test("a result code that is not a plain code is read as no code", async () => {
  // The code reaches the health check's text: it is held to the shape of the store's own codes.
  for (const [code, read] of [
    ["SDB_TIMEOUT", "SDB_TIMEOUT"],
    ["<b>run me</b>", null],
    ["X".repeat(41), null],
    [7, null]
  ]) {
    const s = setup();
    await s.run();
    const pending = JSON.parse(readFileSync(s.pendingFile, "utf8"));
    writeFileSync(
      s.resultFile,
      JSON.stringify({ planId: pending.planId, version: "1.2.3", ok: false, code })
    );
    assert.equal(s.selfUpdate.collectResult().code, read);
  }
});

test("the store's removal hands a signed plan to the helper it has; nothing installs", async () => {
  const s = setup();
  await s.selfUpdate.prepare();
  const before = s.commands.length;
  assert.equal((await s.run("remove")).ok, true);
  assert.deepEqual(s.commands.slice(before), ["0 was_execute TizenShlfU.App"]);
  const plan = planOf(s);
  assert.deepEqual(
    [plan.kind, plan.packageId, plan.version, plan.expires - plan.createdAt],
    ["remove", "TizenShelf", "1.2.2", 10 * 60 * 1000]
  );
  const keys = JSON.parse(text(s.staged.TizenShlfU, "service/keys.json"));
  assert.ok(signedBy(keys.certificate, readFileSync(s.planFile, "utf8"), signatureOf(s)));
  assert.deepEqual(validPlan(plan, { staging: s.stageDir }), plan);
});

test("while a removal is pending the helper is not installed again", async () => {
  const s = setup();
  await s.selfUpdate.prepare();
  await s.run("remove");
  // the helper's language changed (or it went): prepare() would build and install it again
  s.installed.delete("TizenShlfU.App");
  const before = s.commands.length;
  await s.selfUpdate.prepare();
  assert.equal(s.commands.length, before);
  // a failed removal: its result is read once, and the store goes on as before
  const pending = JSON.parse(readFileSync(s.pendingFile, "utf8"));
  writeFileSync(
    s.resultFile,
    JSON.stringify({ planId: pending.planId, version: "1.2.2", ok: false, code: "INSTALL_FAILED" })
  );
  assert.equal(s.selfUpdate.collectResult(), null);
  assert.equal(existsSync(s.pendingFile), false);
});
