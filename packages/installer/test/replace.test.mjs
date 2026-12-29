import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { atInstall, DONE, REFUSED, TV } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const { installedHere, markInstalled } = require("../build/engine/store.js");

/** The commands of the install: after the look at the TV's apps, and the TV asked again once the person chose. */
const installCommands = (seen) => {
  assert.deepEqual(seen.slice(0, 2), ["0 getduid", "0 vd_applist"]);
  return seen
    .slice(2)
    .filter((command) => command !== "0 was_execute TizenShelf.App" && command !== "0 getduid");
};

test("a TizenShelf from another certificate is asked about before the wait, then removed and replaced", async () => {
  const tv = { has: true, over: REFUSED };
  const { engine, sdbd, pushed } = await atInstall(tv);
  await engine.act({ type: "install" });
  assert.equal(engine.state().problem.code, "INSTALL_REFUSED_AUTHOR");
  assert.deepEqual(pushed, [], "nothing is signed or sent before the person agreed");
  await engine.act({ type: "replace" });
  sdbd.close();
  const staged = sdbd.seen.find((command) => command.startsWith("0 vd_appinstall TizenShelf "));
  assert.deepEqual(installCommands(sdbd.seen), [
    "0 vd_applist",
    staged,
    "0 vd_appuninstall TizenShelf",
    "0 vd_applist",
    staged
  ]);
  assert.equal(engine.state().step, "handoff");
});

test("a TV that takes the new one over the old one keeps it, with its settings", async () => {
  const { engine, sdbd } = await atInstall({ has: true });
  await engine.act({ type: "install" });
  await engine.act({ type: "replace" });
  sdbd.close();
  assert.equal(engine.state().step, "handoff");
  assert.ok(!sdbd.seen.includes("0 vd_appuninstall TizenShelf"));
});

test("nothing is removed when the new one cannot be sent, has no room or is refused for itself", async () => {
  const cases = [
    ["INSTALL_STAGING_FAILED", "download failed[16]\n"],
    ["INSTALL_REFUSED_CERT", "install failed[118, -3]\n"],
    ["INSTALL_REFUSED_PLATFORM", "install failed[118019]\n"],
    ["SDB_CLOSED", REFUSED, 1],
    ["SDB_CLOSED", REFUSED, 2]
  ];
  for (const [code, over, lostAt] of cases) {
    const tv = { has: true, over };
    let sent = 0;
    const { engine, sdbd } = await atInstall(tv, {
      sdbPush: (data) =>
        data.length && ++sent === lostAt
          ? Promise.reject(Object.assign(new Error("closed"), { code: "SDB_CLOSED" }))
          : Promise.resolve()
    });
    await engine.act({ type: "install" });
    await engine.act({ type: "replace" });
    sdbd.close();
    assert.equal(engine.state().problem.code, code);
    assert.equal(tv.has, true, "the old TizenShelf is still on the TV");
  }
});

test("the new one is on the TV again before the old one goes", async () => {
  // A TV may delete the file of an install that it refused.
  const log = [];
  const tv = { has: true, over: REFUSED };
  const set = await atInstall(tv, {
    sdbPush: (data) => Promise.resolve(log.push(data.length ? "send" : "empty")),
    packageCommand: (text, options) => {
      log.push(text.split(" ")[1]);
      return set.sdbd.deps.packageCommand(text, options);
    }
  });
  const { engine, sdbd } = set;
  await engine.act({ type: "install" });
  await engine.act({ type: "replace" });
  sdbd.close();
  assert.deepEqual(log.slice(0, 6), [
    "send",
    "vd_appinstall",
    "send",
    "vd_appuninstall",
    "vd_appinstall",
    "empty"
  ]);
});

test("a TV without TizenShelf installs at once", async () => {
  const { engine, sdbd } = await atInstall({ has: false });
  await engine.act({ type: "install" });
  sdbd.close();
  assert.equal(engine.state().step, "handoff");
  assert.equal(installCommands(sdbd.seen)[0], "0 vd_applist");
});

test("the copy this certificate installed is not offered for removal", async () => {
  const { engine, sdbd, deps } = await atInstall({ has: true });
  markInstalled(deps.dir, TV.ip);
  await engine.act({ type: "install" });
  sdbd.close();
  assert.equal(engine.state().step, "handoff");
  assert.ok(!installCommands(sdbd.seen).includes("0 vd_applist"));
});

test("a refusal the list did not foresee offers the same removal", async () => {
  const tv = { has: false, install: REFUSED };
  const { engine, sdbd } = await atInstall(tv);
  await engine.act({ type: "install" });
  assert.equal(engine.state().problem.code, "INSTALL_REFUSED_AUTHOR");
  Object.assign(tv, { has: true, over: REFUSED, install: DONE });
  await engine.act({ type: "replace" });
  sdbd.close();
  assert.ok(sdbd.seen.includes("0 vd_appuninstall TizenShelf"));
  assert.equal(engine.state().step, "handoff");
});

