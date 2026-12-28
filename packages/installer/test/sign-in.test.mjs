import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import test from "node:test";
import { fakeDeps, fixturesDir, identityFile, TV } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const { createEngine } = require("../build/engine/index.js");
const { readPkcs12 } = require("@tizenshelf/core");

async function atSignIn(overrides) {
  const deps = fakeDeps(overrides);
  const engine = createEngine(deps);
  await engine.act({ type: "scan" });
  await engine.act({ type: "choose", ip: TV.ip });
  return { engine, deps };
}

test("without a saved certificate the Samsung sign-in is asked for at once on a TV without TizenShelf", async () => {
  const { engine } = await atSignIn({ csrWaitMs: 60_000 });
  assert.equal(engine.state().step, "sign-in");
  assert.match(
    engine.state().signInUrl,
    /^https:\/\/account\.samsung\.com\/.*redirect_uri=http:\/\/localhost:4794\/signin\/callback#[0-9a-f]{32}$/
  );
  assert.deepEqual(engine.state().notices, [], "nothing was installed with another certificate");
});

test("a sign-in whose answer the phone cannot catch stays, with a warning and the paste field", async () => {
  const { engine } = await atSignIn();
  const first = engine.state().signInUrl;
  await engine.act({ type: "sign-in-blocked" });
  assert.equal(engine.state().step, "sign-in");
  assert.equal(engine.state().signInUrl, first);
  assert.equal(engine.state().problem.code, "CALLBACK_PORT_BUSY");
});

test("Samsung's answer makes a certificate for this TV and keeps it for a resume", async () => {
  const calls = [];
  const { password } = JSON.parse(
    fs.readFileSync(path.join(fixturesDir, "identities.json"), "utf8")
  );
  const key = readPkcs12(fs.readFileSync(path.join(fixturesDir, "author-forge.p12")), password);
  const file = {
    version: 1,
    duid: "TESTDUID123",
    email: "a@example.com",
    author: { key: key.keyPem, chain: key.chain.map((der) => der.toString("base64")) },
    distributor: { key: key.keyPem, chain: key.chain.map((der) => der.toString("base64")) },
    createdAt: "2026-12-01T10:00:00Z"
  };
  const { engine, deps } = await atSignIn({
    requestIdentity: (options) => {
      calls.push(options);
      return Promise.resolve(file);
    }
  });
  await engine.act({ type: "answer", text: "not an answer" });
  assert.equal(engine.state().problem.code, "BAD_ANSWER");
  await engine.act({
    type: "answer",
    text: "http://localhost:4794/signin/callback?access_token=T0K&userId=u1&inputEmailID=a%40example.com"
  });
  assert.equal(engine.state().step, "install");
  assert.ok(engine.state().identity.validUntil);
  assert.equal(calls[0].duid, "TESTDUID123");
  assert.equal(calls[0].accessToken, "T0K");
  // The engine started again on the same folder keeps the certificate and goes on at once.
  engine.stop();
  const again = createEngine(deps);
  await again.act({ type: "check" });
  assert.equal(again.state().step, "install");
  assert.ok(again.state().identity);
  const mode =
    fs.statSync(path.join(deps.dir, fs.readdirSync(deps.dir)[0], "identity.json")).mode & 0o777;
  if (process.platform !== "win32") assert.equal(mode, 0o600);
});

test("a refusal from Samsung is shown in its words", async () => {
  const { engine } = await atSignIn({
    requestIdentity: () =>
      Promise.reject(Object.assign(new Error("HTTP 401"), { code: "CERT_REFUSED" }))
  });
  await engine.act({ type: "answer", text: '{"access_token":"x","userId":"u"}' });
  assert.equal(engine.state().step, "sign-in");
  assert.equal(engine.state().problem.code, "CERT_REFUSED");
});

test("a full disk does not stop the install, and only a restart needs a new sign-in", async (t) => {
  const { engine, deps } = await atSignIn({ requestIdentity: () => Promise.resolve(identityFile) });
  // One of an earlier sign-in is on the disk already.
  const { fromPlain, loadIdentity, saveIdentity } = require("../build/engine/store.js");
  saveIdentity(deps.dir, engine.state().tv.ip, fromPlain(identityFile));
  t.mock.method(fs, "writeFileSync", () => {
    throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
  });
  await engine.act({ type: "answer", text: '{"access_token":"x","userId":"u"}' });
  assert.equal(engine.state().step, "install");
  assert.equal(engine.state().problem, null);
  assert.ok(loadIdentity(deps.dir, engine.state().tv.ip) === null, "the old one is not used later");
  // The way back to Developer Mode and on does not ask Samsung again.
  await engine.act({ type: "back" });
  assert.equal(engine.state().step, "developer-mode");
  await engine.act({ type: "check" });
  assert.equal(engine.state().step, "install");
  await engine.act({ type: "install" });
  assert.equal(engine.state().step, "handoff");
});

test("a request that did not reach Samsung is not called Samsung's refusal", async () => {
  for (const code of ["EHOSTUNREACH", "ENOTFOUND", "CERT_REQUEST_FAILED"]) {
    const { engine } = await atSignIn({
      requestIdentity: () => Promise.reject(Object.assign(new Error("offline"), { code }))
    });
    await engine.act({ type: "answer", text: '{"access_token":"x","userId":"u"}' });
    assert.equal(engine.state().step, "sign-in");
    assert.equal(engine.state().problem.code, "SAMSUNG_UNREACHABLE");
    assert.equal(engine.state().problem.words.key, "sign_in_unreachable_title");
  }
});

test("a new certificate can be asked for instead of the saved one", async () => {
  const { engine } = await atSignIn({ requestIdentity: () => Promise.resolve(identityFile) });
  await engine.act({ type: "answer", text: '{"access_token":"t","userId":"u"}' });
  assert.equal(engine.state().step, "install");
  await engine.act({ type: "new-certificate" });
  assert.equal(engine.state().step, "sign-in");
  assert.equal(engine.state().identity, null);
});

test("apps of a TizenShelf that was deleted: what a new certificate costs is said", async () => {
  const withApp = (id) =>
    atSignIn({
      sdbShell: (command) =>
        Promise.resolve(
          command === "0 vd_applist"
            ? "--------------app_tizen_id =" + id + "-------------\n"
            : "TESTDUID123\n"
        )
    });
  for (const [id, notices] of [
    ["TsWOTRNFUP.Camp", [{ key: "sign_in_reinstall", values: [] }]],
    ["TsTryWOTRN.App", [{ key: "sign_in_reinstall", values: [] }]],
    ["TstreamAPPS.App", []]
  ]) {
    const { engine } = await withApp(id);
    assert.equal(engine.state().step, "sign-in");
    assert.deepEqual(engine.state().notices, notices, id);
  }
});

test("a TV that does not say what it has signs in, with what a new certificate costs", async () => {
  const { engine } = await atSignIn({
    sdbShell: (command) =>
      command === "0 vd_applist"
        ? Promise.reject(new Error("no list"))
        : Promise.resolve("TESTDUID123\n")
  });
  assert.equal(engine.state().step, "sign-in");
  assert.deepEqual(engine.state().notices, [{ key: "sign_in_reinstall", values: [] }]);
});
