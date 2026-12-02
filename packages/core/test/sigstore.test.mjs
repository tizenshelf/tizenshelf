import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import test from "node:test";

// Bundles from a local stand-in for Fulcio and Rekor (catalog-tools' localSigstore), bent one
// field at a time, and one real bundle from the public-good instance in fixtures/sigstore/,
// signed by our own .github/workflows/sigstore-fixtures.yml with that workflow's identity as
// its policy. The sigstore step of ci.yml also signs and verifies live on every run.
const require = createRequire(import.meta.url);
const __dirname_ = new URL(".", import.meta.url).pathname;
const core = require("../dist/index.js");
const { localSigstore } = require("../../catalog-tools/dist/index.js");
const { verifyBundle, CATALOG_SIGNERS } = core;

const DATA = Buffer.from('{"_type":"timestamp","version":1}');

test("a local bundle for the catalog's workflow verifies", () => {
  const local = localSigstore();
  for (const identity of CATALOG_SIGNERS.identities) {
    const bundle = local.sign(DATA, { identity });
    assert.equal(verifyBundle(bundle, DATA, local.trustedRoot, CATALOG_SIGNERS).identity, identity);
  }
});

test("a bundle over other bytes, or under the wrong log key or CA, does not verify", () => {
  const local = localSigstore();
  const bundle = local.sign(DATA);
  const flipped = Buffer.from(DATA);
  flipped[0] ^= 1;
  assert.throws(() => verifyBundle(bundle, flipped, local.trustedRoot, CATALOG_SIGNERS), {
    code: "BAD_SIGNATURE"
  });
  const other = localSigstore().trustedRoot;
  const wrongLog = { ...local.trustedRoot, tlogs: other.tlogs };
  assert.throws(
    () => verifyBundle(bundle, DATA, wrongLog, CATALOG_SIGNERS),
    /transparency log key/
  );
  const wrongCa = { ...local.trustedRoot, certificateAuthorities: other.certificateAuthorities };
  assert.throws(() => verifyBundle(bundle, DATA, wrongCa, CATALOG_SIGNERS), /Fulcio CA/);
});

test("another workflow, branch, issuer, repository or ref is the wrong signer", () => {
  const local = localSigstore();
  const catalog = "https://github.com/tizenshelf/tizenshelf-catalog";
  for (const options of [
    { identity: catalog + "/.github/workflows/scan.yml@refs/heads/main" },
    { identity: catalog + "/.github/workflows/publish.yml@refs/heads/attacker" },
    { identity: catalog + "/.github/workflows/publish.yml@refs/pull/7/merge" },
    { identity: "https://github.com/someone/fork/.github/workflows/publish.yml@refs/heads/main" },
    { issuer: "https://accounts.google.com" },
    { issuer: null },
    // The catalog's publish.yml called as a reusable workflow from another repository.
    { repository: "https://github.com/someone/caller" },
    { repository: null },
    { ref: "refs/heads/attacker" }
  ]) {
    assert.throws(
      () => verifyBundle(local.sign(DATA, options), DATA, local.trustedRoot, CATALOG_SIGNERS),
      { code: "WRONG_SIGNER" },
      JSON.stringify(options)
    );
  }
});

test("a certificate not valid at the integrated time, or not for code signing, is refused", () => {
  const local = localSigstore();
  const at = 1_800_000_000;
  for (const options of [
    { integratedTime: at, notBefore: at - 1200, notAfter: at - 600 },
    { integratedTime: at, notBefore: at + 1, notAfter: at + 600 },
    { codeSigning: false }
  ]) {
    assert.throws(
      () => verifyBundle(local.sign(DATA, options), DATA, local.trustedRoot, CATALOG_SIGNERS),
      { code: "BAD_SIGNATURE" },
      JSON.stringify(options)
    );
  }
});

// Changes one part of a fresh local bundle.
function bent(local, change) {
  const bundle = local.sign(DATA);
  change(bundle, bundle.verificationMaterial.tlogEntries[0]);
  return bundle;
}

