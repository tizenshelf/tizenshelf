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
  const store = createIdentityStore({ dir: own, sharedFile: shared });
  const key = Buffer.alloc(32, 7);
  store.importFromHandoff(handoff(testIdentity(), key), key);
  chmodSync(shareDir, 0o555);
  try {
    assert.equal(store.removeSharedCopy(), false);
    assert.equal(existsSync(shared), true);
  } finally {
    chmodSync(shareDir, 0o755);
  }
});

test("TizenBrew Installer's shared copy goes only on request, once the store has its own certificate", () => {
  const dir = tempDir("os-id-");
  const shared = tizenbrewConfig(dir);
  const own = path.join(dir, "private");
  require("node:fs").mkdirSync(own);
  const store = createIdentityStore({ dir: own, sharedFile: shared });
  assert.equal(store.status().sharedCopyPresent, true);
  // The store never takes the shared copy: it stays without a certificate.
  assert.equal(store.status().present, false);
  const key = Buffer.alloc(32, 7);
  store.importFromHandoff(handoff(testIdentity(), key), key);
  assert.equal(statSync(path.join(own, "identity.json")).mode & 0o777, 0o600);
  assert.equal(store.status().sharedCopyPresent, true);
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

test("a handoff certificate that did not sign the store is refused, and a kept one is never replaced", () => {
  const own = tempDir("os-id-");
  const key = Buffer.alloc(32, 1);
  const foreign = createIdentityStore({
    dir: own,
    ownAuthorCert: () => Buffer.from("another author")
  });
  assert.throws(() => foreign.importFromHandoff(handoff(testIdentity(), key), key), {
    code: "IDENTITY_NOT_OURS"
  });
  assert.equal(foreign.status().present, false);
  const ours = createIdentityStore({
    dir: own,
    ownAuthorCert: () => testIdentity().author.chain[0]
  });
  assert.ok(ours.importFromHandoff(handoff(testIdentity(), key), key));
  assert.throws(() => ours.importFromHandoff(handoff(testIdentity(), key), key), {
    code: "IDENTITY_EXISTS"
  });
});
