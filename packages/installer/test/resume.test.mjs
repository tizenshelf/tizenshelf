import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test, { mock } from "node:test";
import { fakeDeps, identityFile, TV } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const { createEngine } = require("../build/engine/index.js");
const { fromPlain, markInstalled, save, saveIdentity } = require("../build/engine/store.js");
const fs = require("node:fs");
const path = require("node:path");

// A second engine on the same folder, after the first one was closed, must be able to go on from every step.
async function through(overrides) {
  const deps = fakeDeps(overrides);
  const first = createEngine(deps);
  await first.act({ type: "scan" });
  await first.act({ type: "choose", ip: TV.ip });
  return { deps, first };
}

test("a resume at the Developer Mode step checks the TV again and goes on", async () => {
  const { deps, first } = await through({});
  first.stop();
  const second = createEngine(deps);
  assert.equal(second.state().step, "developer-mode");
  await second.act({ type: "check" });
  assert.equal(second.state().step, "sign-in");
  assert.equal(second.state().duid, "TESTDUID123");
});

test("a resume at the sign-in step can take Samsung's answer", async () => {
  const { deps, first } = await through({
    requestIdentity: () => Promise.resolve(identityFile)
  });
  await first.act({ type: "check" });
  assert.equal(first.state().step, "sign-in");
  first.stop();
  const second = createEngine(deps);
  await second.act({ type: "check" });
  assert.equal(second.state().step, "sign-in");
  await second.act({ type: "answer", text: '{"access_token":"t","userId":"u"}' });
  assert.equal(second.state().step, "install");
});

test("a resume at the install and handoff steps finds the certificate again and installs", async () => {
  const pushed = [];
  const { deps, first } = await through({
    requestIdentity: () => Promise.resolve(identityFile),
    sdbPush: (data, remote) => (pushed.push(remote), Promise.resolve())
  });
  await first.act({ type: "check" });
  await first.act({ type: "answer", text: '{"access_token":"t","userId":"u"}' });
  assert.equal(first.state().step, "install");
  first.stop();
  const second = createEngine(deps);
  await second.act({ type: "check" });
  assert.equal(second.state().step, "install");
  assert.ok(second.state().identity);
  // Installing works from the resumed state: it signs with the certificate that was kept encrypted.
  const signed = [];
  second.stop();
  const third = createEngine({
    ...deps,
    signWidget: (widget, identity) => (
      signed.push(identity.author.keyPem),
      Promise.resolve(Buffer.from("x"))
    ),
    handoffWaitMs: 50,
    packageCommand: () => Promise.resolve({ ok: true, code: null, line: "" })
  });
  await third.act({ type: "check" });
  await third.act({ type: "install" });
  assert.deepEqual(signed, [identityFile.author.key]);
  assert.equal(third.state().step, "handoff");
});

test("a certificate made for another TV that had this address is not used", async () => {
  const { step, engine } = await kept("OTHERDUID999");
  assert.equal(step, "sign-in");
  engine.stop();
  const own = await kept("TESTDUID123");
  assert.equal(own.step, "install");
  own.engine.stop();
});

/** An installer opened again at a TV, with a certificate that names `duid` kept for its address. */
async function kept(duid) {
  const deps = fakeDeps();
  const name = Buffer.from("URN:tizen:deviceid=" + duid);
  const leaf = Buffer.from(identityFile.distributor.chain[0], "base64");
  // Where Samsung's certificates have it: a subject alternative name.
  const named = Buffer.concat([leaf, Buffer.from([0x86, name.length]), name, Buffer.alloc(1)]);
  const chain = [named.toString("base64"), ...identityFile.distributor.chain.slice(1)];
  save(deps.dir, { step: "install", tv: TV, hostIp: "192.0.2.18" });
  saveIdentity(
    deps.dir,
    TV.ip,
    fromPlain({ ...identityFile, distributor: { ...identityFile.distributor, chain } })
  );
  const engine = createEngine(deps);
  await engine.act({ type: "check" });
  return { step: engine.state().step, engine };
}

