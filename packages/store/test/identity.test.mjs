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
const { readAuthorCsr } = require("@tizenshelf/core/dist/samsung-cert");
const { parseCsr, parseCertificate } = require("@tizenshelf/core/dist/x509");

const fixtures = path.join(here, "..", "..", "core", "test", "fixtures");

const chains = (identity) => ({
  author: identity.author.chain.map((der) => der.toString("base64")),
  distributor: identity.distributor.chain.map((der) => der.toString("base64"))
});

function handoff(identity, key, change = (plain) => plain) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const wrap = (part) => ({
    key: part.keyPem,
    chain: chains({ author: part, distributor: part }).author
  });
  const data = Buffer.concat([
    cipher.update(
      JSON.stringify(
        change({ author: wrap(identity.author), distributor: wrap(identity.distributor) })
      )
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

test("a damaged certificate file reads as no certificate", () => {
  const dir = tempDir("os-id-");
  writeFileSync(
    path.join(dir, "identity.json"),
    JSON.stringify({ v: 1, pin: false, plain: { author: { key: 7, chain: [] } } })
  );
  const store = createIdentityStore({ dir, sharedFile: path.join(dir, "none.json") });
  assert.equal(store.loadIdentity(), null);
  assert.equal(store.status().signsApps, false);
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

test("a handoff with a truncated GCM tag or IV is refused", () => {
  const dir = tempDir("os-id-");
  const store = createIdentityStore({ dir, sharedFile: path.join(dir, "none.json") });
  const identity = testIdentity();
  const key = Buffer.alloc(32, 3);
  store.importFromHandoff(handoff(identity, key), key);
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

test("the store makes a certificate request on its kept key, and none without a certificate", () => {
  const dir = tempDir("os-id-");
  const store = createIdentityStore({ dir, sharedFile: path.join(dir, "none.json") });
  assert.equal(store.authorCsr(), null);
  const identity = testIdentity();
  const key = crypto.randomBytes(32);
  store.importFromHandoff(handoff(identity, key), key);
  const csr = readAuthorCsr(store.authorCsr());
  assert.deepEqual(parseCsr(csr).publicKey, parseCertificate(identity.author.chain[0]).publicKey);
});

test("a renewal replaces the certificate and keeps the author key, only for that key", () => {
  const dir = tempDir("os-id-");
  const identity = testIdentity();
  const key = crypto.randomBytes(32);
  const store = createIdentityStore({ dir, sharedFile: path.join(dir, "none.json") });
  const renewal = (chain) => (plain) => ({
    renewal: true,
    author: { chain },
    distributor: plain.author
  });
  const { author, distributor } = chains(identity);
  // No key on the TV yet: there is nothing to renew.
  assert.throws(() => store.importFromHandoff(handoff(identity, key, renewal(author)), key), {
    code: "IDENTITY_NOT_OURS"
  });
  store.importFromHandoff(handoff(identity, key), key);
  // The distributor's certificate carries another key than the author's.
  assert.throws(() => store.importFromHandoff(handoff(identity, key, renewal(distributor)), key), {
    code: "IDENTITY_NOT_OURS"
  });
  assert.throws(() => store.importFromHandoff(handoff(identity, key), key), {
    code: "IDENTITY_EXISTS"
  });
  const taken = store.importFromHandoff(handoff(identity, key, renewal(author)), key);
  assert.equal(taken.author.keyPem, identity.author.keyPem);
  assert.deepEqual(chains(taken).distributor, author);
  const again = createIdentityStore({ dir, sharedFile: path.join(dir, "none.json") });
  assert.equal(again.loadIdentity().distributor.keyPem, identity.author.keyPem);
});

test("a renewal under another Samsung account is taken, and a full disk leaves the certificate before it", (t) => {
  const dir = tempDir("os-id-");
  const identity = testIdentity();
  const key = crypto.randomBytes(32);
  const store = createIdentityStore({ dir, sharedFile: path.join(dir, "none.json") });
  store.importFromHandoff(handoff(identity, key), key);
  // The same key in a certificate for another name, as Samsung makes it for another account.
  const leaf = identity.author.chain[0].toString("binary");
  const other = Buffer.from(leaf.replaceAll("Nuvio Test author", "Another person   "), "binary");
  assert.equal(other.equals(identity.author.chain[0]), false);
  const sent = handoff(identity, key, (plain) => ({
    renewal: true,
    author: { chain: [other.toString("base64")] },
    distributor: plain.distributor
  }));
  const saved = () =>
    createIdentityStore({ dir, sharedFile: path.join(dir, "none.json") }).loadIdentity().author;

  const full = t.mock.method(require("node:fs"), "writeFileSync", () => {
    throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
  });
  assert.throws(() => store.importFromHandoff(sent, key), { code: "ENOSPC" });
  full.mock.restore();
  for (const author of [store.loadIdentity().author, saved()]) {
    assert.ok(author.chain[0].equals(identity.author.chain[0]), "the one before still signs");
  }

  store.importFromHandoff(sent, key);
  assert.ok(saved().chain[0].equals(other));
  assert.equal(saved().keyPem, identity.author.keyPem);
});
