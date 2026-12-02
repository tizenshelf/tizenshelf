import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { chmodSync, existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { tempDir, testIdentity } from "./helpers.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));

const require = createRequire(import.meta.url);
const { createIdentityStore } = require("../build/service/identity-store.js");

const CHECK = { duid: "ABCDEF123456XYZ", now: new Date("2026-12-01T12:00:00Z") };
const forTv = () => [CHECK.duid];

const fixtures = path.join(here, "..", "..", "core", "test", "fixtures");

const chains = (identity) => ({
  author: identity.author.chain.map((der) => der.toString("base64")),
  distributor: identity.distributor.chain.map((der) => der.toString("base64"))
});

function handoff(identity, key) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const wrap = (part) => ({
    key: part.keyPem,
    chain: chains({ author: part, distributor: part }).author
  });
  const data = Buffer.concat([
    cipher.update(
      JSON.stringify({ author: wrap(identity.author), distributor: wrap(identity.distributor) })
    ),
    cipher.final()
  ]);
  return Buffer.from(
    JSON.stringify({
      v: 1,
      iv: iv.toString("base64"),
      tag: cipher.getAuthTag().toString("base64"),
      data: data.toString("base64")
    })
  );
}

function tizenbrewConfig(dir) {
  const { password } = JSON.parse(readFileSync(path.join(fixtures, "identities.json"), "utf8"));
  const file = path.join(dir, "tizenbrewInstallerConfig.json");
  writeFileSync(
    file,
    JSON.stringify({
      authorCert: readFileSync(path.join(fixtures, "author-forge.p12")).toString("base64"),
      distributorCert: readFileSync(path.join(fixtures, "distributor-forge.p12")).toString(
        "base64"
      ),
      password
    })
  );
  return file;
}

test("a certificate sent by the installer is opened with its one-time key and kept private", () => {
  const dir = tempDir("os-id-");
  const identity = testIdentity();
  const key = crypto.randomBytes(32);
  const store = createIdentityStore({ dir, sharedFile: path.join(dir, "none.json") });
  assert.equal(store.loadIdentity(), null);
  assert.equal(store.status().present, false);
  const taken = store.importFromHandoff(handoff(identity, key), key);
  assert.deepEqual(chains(taken), chains(identity));
  assert.equal(taken.author.keyPem, identity.author.keyPem);
  assert.equal(statSync(path.join(dir, "identity.json")).mode & 0o777, 0o600);
  // A restart finds it again.
  const again = createIdentityStore({ dir, sharedFile: path.join(dir, "none.json") });
  assert.deepEqual(chains(again.loadIdentity()), chains(identity));
  // The wrong key, a short key and a file that is not one are refused.
  assert.throws(() => store.importFromHandoff(handoff(identity, key), crypto.randomBytes(32)), {
    code: "HANDOFF_INVALID"
  });
  assert.throws(() => store.importFromHandoff(handoff(identity, key), crypto.randomBytes(16)), {
    code: "HANDOFF_INVALID"
  });
  assert.throws(() => store.importFromHandoff(Buffer.from("nope"), key), {
    code: "UNSUPPORTED_IDENTITY_FORMAT"
  });
  const flipped = JSON.parse(handoff(identity, key).toString());
  flipped.data = Buffer.from(flipped.data, "base64")
    .map((byte, i) => (i === 3 ? byte ^ 1 : byte))
    .toString("base64");
  assert.throws(() => store.importFromHandoff(Buffer.from(JSON.stringify(flipped)), key), {
    code: "HANDOFF_INVALID"
  });
});

test("a PIN locks the certificate until it is entered, and a wrong PIN is BAD_PASSWORD", () => {
  const dir = tempDir("os-id-");
  const identity = testIdentity();
  const store = createIdentityStore({ dir, sharedFile: path.join(dir, "none.json") });
  assert.throws(() => store.setPin("1234"), { code: "NO_IDENTITY" });
  store.importFromHandoff(handoff(identity, Buffer.alloc(32, 1)), Buffer.alloc(32, 1));
  assert.throws(() => store.setPin("12"), { code: "BAD_REQUEST" });
  store.setPin("1234");
  const text = readFileSync(path.join(dir, "identity.json"), "utf8");
  assert.doesNotMatch(text, /PRIVATE KEY/);
  const restarted = createIdentityStore({ dir, sharedFile: path.join(dir, "none.json") });
  assert.equal(restarted.loadIdentity(), null);
  assert.equal(restarted.status().locked, true);
  assert.equal(restarted.status().signsApps, false);
  assert.throws(() => restarted.unlock("0000"), { code: "BAD_PASSWORD" });
  assert.equal(restarted.loadIdentity(), null);
  restarted.unlock("1234");
  assert.deepEqual(chains(restarted.loadIdentity()), chains(identity));
  assert.equal(restarted.status().locked, false);
  assert.equal(restarted.status().signsApps, true);
});