test("a missing, forged or re-pointed signed entry timestamp is refused", () => {
  const local = localSigstore();
  const forger = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey;
  const check = (bundle, error) =>
    assert.throws(() => verifyBundle(bundle, DATA, local.trustedRoot, CATALOG_SIGNERS), error);
  check(
    bent(local, (bundle, entry) => delete entry.inclusionPromise),
    { code: "BAD_METADATA" }
  );
  check(
    bent(local, (bundle, entry) => {
      const fake = crypto.sign("sha256", Buffer.from("anything"), forger).toString("base64");
      entry.inclusionPromise.signedEntryTimestamp = fake;
    }),
    /signed entry timestamp/
  );
  // The integrated time is what the promise vouches for: moving it breaks the promise.
  check(
    bent(local, (bundle, entry) => {
      entry.integratedTime = String(Number(entry.integratedTime) + 60);
    }),
    /signed entry timestamp/
  );
  check(
    bent(local, (bundle, entry) => {
      entry.logIndex = String(Number(entry.logIndex) + 1);
    }),
    /signed entry timestamp/
  );
});

test("a missing inclusion proof or a checkpoint the log did not sign is refused", () => {
  const local = localSigstore();
  const check = (bundle, error) =>
    assert.throws(() => verifyBundle(bundle, DATA, local.trustedRoot, CATALOG_SIGNERS), error);
  check(
    bent(local, (bundle, entry) => delete entry.inclusionProof),
    { code: "BAD_METADATA" }
  );
  check(
    bent(local, (bundle, entry) => {
      const proof = entry.inclusionProof;
      proof.checkpoint.envelope = proof.checkpoint.envelope.replace(/ (\S+)\n$/, " AAAAAAAA\n");
    }),
    /checkpoint is not signed/
  );
  check(
    bent(local, (bundle, entry) => {
      entry.inclusionProof.treeSize = "2";
    }),
    /inclusion proof/
  );
});

test("a bundle by a CA and log the trusted root does not hold is refused", () => {
  const local = localSigstore();
  const other = localSigstore();
  assert.throws(() => verifyBundle(other.sign(DATA), DATA, local.trustedRoot, CATALOG_SIGNERS), {
    code: "BAD_SIGNATURE"
  });
  // The same keys give the same trusted root, so another process can sign for it.
  const again = localSigstore(local.keys);
  assert.ok(verifyBundle(again.sign(DATA), DATA, local.trustedRoot, CATALOG_SIGNERS));
});

test("a log entry for another signature, certificate or digest is refused", () => {
  const local = localSigstore();
  const otherEntry = local.sign(Buffer.from("other")).verificationMaterial.tlogEntries[0];
  const bundle = bent(local, (bundle) => {
    bundle.verificationMaterial.tlogEntries = [otherEntry];
  });
  assert.throws(() => verifyBundle(bundle, DATA, local.trustedRoot, CATALOG_SIGNERS), {
    code: "BAD_SIGNATURE"
  });
});

test("a bundle that is not shaped like one is BAD_METADATA, never a crash", () => {
  const local = localSigstore();
  for (const bundle of [
    null,
    [],
    "x",
    {},
    { mediaType: "application/vnd.dev.sigstore.bundle.v0.3+json" },
    bent(local, (bundle) => {
      bundle.verificationMaterial.tlogEntries.push(bundle.verificationMaterial.tlogEntries[0]);
    }),
    bent(local, (bundle) => {
      bundle.verificationMaterial.certificate.rawBytes = "not base64!";
    }),
    bent(local, (bundle, entry) => {
      entry.kindVersion.version = "0.0.2";
    })
  ]) {
    assert.throws(
      () => verifyBundle(bundle, DATA, local.trustedRoot, CATALOG_SIGNERS),
      (error) => ["BAD_METADATA", "BAD_CERTIFICATE"].includes(error.code),
      JSON.stringify(bundle)?.slice(0, 80)
    );
  }
});

test("a real public-good bundle from our fixtures workflow verifies, and only for its own bytes and signer", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const dir = path.join(__dirname_, "fixtures", "sigstore");
  const payload = fs.readFileSync(path.join(dir, "payload.txt"));
  const bundle = JSON.parse(fs.readFileSync(path.join(dir, "payload.txt.sigstore.json"), "utf8"));
  const policy = JSON.parse(fs.readFileSync(path.join(dir, "policy.json"), "utf8"));
  const trustedRoot = JSON.parse(
    fs.readFileSync(
      path.join(__dirname_, "..", "..", "store", "src", "service", "trusted-root.json"),
      "utf8"
    )
  );
  assert.equal(verifyBundle(bundle, payload, trustedRoot, policy).identity, policy.identities[0]);
  const flipped = Buffer.from(payload);
  flipped[0] ^= 1;
  assert.throws(() => verifyBundle(bundle, flipped, trustedRoot, policy), {
    code: "BAD_SIGNATURE"
  });
  // The catalog only trusts its own publish and timestamp workflows, never this one.
  assert.throws(() => verifyBundle(bundle, payload, trustedRoot, CATALOG_SIGNERS));
});

