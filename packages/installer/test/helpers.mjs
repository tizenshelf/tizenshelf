import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { serveHandoff } = require("../build/engine/handoff-server.js");

export const TV = {
  ip: "192.0.2.9",
  name: "Living room TV",
  model: "QE55QN90C",
  developerMode: true,
  developerIp: null
};

export function tempDir(prefix = "tizenshelf installer è ") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  process.on("exit", () => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

export function fakeDeps(overrides = {}) {
  return {
    dir: tempDir(),
    discover: () => Promise.resolve([TV]),
    probeTv: () => Promise.resolve(TV),
    askForStore: () => Promise.resolve(null),
    // No TizenShelf that answers.
    askReady: () => Promise.resolve(null),
    askForApp: () => Promise.resolve(null),
    version: "0.11.0",
    sdbShell: () => Promise.resolve("TESTDUID123\n"),
    readWidget: () => Promise.resolve(Buffer.from("unsigned")),
    signWidget: (widget) => Promise.resolve(Buffer.concat([Buffer.from("signed:"), widget])),
    sdbPush: () => Promise.resolve(),
    packageCommand: () => Promise.resolve({ ok: true, code: null, line: "" }),
    generateKeyPair: () => Promise.resolve({ privateKeyPem: "KEY", publicKeyDer: Buffer.alloc(1) }),
    requestIdentity: () => Promise.reject(new Error("not expected")),
    serveHandoff,
    handoffWaitMs: 2000,
    handoffAckMs: 400,
    // A TizenShelf on the fake TV never answers the ask for its certificate request.
    csrWaitMs: 20,
    now: () => new Date("2026-12-01T10:00:00Z"),
    hostIpFor: () => "192.0.2.18",
    addresses: () => ["10.0.2.18"],
    pollMs: 0,
    sendKeys: () => Promise.reject(Object.assign(new Error("no TV"), { code: "WS_CONNECT" })),
    ...overrides
  };
}

const coreFixtures = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "core",
  "test",
  "fixtures"
);

export const fixturesDir = coreFixtures;

const { readPkcs12 } = require("@tizenshelf/core");
const { password } = JSON.parse(
  fs.readFileSync(path.join(coreFixtures, "identities.json"), "utf8")
);
const plainKey = (name) => {
  const key = readPkcs12(fs.readFileSync(path.join(coreFixtures, name)), password);
  return { key: key.keyPem, chain: key.chain.map((der) => der.toString("base64")) };
};

/** What Samsung's sign-in gives for TESTDUID123, as requestIdentity returns it. */
export const identityFile = {
  version: 1,
  duid: "TESTDUID123",
  email: "a@example.com",
  author: plainKey("author-forge.p12"),
  distributor: plainKey("distributor-forge.p12"),
  createdAt: "2026-12-01T10:00:00Z"
};

const sdbWord = (name) => Buffer.from(name).readUInt32LE(0);

function sdbPacket(cmd, arg0, arg1, data = Buffer.alloc(0)) {
  const header = Buffer.alloc(24);
  header.writeUInt32LE(cmd, 0);
  header.writeUInt32LE(arg0, 4);
  header.writeUInt32LE(arg1, 8);
  header.writeUInt32LE(data.length, 12);
  header.writeUInt32LE(
    data.reduce((sum, byte) => (sum + byte) >>> 0, 0),
    16
  );
  header.writeUInt32LE((cmd ^ 0xffffffff) >>> 0, 20);
  return Buffer.concat([header, data]);
}

/**
 * A fake sdbd on 127.0.0.1 that answers each shell command with `answer(command)` and closes.
 * `seen` lists the commands in order; `deps` routes the engine's sdb calls to it.
 */
export async function fakeSdbd(answer) {
  const net = await import("node:net");
  const { sdb } = require("@tizenshelf/core");
  const [CNXN, OPEN, WRTE, OKAY, CLSE] = ["CNXN", "OPEN", "WRTE", "OKAY", "CLSE"].map(sdbWord);
  const seen = [];
  const server = net.createServer((socket) => {
    let pending = Buffer.alloc(0);
    socket.on("error", () => {});
    socket.on("data", (data) => {
      pending = Buffer.concat([pending, data]);
      while (pending.length >= 24) {
        const length = pending.readUInt32LE(12);
        if (pending.length < 24 + length) return;
        const cmd = pending.readUInt32LE(0);
        const localId = pending.readUInt32LE(4);
        const body = pending.subarray(24, 24 + length);
        pending = pending.subarray(24 + length);
        if (cmd === CNXN) {
          socket.write(sdbPacket(CNXN, 0x01000000, 4096, Buffer.from("device::\0")));
        } else if (cmd === OPEN) {
          const command = body
            .toString("utf8")
            .replace(/^shell:/, "")
            .replace(/\0$/, "");
          seen.push(command);
          socket.write(sdbPacket(OKAY, 77, localId));
          socket.write(sdbPacket(WRTE, 77, localId, Buffer.from(answer(command))));
          socket.write(sdbPacket(CLSE, 77, localId));
        }
      }
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  process.on("exit", () => server.close());
  const port = server.address().port;
  const here = (options) => ({ ...options, host: "127.0.0.1", port });
  return {
    seen,
    close: () => server.close(),
    deps: {
      sdbShell: (command, options) => sdb.sdbShell(command, here(options)),
      packageCommand: (command, options) => sdb.packageCommand(command, here(options))
    }
  };
}

export const LISTED =
  "--------------app_tizen_id =TizenShelf.App-------------\napp_title = TizenShelf\n";
export const OTHERS = "--------------app_tizen_id =org.tizen.netflix-app-------------\n";
export const DONE = "spend time for pkgcmd is [812]ms\n";
export const REFUSED = "install failed[118, -11], reason: Author certificate not match\n";

// The TV of the fake sdbd: `tv.has` says whether TizenShelf is on it; `tv.install` answers vd_appinstall.
export async function atInstall(tv, overrides = {}) {
  const sdbd = await fakeSdbd((command) => {
    if (command === "0 getduid") return "TESTDUID123\n";
    if (command === "0 vd_applist") return "get app list...\n" + OTHERS + (tv.has ? LISTED : "");
    if (command.startsWith("0 vd_appuninstall")) {
      if (!tv.keeps) tv.has = false;
      return tv.uninstall ?? DONE;
    }
    // Where TizenShelf is on the TV, `tv.over` answers an install over it.
    if (command.startsWith("0 vd_appinstall"))
      return (tv.has ? tv.over : undefined) ?? tv.install ?? DONE;
    return "";
  });
  const pushed = [];
  const deps = fakeDeps({
    ...sdbd.deps,
    sdbPush: (data) => {
      pushed.push(data.length);
      return Promise.resolve();
    },
    requestIdentity: () => Promise.resolve(identityFile),
    allowHost: () => false,
    ...overrides
  });
  const { createEngine } = require("../build/engine/index.js");
  const engine = createEngine(deps);
  await engine.act({ type: "scan" });
  await engine.act({ type: "choose", ip: TV.ip });
  // A TizenShelf that only the TV's list names: what installing it again does, taken.
  if (tv.has) assert.equal(engine.state().step, "repair");
  await engine.act({ type: "set-up-again" });
  await engine.act({ type: "answer", text: '{"access_token":"t","userId":"u"}' });
  assert.equal(engine.state().step, "install");
  return { engine, sdbd, pushed, deps };
}