test("without scrypt (Node 4) a PIN uses pbkdf2, and the file says so", () => {
  const dir = tempDir("os-id-");
  const identity = testIdentity();
  const store = createIdentityStore({ dir, sharedFile: path.join(dir, "none.json") });
  store.importFromHandoff(handoff(identity, Buffer.alloc(32, 1)), Buffer.alloc(32, 1));
  const real = crypto.scryptSync;
  try {
    crypto.scryptSync = undefined;
    store.setPin("1234");
    assert.equal(
      JSON.parse(readFileSync(path.join(dir, "identity.json"), "utf8")).sealed.kdf,
      "pbkdf2"
    );
  } finally {
    crypto.scryptSync = real;
  }
  // A newer runtime still opens it.
  const later = createIdentityStore({ dir, sharedFile: path.join(dir, "none.json") });
  later.unlock("1234");
  assert.deepEqual(chains(later.loadIdentity()), chains(identity));
  // And a file made with scrypt cannot be opened where scrypt is missing.
  store.setPin("1234");
  assert.equal(
    JSON.parse(readFileSync(path.join(dir, "identity.json"), "utf8")).sealed.kdf,
    "scrypt"
  );
  try {
    crypto.scryptSync = undefined;
    const old = createIdentityStore({ dir, sharedFile: path.join(dir, "none.json") });
    assert.throws(() => old.unlock("1234"), { code: "KDF_UNAVAILABLE" });
  } finally {
    crypto.scryptSync = real;
  }
});

test("a backup under a passphrase round trips, and the wrong passphrase is BAD_PASSWORD", () => {
  const dir = tempDir("os-id-");
  const identity = testIdentity();
  const store = createIdentityStore({ dir, sharedFile: path.join(dir, "none.json") });
  assert.throws(() => store.exportBackup("a long secret phrase"), { code: "NO_IDENTITY" });
  store.importFromHandoff(handoff(identity, Buffer.alloc(32, 2)), Buffer.alloc(32, 2));
  const backup = store.exportBackup("correct horse battery");
  assert.equal(JSON.parse(backup.toString()).v, 1);
  assert.doesNotMatch(backup.toString(), /PRIVATE KEY/);
  const other = createIdentityStore({
    dir: tempDir("os-id-"),
    sharedFile: path.join(dir, "none.json")
  });
  assert.throws(() => other.importBackup(backup, "wrong passphrase!"), { code: "BAD_PASSWORD" });
  assert.equal(other.loadIdentity(), null);
  assert.deepEqual(chains(other.importBackup(backup, "correct horse battery")), chains(identity));
  assert.deepEqual(chains(other.loadIdentity()), chains(identity));
  // Like any other way in: never over a certificate the store has, never one that did not sign it.
  assert.throws(() => other.importBackup(backup, "correct horse battery"), {
    code: "IDENTITY_EXISTS"
  });
  const foreign = createIdentityStore({
    dir: tempDir("os-id-"),
    sharedFile: path.join(dir, "none.json"),
    ownAuthorCert: () => Buffer.from("another author")
  });
  assert.throws(() => foreign.importBackup(backup, "correct horse battery"), {
    code: "IDENTITY_NOT_OURS"
  });
});

test("a PIN file without its kdf is pbkdf2, one without its salt or a store without a PIN unlocks nothing", () => {
  const dir = tempDir("os-id-");
  const identity = testIdentity();
  const file = path.join(dir, "identity.json");
  const store = createIdentityStore({ dir, sharedFile: path.join(dir, "none.json") });
  store.importFromHandoff(handoff(identity, Buffer.alloc(32, 1)), Buffer.alloc(32, 1));
  // No certificate, or no PIN set: unlocking is a no-op.
  const empty = createIdentityStore({
    dir: tempDir("os-id-"),
    sharedFile: path.join(dir, "none.json")
  });
  empty.unlock("9999");
  assert.equal(empty.loadIdentity(), null);
  store.unlock("9999");
  assert.deepEqual(chains(store.loadIdentity()), chains(identity));
  const real = crypto.scryptSync;
  try {
    crypto.scryptSync = undefined;
    store.setPin("1234");
  } finally {
    crypto.scryptSync = real;
  }
  const saved = JSON.parse(readFileSync(file, "utf8"));
  delete saved.sealed.kdf;
  writeFileSync(file, JSON.stringify(saved));
  const older = createIdentityStore({ dir, sharedFile: path.join(dir, "none.json") });
  older.unlock("1234");
  assert.deepEqual(chains(older.loadIdentity()), chains(identity));
  delete saved.sealed.salt;
  writeFileSync(file, JSON.stringify(saved));
  const saltless = createIdentityStore({ dir, sharedFile: path.join(dir, "none.json") });
  assert.throws(() => saltless.unlock("1234"), { code: "BAD_PASSWORD" });
});

