// SPDX-License-Identifier: GPL-3.0-only
// What happens when the person stops the install, when the phone changes address after Developer Mode,
// and when the app is killed while the TV installs. Each against the fake sdbd.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { atInstall, TV } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const { createEngine } = require("../build/engine/index.js");

// Waits for the engine to reach a state, a few seconds at most.
async function until(reached) {
  for (let tries = 0; !reached(); tries += 1) {
    if (tries > 500) throw new Error("the engine never got there");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

const installs = (seen) => seen.filter((command) => command.startsWith("0 vd_appinstall"));

test("a stop while it looks at the TV's list sends nothing", async () => {
  let answer;
  let looking = false;
  const { engine, sdbd, pushed } = await atInstall(
    { has: false },
    {
      sdbShell: (command) =>
        command === "0 vd_applist" && looking
          ? new Promise((resolve) => (answer = resolve))
          : Promise.resolve("TESTDUID123\n")
    }
  );
  looking = true;
  const running = engine.act({ type: "install" });
  await until(() => answer !== undefined);
  await engine.act({ type: "cancel" });
  answer("");
  await running;
  sdbd.close();
  assert.equal(engine.state().problem.code, "INSTALL_CANCELLED");
  assert.deepEqual(pushed, []);
});

test("a stop while signing leaves the TV untouched and the step open", async () => {
  let release;
  const { engine, sdbd, pushed } = await atInstall(
    { has: false },
    { signWidget: () => new Promise((resolve) => (release = () => resolve(Buffer.from("x")))) }
  );
  const running = engine.act({ type: "install" });
  await until(() => engine.state().busy?.key === "install_phase_signing");
  await engine.act({ type: "cancel" });
  release();
  await running;
  sdbd.close();
  assert.equal(engine.state().step, "install");
  assert.equal(engine.state().problem.code, "INSTALL_CANCELLED");
  assert.deepEqual(pushed, [], "nothing was sent");
  assert.deepEqual(installs(sdbd.seen), []);
});

test("a stop while sending ends the push and blanks the half-sent file", async () => {
  const writes = [];
  let next;
  const { engine, sdbd } = await atInstall(
    { has: false },
    {
      sdbPush: (data, remote, options) => {
        writes.push(data.length);
        if (data.length === 0) return Promise.resolve();
        // The first chunk arrives, the person stops, then the second chunk would go.
        options.onProgress(10, 20);
        return new Promise((resolve) => (next = resolve)).then(() => options.onProgress(20, 20));
      }
    }
  );
  const running = engine.act({ type: "install" });
  await until(() => next !== undefined);
  assert.equal(engine.state().busy.key, "install_phase_send");
  await engine.act({ type: "cancel" });
  next();
  await running;
  sdbd.close();
  assert.equal(engine.state().problem.code, "INSTALL_CANCELLED");
  assert.equal(writes.at(-1), 0, "the staged copy is overwritten with nothing");
  assert.deepEqual(installs(sdbd.seen), []);
  // Try again works from there.
  assert.equal(engine.state().busy, null);
});

test("a stop once the TV installs is ignored: the install ends as it would", async () => {
  const { engine, sdbd } = await atInstall({ has: false });
  const running = engine.act({ type: "install" });
  await until(() => engine.state().busy?.key === "install_phase_install");
  await engine.act({ type: "cancel" });
  await running;
  sdbd.close();
  assert.equal(installs(sdbd.seen).length, 1);
  assert.notEqual(engine.state().problem?.code, "INSTALL_CANCELLED");
});

test("a phone with a new address after Developer Mode is sent back to Developer Mode with it", async () => {
  let address = "192.0.2.20";
  const { engine, sdbd } = await atInstall({ has: false }, { hostIpFor: () => address });
  address = "192.0.2.21";
  await engine.act({ type: "install" });
  sdbd.close();
  assert.equal(engine.state().step, "developer-mode");
  assert.equal(engine.state().hostIp, "192.0.2.21");
  assert.equal(engine.state().problem, null);
  assert.deepEqual(
    installs(sdbd.seen),
    [],
    "nothing is sent from an address the TV does not trust"
  );
});

test("a phone that lost its network after Developer Mode is told so at Developer Mode", async () => {
  let address = "192.0.2.20";
  const { engine, sdbd } = await atInstall({ has: false }, { hostIpFor: () => address });
  address = null;
  await engine.act({ type: "install" });
  sdbd.close();
  assert.equal(engine.state().step, "developer-mode");
  assert.equal(engine.state().problem.code, "NO_HOST_IP");
});

test("an app killed while the TV installs installs over its own copy when opened again", async () => {
  const tv = { has: false };
  const real = {};
  const first = await atInstall(tv, {
    // The TV goes on installing; the app is gone before the answer.
    packageCommand: (command, options) => {
      if (!command.startsWith("0 vd_appinstall")) return real.packageCommand(command, options);
      tv.has = true;
      return new Promise(() => undefined);
    }
  });
  real.packageCommand = first.sdbd.deps.packageCommand;
  void first.engine.act({ type: "install" });
  await until(() => first.engine.state().busy?.key === "install_phase_install");
  first.engine.stop();
  const deps = { ...first.deps, packageCommand: first.sdbd.deps.packageCommand };
  const second = createEngine(deps);
  assert.equal(second.state().step, "developer-mode");
  await second.act({ type: "check" });
  assert.equal(second.state().step, "install");
  await second.act({ type: "install" });
  first.sdbd.close();
  // Past the install: the copy was its own, so it was not offered for removal (this test's handoff stops at the address).
  assert.equal(second.state().step, "handoff");
  // The fake sdbd saw the second run only install: the looks at the list, before the sign-in and
  // before the install, are the first run's.
  assert.equal(installs(first.sdbd.seen).length, 1);
  assert.equal(first.sdbd.seen.filter((command) => command === "0 vd_applist").length, 2);
  assert.equal(second.state().tv.ip, TV.ip);
});
