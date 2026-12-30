import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { fakeDeps, identityFile, TV } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const { createEngine } = require("../build/engine/index.js");

// A new certificate from Samsung's answer; the handoff that follows the install is tested in handoff.test.mjs,
// here it stops at once because the address is not one it may serve from.
async function atInstall(overrides) {
  const engine = createEngine(
    fakeDeps({
      requestIdentity: () => Promise.resolve(identityFile),
      allowHost: () => false,
      ...overrides
    })
  );
  await engine.act({ type: "scan" });
  await engine.act({ type: "choose", ip: TV.ip });
  await engine.act({ type: "answer", text: '{"access_token":"t","userId":"u"}' });
  assert.equal(engine.state().step, "install");
  return engine;
}

test("signs, pushes with progress and installs the store, then goes on to the handoff", async () => {
  const seen = { pushed: [], command: null, progress: [] };
  const engine = await atInstall({
    sdbPush: (data, path, options) => {
      seen.pushed.push([data.toString(), path, options.host]);
      options.onProgress(3, 10);
      options.onProgress(10, 10);
      return Promise.resolve();
    },
    packageCommand: (command, options) => {
      seen.command = [command, options.host];
      // the TV's own count, cut as it comes over the network
      for (const piece of [
        "app_id[TizenShelf] install start\ninstalling[5",
        "0]\n",
        "installing[100]\n"
      ])
        options.onOutput(piece);
      return Promise.resolve({ ok: true, code: null, line: "" });
    }
  });
  engine.subscribe(({ progress }) => {
    if (progress && progress.share !== seen.progress.at(-1)) seen.progress.push(progress.share);
  });
  await engine.act({ type: "install" });
  // A name nobody can guess, emptied once installed: no app on the TV keeps a signed store to put back later.
  const staged = seen.pushed[0][1];
  assert.match(staged, /^\/home\/owner\/share\/tmp\/sdk_tools\/[0-9a-f]{32}\.wgt$/);
  assert.deepEqual(seen.pushed, [
    ["signed:unsigned", staged, TV.ip],
    ["", staged, TV.ip]
  ]);
  assert.deepEqual(seen.command, ["0 vd_appinstall TizenShelf " + staged, TV.ip]);
  // one number, which never goes back: the last tenth is the hand-off
  assert.deepEqual(
    seen.progress.map((share) => Math.round(share * 100)),
    [6, 20, 55, 90]
  );
  assert.equal(engine.state().progress, null);
  assert.equal(engine.state().step, "handoff");
  assert.equal(engine.state().busy, null);
});

test("each refusal of the TV has words and leaves the step open for another try", async () => {
  for (const [code, said] of [
    ["INSTALL_REFUSED_AUTHOR", { key: "fail_other_cert_body", values: [] }],
    ["INSTALL_REFUSED_CERT", { key: "fail_cert_body", values: [] }],
    ["INSTALL_STAGING_FAILED", { key: "fail_space_body", values: [] }],
    ["INSTALL_FAILED", { key: "fail_install_said", values: ["odd line"] }]
  ]) {
    const pushed = [];
    const engine = await atInstall({
      sdbPush: (data) => {
        pushed.push(data.length);
        return Promise.resolve();
      },
      packageCommand: () => Promise.resolve({ ok: false, code, line: "odd line" })
    });
    await engine.act({ type: "install" });
    // A refused package is emptied too.
    assert.equal(pushed.at(-1), 0);
    assert.equal(engine.state().step, "install");
    assert.equal(engine.state().problem.code, code);
    assert.deepEqual(engine.state().problem.words, said);
  }
});

test("a broken connection while sending is a problem and a second try works", async () => {
  let attempt = 0;
  const engine = await atInstall({
    sdbPush: () =>
      ++attempt === 1
        ? Promise.reject(Object.assign(new Error("closed"), { code: "SDB_CLOSED" }))
        : Promise.resolve()
  });
  await engine.act({ type: "install" });
  assert.equal(engine.state().problem.code, "SDB_CLOSED");
  assert.equal(engine.state().problem.words.key, "fail_closed_body");
  assert.equal(engine.state().busy, null);
  await engine.act({ type: "install" });
  assert.equal(engine.state().step, "handoff");
});

test("each way the connection breaks has its own words and next step", async () => {
  for (const [code, said] of [
    ["SDB_UNREACHABLE", { key: "fail_unreachable_body", values: [] }],
    ["SDB_TIMEOUT", { key: "fail_timeout_body", values: [] }],
    ["SDB_CLOSED", { key: "fail_closed_body", values: [] }],
    ["SDB_PUSH_FAILED", { key: "fail_install_said", values: ["full"] }]
  ]) {
    const engine = await atInstall({
      sdbPush: (data) =>
        data.length ? Promise.reject(Object.assign(new Error("full"), { code })) : Promise.resolve()
    });
    await engine.act({ type: "install" });
    assert.equal(engine.state().problem.code, code);
    assert.deepEqual(engine.state().problem.words, said);
  }
});

test("install does nothing before there is a certificate", async () => {
  const engine = createEngine(fakeDeps());
  await engine.act({ type: "install" });
  assert.equal(engine.state().step, "find");
});

test("a 5000-chunk push does not tell the page 5000 times", async () => {
  let told = 0;
  const engine = await atInstall({
    sdbPush: (data, path, options) => {
      for (let sent = 1; sent <= 5000; sent += 1) options.onProgress(sent, 5000);
      return Promise.resolve();
    }
  });
  engine.subscribe((state) => state.progress && (told += 1));
  await engine.act({ type: "install" });
  assert.ok(told >= 1 && told < 50, "told " + told);
});