// Re-logs a bundle's entry the way a busy Rekor would: the entry at `index` in a tree of `size`
// leaves, with a real RFC 9162 inclusion path, a checkpoint and a signed entry timestamp signed
// again with the local log's key. `body` replaces the logged body first.
const sha = (...parts) => crypto.createHash("sha256").update(Buffer.concat(parts)).digest();
function treeHash(leaves) {
  if (leaves.length === 1) return leaves[0];
  let k = 1;
  while (k * 2 < leaves.length) k *= 2;
  return sha(Buffer.from([1]), treeHash(leaves.slice(0, k)), treeHash(leaves.slice(k)));
}
function auditPath(index, leaves) {
  if (leaves.length === 1) return [];
  let k = 1;
  while (k * 2 < leaves.length) k *= 2;
  return index < k
    ? [...auditPath(index, leaves.slice(0, k)), treeHash(leaves.slice(k))]
    : [...auditPath(index - k, leaves.slice(k)), treeHash(leaves.slice(0, k))];
}
function relog(local, bundle, { size = 1, index = 0, body, note: noteOf } = {}) {
  const logKey = crypto.createPrivateKey(local.keys.log);
  const logId = sha(crypto.createPublicKey(logKey).export({ type: "spki", format: "der" }));
  const entry = bundle.verificationMaterial.tlogEntries[0];
  if (body) entry.canonicalizedBody = body.toString("base64");
  const logged = Buffer.from(entry.canonicalizedBody, "base64");
  const promise = core.canonicalJson({
    body: entry.canonicalizedBody,
    integratedTime: Number(entry.integratedTime),
    logID: logId.toString("hex"),
    logIndex: Number(entry.logIndex)
  });
  entry.inclusionPromise.signedEntryTimestamp = crypto
    .sign("sha256", Buffer.from(promise), logKey)
    .toString("base64");
  const leaves = Array.from({ length: size }, (_, i) =>
    i === index ? sha(Buffer.from([0]), logged) : sha(Buffer.from([0]), Buffer.from("other " + i))
  );
  const rootHash = treeHash(leaves);
  const note = (noteOf ?? ((size, root) => `rekor.localhost - 1\n${size}\n${root}\n`))(
    size,
    rootHash.toString("base64")
  );
  const signature = Buffer.concat([
    logId.subarray(0, 4),
    crypto.sign("sha256", Buffer.from(note), logKey)
  ]);
  entry.inclusionProof = {
    logIndex: String(index),
    rootHash: rootHash.toString("base64"),
    treeSize: String(size),
    hashes: auditPath(index, leaves).map((hash) => hash.toString("base64")),
    checkpoint: { envelope: `${note}\n— rekor.localhost ${signature.toString("base64")}\n` }
  };
  return bundle;
}

test("an entry anywhere in a larger log is proven by its inclusion path", () => {
  const local = localSigstore();
  for (const size of [2, 3, 5, 7, 8, 13]) {
    for (let index = 0; index < size; index += 1) {
      const bundle = relog(local, local.sign(DATA), { size, index });
      assert.ok(
        verifyBundle(bundle, DATA, local.trustedRoot, CATALOG_SIGNERS),
        `${index} of ${size}`
      );
    }
  }
});

test("an inclusion path that is too long, too short, wrong or outside the tree is refused", () => {
  const local = localSigstore();
  const check = (change, message) => {
    const bundle = relog(local, local.sign(DATA), { size: 6, index: 4 });
    change(bundle.verificationMaterial.tlogEntries[0].inclusionProof);
    assert.throws(
      () => verifyBundle(bundle, DATA, local.trustedRoot, CATALOG_SIGNERS),
      { code: "BAD_SIGNATURE", message },
      String(message)
    );
  };
  check((proof) => proof.hashes.push(proof.hashes[0]), /too long/);
  check((proof) => proof.hashes.pop(), /too short/);
  check((proof) => proof.hashes.reverse(), /does not lead to the root hash/);
  check((proof) => (proof.logIndex = "6"), /index outside the tree/);
});

