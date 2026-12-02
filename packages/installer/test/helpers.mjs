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
    now: () => new Date("2026-12-01T10:00:00Z"),
    hostIpFor: () => "192.0.2.18",
    pollMs: 0,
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
