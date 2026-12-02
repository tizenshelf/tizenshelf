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
    sdbPull: () =>
      Promise.reject(Object.assign(new Error("No such file"), { code: "SDB_PULL_FAILED" })),
    generateKeyPair: () => Promise.resolve({ privateKeyPem: "KEY", publicKeyDer: Buffer.alloc(1) }),
    requestIdentity: () => Promise.reject(new Error("not expected")),
    serveHandoff,
    handoffWaitMs: 2000,
    handoffAckMs: 400,
    now: () => new Date("2026-12-01T10:00:00Z"),
    hostIpFor: () => "192.0.2.18",
    adoptionCas: testCas,
    pollMs: 0,
    ...overrides
  };
}

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures");
const coreFixtures = path.join(fixtures, "..", "..", "..", "core", "test", "fixtures");

/** A TizenBrew Installer config as the TV keeps it: test certificates for TESTDUID123, the CA listed first. */
export function tizenBrewConfig() {
  const read = (name) => fs.readFileSync(path.join(fixtures, name)).toString("base64");
  return Buffer.from(
    JSON.stringify({
      authorCert: read("author-ca-first.p12"),
      distributorCert: read("distributor-ca-first.p12"),
      password: "changeit"
    })
  );
}

/** The test CAs that issued those certificates. */
export const testCas = {
  author: fs.readFileSync(path.join(fixtures, "ca-author.pem"), "utf8"),
  distributor: fs.readFileSync(path.join(fixtures, "ca-distributor.pem"), "utf8")
};

export const fixturesDir = coreFixtures;