test("a checkpoint for another size or root, or without its blank line, is refused", () => {
  const local = localSigstore();
  for (const [note, message, code] of [
    [(size, root) => `rekor.localhost - 1\n${size + 1}\n${root}\n`, /another tree size/],
    [(size) => `rekor.localhost - 1\n${size}\n`, /another tree size/],
    [(size) => `rekor.localhost - 1\n${size}\n${"A".repeat(44)}\n`, /another root hash/],
    [(size, root) => `rekor.localhost - 1 ${size} ${root}`, /checkpoint/, "BAD_METADATA"]
  ]) {
    const bundle = relog(local, local.sign(DATA), { size: 3, index: 1, note });
    if (code) {
      const proof = bundle.verificationMaterial.tlogEntries[0].inclusionProof;
      proof.checkpoint.envelope = proof.checkpoint.envelope.replace("\n\n", "\n");
    }
    assert.throws(
      () => verifyBundle(bundle, DATA, local.trustedRoot, CATALOG_SIGNERS),
      { code: code ?? "BAD_SIGNATURE", message },
      String(message)
    );
  }
});

test("a logged body that is not JSON or not a hashedrekord is BAD_METADATA", () => {
  const local = localSigstore();
  const rekord = (bundle) =>
    JSON.parse(Buffer.from(bundle.verificationMaterial.tlogEntries[0].canonicalizedBody, "base64"));
  const intoto = local.sign(DATA);
  const body = Buffer.from(JSON.stringify({ ...rekord(intoto), kind: "intoto" }));
  for (const [bundle, message] of [
    [relog(local, local.sign(DATA), { body: Buffer.from("not json") }), /log entry body/],
    [relog(local, intoto, { body }), /log entry kind/]
  ]) {
    assert.throws(() => verifyBundle(bundle, DATA, local.trustedRoot, CATALOG_SIGNERS), {
      code: "BAD_METADATA",
      message
    });
  }
});

test("numbers may be JSON numbers; a time or index that is not a plain number is refused", () => {
  const local = localSigstore();
  const numeric = local.sign(DATA);
  const entry = numeric.verificationMaterial.tlogEntries[0];
  entry.integratedTime = Number(entry.integratedTime);
  entry.logIndex = Number(entry.logIndex);
  assert.ok(verifyBundle(numeric, DATA, local.trustedRoot, CATALOG_SIGNERS));
  for (const value of ["-5", "1e9", "12345678901234567"]) {
    const bundle = bent(local, (bundle, entry) => (entry.integratedTime = value));
    assert.throws(() => verifyBundle(bundle, DATA, local.trustedRoot, CATALOG_SIGNERS), {
      code: "BAD_METADATA",
      message: /integrated time/
    });
  }
});

test("an older bundle with its leaf in a certificate chain verifies; a longer chain does not", () => {
  const local = localSigstore();
  const chained = (extra) => {
    const bundle = local.sign(DATA);
    const material = bundle.verificationMaterial;
    material.x509CertificateChain = { certificates: [material.certificate, ...extra] };
    delete material.certificate;
    return bundle;
  };
  assert.ok(verifyBundle(chained([]), DATA, local.trustedRoot, CATALOG_SIGNERS));
  const ca = local.trustedRoot.certificateAuthorities[0].certChain.certificates[0];
  assert.throws(() => verifyBundle(chained([ca]), DATA, local.trustedRoot, CATALOG_SIGNERS), {
    code: "BAD_METADATA",
    message: /one leaf certificate/
  });
});

test("an unknown media type, a signature by another key or a non-list is refused", () => {
  const local = localSigstore();
  const check = (bundle, expected) =>
    assert.throws(() => verifyBundle(bundle, DATA, local.trustedRoot, CATALOG_SIGNERS), expected);
  check(
    bent(local, (bundle) => (bundle.mediaType = "application/vnd.dev.sigstore.bundle.v9+json")),
    { code: "BAD_METADATA", message: /media type/ }
  );
  const other = local.sign(DATA).messageSignature.signature;
  check(
    bent(local, (bundle) => (bundle.messageSignature.signature = other)),
    { code: "BAD_SIGNATURE", message: /not over the signed data/ }
  );
  check(
    bent(local, (bundle) => (bundle.verificationMaterial.tlogEntries = {})),
    { code: "BAD_METADATA", message: /log entries/ }
  );
});