test("an installer left open deletes the certificate too", async () => {
  mock.timers.enable({ apis: ["setInterval"] });
  const { loadIdentity } = require("../build/engine/store.js");
  const deps = fakeDeps();
  save(deps.dir, { step: "install", tv: TV, hostIp: "192.0.2.18" });
  saveIdentity(deps.dir, TV.ip, fromPlain(identityFile));
  let now = Date.now();
  deps.now = () => new Date(now);
  const engine = createEngine(deps);
  mock.timers.tick(60 * 60 * 1000);
  assert.ok(loadIdentity(deps.dir, TV.ip));
  now += 7 * 60 * 60 * 1000;
  mock.timers.tick(60 * 60 * 1000);
  assert.ok(loadIdentity(deps.dir, TV.ip) === null);
  engine.stop();
  mock.timers.reset();
});

test("a certificate left by an abandoned run is deleted after six hours, a newer one is kept", async () => {
  const { cleanOld, KEEP_MS } = require("../build/engine/store.js");
  const { tempDir } = await import("../../core/test/temp-dir.mjs");
  const root = tempDir("os-inst-");
  const now = Date.now();
  for (const [name, age] of [
    ["old", 7 * 60 * 60 * 1000],
    ["new", 5 * 60 * 60 * 1000]
  ]) {
    fs.mkdirSync(path.join(root, name));
    for (const file of ["state.json", "identity.json", "identity.key"]) {
      fs.writeFileSync(path.join(root, name, file), "x");
      fs.utimesSync(path.join(root, name, file), (now - age) / 1000, (now - age) / 1000);
    }
  }
  cleanOld(root, now);
  assert.equal(KEEP_MS, 6 * 60 * 60 * 1000);
  assert.deepEqual(fs.readdirSync(path.join(root, "old")), []);
  assert.equal(fs.readdirSync(path.join(root, "new")).length, 3);
});

test("a TV that was reset is set up again with the certificate still here, and nothing old is promised", async () => {
  const sent = [];
  const deps = fakeDeps({
    allowHost: () => false,
    packageCommand: (command) => {
      sent.push(command.split(" ")[1]);
      return Promise.resolve({ ok: true, code: null, line: "" });
    }
  });
  saveIdentity(deps.dir, TV.ip, fromPlain(identityFile));
  markInstalled(deps.dir, TV.ip);
  const engine = createEngine(deps);
  await engine.act({ type: "scan" });
  await engine.act({ type: "choose", ip: TV.ip });
  await engine.act({ type: "check" });
  const { step, store, keeps } = engine.state();
  assert.deepEqual([step, store, Boolean(keeps)], ["install", null, false]);
  await engine.act({ type: "install" });
  assert.deepEqual(sent, ["vd_appinstall"]);
  engine.stop();
});

test("a phone that loses the Wi-Fi in the sign-in goes on with its new address", async () => {
  let address = "192.0.2.20";
  let samsung = () => Promise.reject(Object.assign(new Error("offline"), { code: "ENOTFOUND" }));
  const answer = { type: "answer", text: '{"access_token":"t","userId":"u"}' };
  const deps = fakeDeps({
    hostIpFor: () => address,
    allowHost: () => false,
    requestIdentity: () => samsung()
  });
  const engine = createEngine(deps);
  await engine.act({ type: "scan" });
  await engine.act({ type: "choose", ip: TV.ip });
  await engine.act({ type: "check" });
  address = null;
  await engine.act(answer);
  assert.equal(engine.state().step, "sign-in");
  assert.ok(engine.state().problem);
  // mobile data reaches Samsung, not the TV
  samsung = () => Promise.resolve(identityFile);
  await engine.act(answer);
  await engine.act({ type: "install" });
  assert.deepEqual(
    [engine.state().step, engine.state().problem.code],
    ["developer-mode", "NO_HOST_IP"]
  );
  address = "192.0.2.21";
  await engine.act({ type: "check" });
  assert.deepEqual([engine.state().step, engine.state().hostIp], ["install", address]);
  await engine.act({ type: "install" });
  assert.equal(engine.state().step, "handoff");
  engine.stop();
});