test("a damaged certificate file reads as no certificate, and a backup that is not one is refused", () => {
  const dir = tempDir("os-id-");
  writeFileSync(
    path.join(dir, "identity.json"),
    JSON.stringify({ v: 1, pin: false, plain: { author: { key: 7, chain: [] } } })
  );
  const store = createIdentityStore({ dir, sharedFile: path.join(dir, "none.json") });
  assert.equal(store.loadIdentity(), null);
  assert.equal(store.status().signsApps, false);
  for (const text of ["not json", JSON.stringify({ v: 2 })]) {
    assert.throws(() => store.importBackup(Buffer.from(text), "a long passphrase"), {
      code: "UNSUPPORTED_IDENTITY_FORMAT"
    });
  }
  // A backup without its salt does not open with the right passphrase either.
  const source = createIdentityStore({
    dir: tempDir("os-id-"),
    sharedFile: path.join(dir, "none.json")
  });
  source.importFromHandoff(handoff(testIdentity(), Buffer.alloc(32, 3)), Buffer.alloc(32, 3));
  const backup = JSON.parse(source.exportBackup("correct horse battery").toString());
  delete backup.salt;
  assert.throws(
    () => store.importBackup(Buffer.from(JSON.stringify(backup)), "correct horse battery"),
    {
      code: "BAD_PASSWORD"
    }
  );
});

test("a shared copy that cannot be deleted is reported as kept", () => {
  const dir = tempDir("os-id-");
  const shareDir = path.join(dir, "share");
  require("node:fs").mkdirSync(shareDir);
  const shared = tizenbrewConfig(shareDir);
  const own = path.join(dir, "private");
  require("node:fs").mkdirSync(own);
  const store = createIdentityStore({ dir: own, sharedFile: shared, deviceIdsOf: forTv });
  store.adoptTizenBrewInstallerIdentity(CHECK);
  chmodSync(shareDir, 0o555);
  try {
    assert.equal(store.removeSharedCopy(), false);
    assert.equal(existsSync(shared), true);
  } finally {
    chmodSync(shareDir, 0o755);
  }
});

test("TizenBrew Installer's certificate is adopted into the store's own folder", () => {
  const dir = tempDir("os-id-");
  const shared = tizenbrewConfig(dir);
  const own = path.join(dir, "private");
  require("node:fs").mkdirSync(own);
  const store = createIdentityStore({ dir: own, sharedFile: shared, deviceIdsOf: forTv });
  assert.equal(store.status().sharedCopyPresent, true);
  assert.equal(store.status().signsApps, false);
  const identity = testIdentity();
  const adopted = store.adoptTizenBrewInstallerIdentity(CHECK);
  assert.deepEqual(chains(adopted), chains(identity));
  assert.equal(statSync(path.join(own, "identity.json")).mode & 0o777, 0o600);
  assert.equal(
    createIdentityStore({ dir: own, sharedFile: shared }).loadIdentity().author.keyPem,
    identity.author.keyPem
  );
  const status = store.status();
  assert.equal(status.signsApps, true);
  assert.equal(status.sharedCopyPresent, true);
  assert.ok(Date.parse(status.validUntil) > Date.parse("2030-01-01"));
  assert.ok(Array.isArray(status.deviceIds));
  // The shared copy goes only on request, and only because the store has its own.
  assert.equal(store.removeSharedCopy(), true);
  assert.equal(existsSync(shared), false);
  assert.equal(store.status().sharedCopyPresent, false);
  assert.equal(store.removeSharedCopy(), false);
});

test("the shared copy is kept while the store has no certificate of its own", () => {
  const dir = tempDir("os-id-");
  const shared = tizenbrewConfig(dir);
  const store = createIdentityStore({ dir: path.join(dir, "empty"), sharedFile: shared });
  assert.equal(store.removeSharedCopy(), false);
  assert.equal(existsSync(shared), true);
});

test("an unreadable or incomplete TizenBrew Installer file is a clear error", () => {
  const dir = tempDir("os-id-");
  const store = createIdentityStore({
    dir,
    sharedFile: path.join(dir, "missing.json"),
    deviceIdsOf: forTv
  });
  assert.throws(() => store.adoptTizenBrewInstallerIdentity(CHECK), { code: "NO_IDENTITY" });
  const partial = path.join(dir, "partial.json");
  writeFileSync(partial, JSON.stringify({ authorCert: "x" }));
  assert.throws(() => store.adoptTizenBrewInstallerIdentity(CHECK, partial), {
    code: "UNSUPPORTED_IDENTITY_FORMAT"
  });
  const wrong = tizenbrewConfig(dir);
  writeFileSync(
    wrong,
    JSON.stringify({ ...JSON.parse(readFileSync(wrong, "utf8")), password: "nope" })
  );
  assert.throws(() => store.adoptTizenBrewInstallerIdentity(CHECK, wrong), {
    code: "BAD_PASSWORD"
  });
});