test("trust is bounded by the validity windows of the log key and the CA", () => {
  const local = localSigstore();
  const bundle = local.sign(DATA);
  const at = Number(bundle.verificationMaterial.tlogEntries[0].integratedTime) * 1000;
  const iso = (ms) => new Date(ms).toISOString();
  const rootWith = (change) => {
    // A JSON copy: the local root shares one validity object between its log and CA.
    const root = JSON.parse(JSON.stringify(local.trustedRoot));
    change(root);
    return root;
  };
  const verify = (root) => verifyBundle(bundle, DATA, root, CATALOG_SIGNERS);
  // An end after the entry, or an explicit null end, still holds.
  assert.ok(verify(rootWith((root) => (root.tlogs[0].publicKey.validFor.end = iso(at + 1000)))));
  assert.ok(verify(rootWith((root) => (root.certificateAuthorities[0].validFor.end = null))));
  for (const [change, message] of [
    [(root) => (root.tlogs[0].publicKey.validFor.end = iso(at - 1000)), /transparency log key/],
    [(root) => (root.certificateAuthorities[0].validFor.end = iso(at - 1000)), /Fulcio CA/],
    [(root) => (root.certificateAuthorities[0].certChain.certificates = []), /Fulcio CA/],
    [(root) => (root.certificateAuthorities[0].validFor.start = "the beginning"), /validity start/]
  ]) {
    assert.throws(() => verify(rootWith(change)), { message }, String(message));
  }
});

// DER walking and writing, enough to re-issue a leaf with other extensions.
function derChildren(value) {
  const nodes = [];
  for (let at = 0; at < value.length;) {
    let length = value[at + 1];
    let start = at + 2;
    if (length & 0x80) {
      const count = length & 0x7f;
      length = value.readUIntBE(start, count);
      start += count;
    }
    nodes.push({
      tag: value[at],
      der: value.subarray(at, start + length),
      value: value.subarray(start, start + length)
    });
    at = start + length;
  }
  return nodes;
}
function derOf(tag, ...parts) {
  const body = Buffer.concat(parts);
  const length =
    body.length < 0x80
      ? [body.length]
      : body.length < 0x100
        ? [0x81, body.length]
        : [0x82, body.length >> 8, body.length & 0xff];
  return Buffer.concat([Buffer.from([tag, ...length]), body]);
}
const ISSUER_V1 = Buffer.from("060a2b0601040183bf300101", "hex");
const ISSUER_V2 = Buffer.from("060a2b0601040183bf300108", "hex");

// The bundle's leaf issued again by the local CA, with the OIDC issuer in Fulcio's old v1
// extension (the raw URL) instead of the v2 one, and the log entry made for it.
function withV1Issuer(local, issuer) {
  const bundle = local.sign(DATA);
  const material = bundle.verificationMaterial;
  const [tbs, algorithm] = derChildren(
    derChildren(Buffer.from(material.certificate.rawBytes, "base64"))[0].value
  );
  const fields = derChildren(tbs.value).map((field) => {
    if (field.tag !== 0xa3) return field.der;
    const extensions = derChildren(derChildren(field.value)[0].value).map((extension) =>
      derChildren(extension.value)[0].der.equals(ISSUER_V2)
        ? derOf(0x30, ISSUER_V1, derOf(0x04, Buffer.from(issuer)))
        : extension.der
    );
    return derOf(0xa3, derOf(0x30, ...extensions));
  });
  const newTbs = derOf(0x30, ...fields);
  const signature = crypto.sign("sha256", newTbs, crypto.createPrivateKey(local.keys.ca));
  const leaf = derOf(0x30, newTbs, algorithm.der, derOf(0x03, Buffer.from([0]), signature));
  material.certificate.rawBytes = leaf.toString("base64");
  const entry = material.tlogEntries[0];
  const body = JSON.parse(Buffer.from(entry.canonicalizedBody, "base64"));
  const pem = `-----BEGIN CERTIFICATE-----\n${leaf.toString("base64")}\n-----END CERTIFICATE-----\n`;
  body.spec.signature.publicKey.content = Buffer.from(pem).toString("base64");
  return relog(local, bundle, { body: Buffer.from(JSON.stringify(body)) });
}

test("an older certificate naming its OIDC issuer in the v1 extension is read", () => {
  const local = localSigstore();
  const good = withV1Issuer(local, CATALOG_SIGNERS.issuer);
  assert.ok(verifyBundle(good, DATA, local.trustedRoot, CATALOG_SIGNERS));
  assert.throws(
    () =>
      verifyBundle(
        withV1Issuer(local, "https://accounts.google.com"),
        DATA,
        local.trustedRoot,
        CATALOG_SIGNERS
      ),
    { code: "WRONG_SIGNER", message: /issuer https:\/\/accounts\.google\.com/ }
  );
});