test("a refusal without a reason offers the removal where TizenShelf is on the TV", async () => {
  // Tizen 4.0 and 3.0; the copy there is taken for this installer's own, so nothing was asked before.
  for (const line of ["install failed[118012]\n", "app_id[TizenShelf] install failed[118]\n"]) {
    const tv = { has: true, over: line };
    const { engine, sdbd, deps } = await atInstall(tv);
    markInstalled(deps.dir, TV.ip);
    await engine.act({ type: "install" });
    assert.equal(engine.state().problem.code, "INSTALL_REFUSED_AUTHOR", line);
    await engine.act({ type: "replace" });
    sdbd.close();
    assert.ok(sdbd.seen.includes("0 vd_appuninstall TizenShelf"));
    assert.equal(engine.state().step, "handoff");
  }
});

test("other refusals keep their own words", async () => {
  const cases = [
    [true, "install failed[118, -12], reason: Check certificate error\n", "INSTALL_REFUSED_CERT"],
    [true, "install failed[118, -4]\n", "INSTALL_FAILED"],
    [false, "install failed[118]\n", "INSTALL_FAILED"],
    [false, "install failed[118012]\n", "INSTALL_REFUSED_CERT"]
  ];
  for (const [has, install, code] of cases) {
    const { engine, sdbd, deps } = await atInstall({ has, install });
    markInstalled(deps.dir, TV.ip);
    await engine.act({ type: "install" });
    sdbd.close();
    assert.equal(engine.state().problem.code, code, install);
  }
});

test("a TV that says it removed it but still lists it is not taken at its word", async () => {
  const { engine, sdbd } = await atInstall({ has: true, keeps: true, over: REFUSED });
  await engine.act({ type: "install" });
  await engine.act({ type: "replace" });
  sdbd.close();
  assert.equal(engine.state().step, "install");
  assert.equal(engine.state().problem.code, "REMOVE_FAILED");
});

test("a removal that fails because the app is gone goes on with the install", async () => {
  // As Tizen 3.0 answers for an app that is not there.
  const { engine, sdbd } = await atInstall({
    has: true,
    over: REFUSED,
    uninstall: "app_id[TizenShelf] uninstall failed[132]\n"
  });
  await engine.act({ type: "install" });
  await engine.act({ type: "replace" });
  sdbd.close();
  assert.equal(engine.state().step, "handoff");
});

test("a TV that goes silent after the removal has not said that the old one is gone", async () => {
  const { engine, sdbd, deps } = await atInstall({ has: true, over: REFUSED });
  await engine.act({ type: "install" });
  deps.sdbShell = () => Promise.reject(new Error("silent"));
  await engine.act({ type: "replace" });
  sdbd.close();
  assert.equal(engine.state().step, "install");
  assert.equal(engine.state().problem.code, "SDB_UNREACHABLE");
});

test("a certificate that the TV refused is not said to be the one that installed the store", async () => {
  const { engine, sdbd, deps } = await atInstall({ has: true, over: REFUSED });
  markInstalled(deps.dir, TV.ip);
  await engine.act({ type: "install" });
  sdbd.close();
  assert.equal(engine.state().problem.code, "INSTALL_REFUSED_AUTHOR");
  assert.equal(installedHere(deps.dir, TV.ip), false);
});

test("a disk that takes no note of the install does not stop it", async () => {
  const { engine, sdbd, deps } = await atInstall({ has: false });
  const [dir] = fs.readdirSync(deps.dir);
  fs.mkdirSync(path.join(deps.dir, dir, "installed"));
  await engine.act({ type: "install" });
  sdbd.close();
  assert.equal(engine.state().step, "handoff");
});

test("removal is never run without the question first", async () => {
  const { engine, sdbd } = await atInstall({ has: false });
  await engine.act({ type: "replace" });
  sdbd.close();
  assert.ok(!sdbd.seen.some((command) => command.includes("vd_appuninstall")));
  assert.equal(engine.state().step, "install");
});

test("trying the last step again installs a store that the TV lost, and only then", async () => {
  const tv = {};
  const { engine, sdbd } = await atInstall(tv);
  const installs = () => sdbd.seen.filter((one) => one.startsWith("0 vd_appinstall")).length;
  await engine.act({ type: "install" });
  assert.deepEqual([engine.state().step, installs()], ["handoff", 1]);
  tv.has = true;
  await engine.act({ type: "handoff" });
  assert.deepEqual([engine.state().step, installs()], ["handoff", 1]);
  tv.has = false;
  await engine.act({ type: "handoff" });
  assert.deepEqual([engine.state().step, installs()], ["handoff", 2]);
  sdbd.close();
});
