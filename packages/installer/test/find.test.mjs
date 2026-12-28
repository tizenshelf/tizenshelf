import assert from "node:assert/strict";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fakeDeps, TV } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const { createEngine } = require("../build/engine/index.js");
const { rememberTv } = require("../build/engine/store.js");

/** A TV that does not trust this device yet: one that does goes on past Developer Mode. */
const refuses = () => Promise.reject(Object.assign(new Error("no"), { code: "SDB_CLOSED" }));

test("a scan lists the TVs and choosing one starts the Developer Mode step", async () => {
  const engine = createEngine(fakeDeps({ sdbShell: refuses }));
  assert.equal(engine.state().step, "find");
  await engine.act({ type: "scan" });
  assert.deepEqual(engine.state().tvs, [TV]);
  await engine.act({ type: "choose", ip: TV.ip });
  assert.equal(engine.state().step, "developer-mode");
  assert.equal(engine.state().hostIp, "192.0.2.18");
  // The steps show once the first check said the TV does not trust this device.
  assert.equal(engine.state().firstCheck, false);
  engine.stop();
});

test("back returns to the step before, and the first step has none", async () => {
  const { previousStep } = require("../build/engine/types.js");
  const engine = createEngine(fakeDeps({ pollMs: 0, sdbShell: refuses }));
  await engine.act({ type: "scan" });
  await engine.act({ type: "choose", ip: TV.ip });
  await engine.act({ type: "back" });
  assert.equal(engine.state().step, "find");
  assert.equal(previousStep("find"), null);
  assert.equal(previousStep("sign-in"), "developer-mode");
  assert.equal(previousStep("done"), "lock", "back to the restart");
  assert.equal(previousStep("lock"), null);
  engine.stop();
});

test("a scan without a TV says so in words", async () => {
  const engine = createEngine(fakeDeps({ discover: () => Promise.resolve([]) }));
  await engine.act({ type: "scan" });
  assert.equal(engine.state().problem.code, "NO_TV");
  assert.equal(engine.state().problem.words.key, "find_none_body");
});

test("a TV that was not found cannot be chosen, nor one without a shared network", async () => {
  const engine = createEngine(fakeDeps({ hostIpFor: () => null }));
  await engine.act({ type: "choose", ip: "192.0.2.77" });
  assert.equal(engine.state().problem.code, "UNKNOWN_TV");
  await engine.act({ type: "scan" });
  await engine.act({ type: "choose", ip: TV.ip });
  assert.equal(engine.state().problem.code, "NO_HOST_IP");
  assert.equal(engine.state().step, "find");
});

test("an address of Docker, a virtual machine or a VPN is no home network", () => {
  const { homeAddresses } = require("../build/host-ip.js");
  const of = (name, address, internal = false) => ({ name, address, internal });
  const others = [
    of("lo", "127.0.0.1", true),
    of("docker0", "172.17.0.1"),
    of("br-0a1b2c3d4e5f", "172.18.0.1"),
    of("virbr0", "192.0.2.1"),
    of("bridge100", "192.0.2.65"),
    of("wg0", "10.8.0.2"),
    of("utun4", "10.2.0.2"),
    of("vEthernet (WSL (Hyper-V firewall))", "172.28.0.1"),
    of("VirtualBox Host-Only Network", "192.0.2.129")
  ];
  assert.deepEqual(homeAddresses(others), []);
  // A real adapter, also under a bridge or a switch that a person made.
  for (const name of ["wlp3s0", "enp5s0", "en0", "br0", "Wi-Fi", "vEthernet (LAN)", undefined])
    assert.deepEqual(homeAddresses([...others, of(name, "10.0.2.18")]), ["10.0.2.18"], name);
});

test("a scan with only mobile data asks for Wi-Fi and looks for no TV", async () => {
  let looked = false;
  const engine = createEngine(
    fakeDeps({
      addresses: () => ["100.64.3.9", "127.0.0.1", "fe80::1"],
      discover: () => {
        looked = true;
        return Promise.resolve([TV]);
      }
    })
  );
  await engine.act({ type: "scan" });
  assert.equal(engine.state().problem.code, "NO_HOST_IP");
  assert.equal(looked, false);
  engine.stop();
});