test("a shared certificate is taken only when it is for this TV and has not expired", () => {
  const dir = tempDir("os-id-");
  const shared = tizenbrewConfig(dir);
  const make = (extra) =>
    createIdentityStore({ dir: path.join(dir, "p" + Math.random()), sharedFile: shared, ...extra });
  const other = make({ deviceIdsOf: () => ["SOMEOTHERTV"] });
  assert.throws(() => other.adoptTizenBrewInstallerIdentity(CHECK), { code: "IDENTITY_OTHER_TV" });
  assert.equal(other.status().present, false);
  const none = make({ deviceIdsOf: () => [] });
  assert.throws(() => none.adoptTizenBrewInstallerIdentity(CHECK), { code: "IDENTITY_OTHER_TV" });
  const late = { ...CHECK, now: new Date("2050-01-01T00:00:00Z") };
  assert.throws(() => make({ deviceIdsOf: forTv }).adoptTizenBrewInstallerIdentity(late), {
    code: "IDENTITY_EXPIRED"
  });
  assert.ok(make({ deviceIdsOf: forTv }).adoptTizenBrewInstallerIdentity(CHECK));
});

test("the shared file is read as untrusted: not a link, not a FIFO, not huge", () => {
  const dir = tempDir("os-id-");
  const real = tizenbrewConfig(dir);
  const store = createIdentityStore({
    dir: path.join(dir, "own"),
    sharedFile: real,
    deviceIdsOf: forTv
  });
  const link = path.join(dir, "link.json");
  require("node:fs").symlinkSync(real, link);
  assert.throws(() => store.adoptTizenBrewInstallerIdentity(CHECK, link), { code: "NO_IDENTITY" });
  const fifo = path.join(dir, "fifo.json");
  require("node:child_process").execFileSync("mkfifo", [fifo]);
  assert.throws(() => store.adoptTizenBrewInstallerIdentity(CHECK, fifo), { code: "NO_IDENTITY" });
  const big = path.join(dir, "big.json");
  writeFileSync(big, " ".repeat(300 * 1024));
  assert.throws(() => store.adoptTizenBrewInstallerIdentity(CHECK, big), { code: "NO_IDENTITY" });
});

test("a short backup passphrase and a truncated GCM tag or IV are refused", () => {
  const dir = tempDir("os-id-");
  const store = createIdentityStore({ dir, sharedFile: path.join(dir, "none.json") });
  const identity = testIdentity();
  const key = Buffer.alloc(32, 3);
  store.importFromHandoff(handoff(identity, key), key);
  assert.throws(() => store.exportBackup(""), { code: "BAD_REQUEST" });
  assert.throws(() => store.exportBackup("too short"), { code: "BAD_REQUEST" });
  const file = JSON.parse(handoff(identity, key).toString());
  const short = { ...file, tag: Buffer.from(file.tag, "base64").subarray(0, 4).toString("base64") };
  assert.throws(() => store.importFromHandoff(Buffer.from(JSON.stringify(short)), key), {
    code: "UNSUPPORTED_IDENTITY_FORMAT"
  });
  const iv = { ...file, iv: Buffer.alloc(16).toString("base64") };
  assert.throws(() => store.importFromHandoff(Buffer.from(JSON.stringify(iv)), key), {
    code: "UNSUPPORTED_IDENTITY_FORMAT"
  });
});

test("a certificate that did not sign the store is not adopted, and a kept one is never replaced", () => {
  const dir = tempDir("os-id-");
  const shared = tizenbrewConfig(dir);
  const own = path.join(dir, "private");
  require("node:fs").mkdirSync(own);
  const foreign = createIdentityStore({
    dir: own,
    sharedFile: shared,
    deviceIdsOf: forTv,
    ownAuthorCert: () => Buffer.from("another author")
  });
  assert.throws(() => foreign.adoptTizenBrewInstallerIdentity(CHECK), {
    code: "IDENTITY_NOT_OURS"
  });
  assert.equal(foreign.status().present, false);
  const ours = createIdentityStore({
    dir: own,
    sharedFile: shared,
    deviceIdsOf: forTv,
    ownAuthorCert: () => testIdentity().author.chain[0]
  });
  assert.ok(ours.adoptTizenBrewInstallerIdentity(CHECK));
  assert.throws(() => ours.adoptTizenBrewInstallerIdentity(CHECK), { code: "IDENTITY_EXISTS" });
  assert.throws(
    () => ours.importFromHandoff(handoff(testIdentity(), Buffer.alloc(32, 1)), Buffer.alloc(32, 1)),
    {
      code: "IDENTITY_EXISTS"
    }
  );
});
