import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { fakeDeps, tizenBrewConfig, TV } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const { createEngine } = require("../build/engine/index.js");
const fs = require("node:fs");
const path = require("node:path");
const { readPkcs12 } = require("@tizenshelf/core");

const missing = () =>
  Promise.reject(Object.assign(new Error("No such file"), { code: "SDB_PULL_FAILED" }));
const fixtures = path.join(__dirname_of(import.meta.url), "..", "..", "core", "test", "fixtures");
function __dirname_of(url) {
  return path.dirname(new URL(url).pathname);
}
const { password } = JSON.parse(fs.readFileSync(path.join(fixtures, "identities.json"), "utf8"));
const read = (name) => readPkcs12(fs.readFileSync(path.join(fixtures, name)), password);
const plain = (key) => ({ key: key.keyPem, chain: key.chain.map((der) => der.toString("base64")) });
const identityFile = {
  version: 1,
  duid: "TESTDUID123",
  email: "a@example.com",
  author: plain(read("author-forge.p12")),
  distributor: plain(read("distributor-forge.p12")),
  createdAt: "2026-12-01T10:00:00Z"
};

// A second engine on the same folder, after the first one was closed, must be able to go on from every step.
async function through(overrides) {
  const deps = fakeDeps({ adoptionCas: null, ...overrides });
  const first = createEngine(deps);
  await first.act({ type: "scan" });
  await first.act({ type: "choose", ip: TV.ip });
  return { deps, first };
}

test("a resume at the Developer Mode step checks the TV again and goes on", async () => {
  const { deps, first } = await through({ sdbPull: missing });
  first.stop();
  const second = createEngine(deps);
  assert.equal(second.state().step, "developer-mode");
  await second.act({ type: "check" });
  assert.equal(second.state().step, "sign-in");
  assert.equal(second.state().duid, "TESTDUID123");
});

test("a resume at the sign-in step can take Samsung's answer", async () => {
  const { deps, first } = await through({
    sdbPull: missing,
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
    sdbPull: missing,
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
  assert.equal(second.state().identity.source, "new");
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

test("a resume at an adopted install asks again which certificate to use", async () => {
  const { deps, first } = await through({ sdbPull: () => Promise.resolve(tizenBrewConfig()) });
  await first.act({ type: "check" });
  await first.act({ type: "adopt" });
  assert.equal(first.state().step, "install");
  first.stop();
  const second = createEngine(deps);
  await second.act({ type: "check" });
  assert.equal(second.state().step, "sign-in");
  assert.equal(second.state().adoptable, true);
  await second.act({ type: "adopt" });
  assert.equal(second.state().identity.source, "adopted");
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