test("a failing scan becomes a problem, not a crash", async () => {
  const engine = createEngine(
    fakeDeps({ discover: () => Promise.reject(new Error("no network")) })
  );
  await engine.act({ type: "scan" });
  assert.deepEqual(engine.state().problem.words.values, ["no network"]);
  assert.equal(engine.state().busy, null);
});

test("a second engine on the same folder resumes the step, in a folder with spaces and accents", async () => {
  const deps = fakeDeps();
  const first = createEngine(deps);
  await first.act({ type: "scan" });
  await first.act({ type: "choose", ip: TV.ip });
  first.stop();
  const second = createEngine(deps);
  assert.equal(second.state().step, "developer-mode");
  assert.equal(second.state().tv.ip, TV.ip);
  assert.equal(second.state().hostIp, "192.0.2.18");
});

test("a resume asks for this computer's address again, and starts over without one", async () => {
  const deps = fakeDeps();
  const first = createEngine(deps);
  await first.act({ type: "scan" });
  await first.act({ type: "choose", ip: TV.ip });
  first.stop();
  const moved = createEngine({ ...deps, hostIpFor: () => "192.0.2.77" });
  assert.equal(moved.state().hostIp, "192.0.2.77");
  const offline = createEngine({ ...deps, hostIpFor: () => null });
  assert.equal(offline.state().step, "find");
  assert.equal(offline.state().problem.code, "NO_HOST_IP");
});

test("progress ticks are not written, and leftovers older than six hours go", async () => {
  const deps = fakeDeps();
  const engine = createEngine(deps);
  await engine.act({ type: "scan" });
  await engine.act({ type: "choose", ip: TV.ip });
  const dir = path.join(deps.dir, fs.readdirSync(deps.dir)[0]);
  const before = fs.statSync(path.join(dir, "state.json")).mtimeMs;
  fs.writeFileSync(path.join(dir, "identity.json"), "{}");
  fs.writeFileSync(path.join(dir, "identity.key"), "k");
  const old = new Date(deps.now().getTime() - 25 * 3600 * 1000);
  for (const name of ["identity.json", "identity.key", "state.json"])
    fs.utimesSync(path.join(dir, name), old, old);
  engine.stop();
  const again = createEngine(deps);
  assert.deepEqual(fs.readdirSync(dir), []);
  assert.equal(again.state().step, "find");
  assert.ok(before > 0);
});

test("a TV typed in by its address is asked, then chosen", async () => {
  const asked = [];
  const engine = createEngine(
    fakeDeps({
      pollMs: 0,
      sdbShell: refuses,
      probeTv: (ip) => {
        asked.push(ip);
        return Promise.resolve(ip === TV.ip ? TV : null);
      }
    })
  );
  await engine.act({ type: "address", ip: "192.0.2.77" });
  assert.equal(engine.state().problem.code, "NO_TV_AT_ADDRESS");
  assert.equal(engine.state().step, "find");
  await engine.act({ type: "address", ip: "not an address" });
  assert.deepEqual(asked, ["192.0.2.77"]);
  await engine.act({ type: "address", ip: " " + TV.ip + " " });
  assert.equal(engine.state().step, "developer-mode");
  assert.deepEqual(engine.state().tvs, [TV]);
  engine.stop();
});

test("of several TVs, the one that this device set up is first", async () => {
  const other = { ...TV, ip: "192.0.2.5", id: "other" };
  const ours = { ...TV, id: "ours" };
  const deps = fakeDeps({ discover: () => Promise.resolve([other, ours]) });
  // It had another address then.
  rememberTv(deps.dir, { ...ours, ip: "192.0.2.99" });
  const engine = createEngine(deps);
  await engine.act({ type: "scan" });
  assert.deepEqual(
    engine.state().tvs.map((tv) => tv.ip),
    [TV.ip, other.ip]
  );
});
