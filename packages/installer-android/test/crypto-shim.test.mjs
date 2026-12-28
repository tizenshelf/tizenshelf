import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { build } from "esbuild";
import { bundleOptions } from "../scripts/bundle.mjs";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const fixtures = path.join(here, "..", "..", "core", "test", "fixtures");
const core = require("@tizenshelf/core");
const { parseCsr, publicKeyPem } = core.x509;

// The shim as the app bundles it, with the browser Buffer, loaded as a CommonJS module.
async function loadShim() {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(process.env.TMPDIR ?? "/tmp"), "os-shim-"));
  const out = path.join(dir, "crypto.cjs");
  await build({
    ...bundleOptions(path.join(here, "..", "src", "shims", "crypto.ts"), out),
    format: "cjs"
  });
  const shim = require(out);
  fs.rmSync(dir, { recursive: true, force: true });
  return shim;
}

const hex = (value) => Buffer.from(value).toString("hex");
const inputs = ["", "abc", "ünïcödé", crypto.randomBytes(1000), crypto.randomBytes(129)];

test("the crypto shim gives the bytes of Node's crypto", async (t) => {
  const shim = await loadShim();

  await t.test("hashes", () => {
    for (const name of ["sha1", "sha256", "sha512", "SHA256"]) {
      for (const input of inputs) {
        assert.equal(
          shim.createHash(name).update(input).digest("hex"),
          crypto.createHash(name).update(input).digest("hex")
        );
      }
      const node = crypto.createHash(name).update("ab").update(Buffer.from("cd")).digest();
      const ours = shim.createHash(name).update("ab").update(Buffer.from("cd")).digest();
      assert.equal(hex(ours), hex(node));
      assert.equal(
        shim.createHash(name).update("abc").digest("base64"),
        crypto.createHash(name).update("abc").digest("base64")
      );
    }
    assert.throws(() => shim.createHash("md5"));
  });

  await t.test("HMAC, and the recorded handoff exchange", () => {
    const file = path.join(fixtures, "handoff-exchange.json");
    const recorded = JSON.parse(fs.readFileSync(file, "utf8"));
    const own = shim.createECDH("prime256v1");
    own.setPrivateKey(recorded.installer.private, "hex");
    assert.equal(hex(own.getPublicKey()), recorded.installer.public);
    // Its first byte is a zero, which stays.
    const shared = own.computeSecret(Buffer.from(recorded.store.public, "hex"));
    assert.equal(hex(shared), recorded.shared);
    assert.equal(
      shim
        .createHmac("sha256", Buffer.from(recorded.seal, "hex"))
        .update("ack" + recorded.serveId)
        .digest("hex"),
      recorded.ack
    );
    const theirs = crypto.createECDH("prime256v1");
    theirs.generateKeys();
    const pub = own.generateKeys();
    assert.equal(hex(own.computeSecret(theirs.getPublicKey())), hex(theirs.computeSecret(pub)));
    assert.throws(() => own.computeSecret(Buffer.alloc(65, 4)), "a point off the curve");
    assert.throws(() => shim.createECDH("secp256k1"));
  });

  await t.test("pbkdf2", () => {
    for (const digest of ["sha1", "sha256"]) {
      for (const [password, salt, rounds, length] of [
        ["password", crypto.randomBytes(8), 2048, 16],
        ["pässwörd", crypto.randomBytes(16), 1, 32],
        ["", crypto.randomBytes(16), 10, 24]
      ]) {
        assert.equal(
          hex(shim.pbkdf2Sync(password, salt, rounds, length, digest)),
          hex(crypto.pbkdf2Sync(password, salt, rounds, length, digest))
        );
      }
    }
  });

  await t.test("aes-256-gcm both ways", () => {
    for (const input of inputs) {
      const key = crypto.randomBytes(32);
      const iv = crypto.randomBytes(12);
      const node = crypto.createCipheriv("aes-256-gcm", key, iv);
      const nodeData = Buffer.concat([node.update(input), node.final()]);
      const ours = shim.createCipheriv("aes-256-gcm", key, iv);
      const ourData = Buffer.concat([ours.update(input), ours.final()]);
      assert.equal(hex(ourData), hex(nodeData));
      assert.equal(hex(ours.getAuthTag()), hex(node.getAuthTag()));

      const opener = shim.createDecipheriv("aes-256-gcm", key, iv);
      opener.setAuthTag(node.getAuthTag());
      const opened = Buffer.concat([opener.update(nodeData), opener.final()]);
      assert.equal(hex(opened), hex(Buffer.from(input)));

      const forged = Buffer.from(node.getAuthTag());
      forged[0] ^= 1;
      const bad = shim.createDecipheriv("aes-256-gcm", key, iv);
      bad.setAuthTag(forged);
      bad.update(nodeData);
      assert.throws(() => bad.final());
    }
  });

  await t.test("aes-cbc and 3des-cbc as Node", () => {
    for (const [name, keyLength, ivLength] of [
      ["aes-128-cbc", 16, 16],
      ["aes-192-cbc", 24, 16],
      ["aes-256-cbc", 32, 16],
      ["des-ede3-cbc", 24, 8]
    ]) {
      for (const input of inputs) {
        const key = crypto.randomBytes(keyLength);
        const iv = crypto.randomBytes(ivLength);
        const node = crypto.createCipheriv(name, key, iv);
        const sealed = Buffer.concat([node.update(input), node.final()]);
        const opener = shim.createDecipheriv(name, key, iv);
        const opened = Buffer.concat([opener.update(sealed), opener.final()]);
        assert.equal(hex(opened), hex(Buffer.from(input)));
        if (name.startsWith("aes")) {
          const ours = shim.createCipheriv(name, key, iv);
          assert.equal(hex(Buffer.concat([ours.update(input), ours.final()])), hex(sealed));
        }
      }
      // A last block whose padding byte is 0 or too large is refused, as by OpenSSL.
      for (const pad of [0, ivLength + 1]) {
        const key = crypto.randomBytes(keyLength);
        const iv = crypto.randomBytes(ivLength);
        const node = crypto.createCipheriv(name, key, iv).setAutoPadding(false);
        const sealed = Buffer.concat([node.update(Buffer.alloc(ivLength * 2, pad)), node.final()]);
        const nodeOpen = crypto.createDecipheriv(name, key, iv);
        nodeOpen.update(sealed);
        assert.throws(() => nodeOpen.final());
        const ours = shim.createDecipheriv(name, key, iv);
        ours.update(sealed);
        assert.throws(() => ours.final());
      }
    }
    assert.throws(() =>
      shim.createDecipheriv("aes-128-cbc", crypto.randomBytes(32), Buffer.alloc(16))
    );
    assert.throws(() =>
      shim.createDecipheriv("aes-128-ecb", crypto.randomBytes(16), Buffer.alloc(0))
    );
  });

  await t.test("RSA-SHA512 signatures with the fixture keys and a fresh key", () => {
    const { password } = JSON.parse(
      fs.readFileSync(path.join(fixtures, "identities.json"), "utf8")
    );
    const keys = ["author-forge.p12", "distributor-forge.p12", "author-3des.p12"].map(
      (name) => core.readPkcs12(fs.readFileSync(path.join(fixtures, name)), password).keyPem
    );
    keys.push(
      crypto.generateKeyPairSync("rsa", {
        modulusLength: 2048,
        privateKeyEncoding: { type: "pkcs8", format: "pem" },
        publicKeyEncoding: { type: "spki", format: "pem" }
      }).privateKey
    );
    for (const key of keys) {
      for (const input of inputs) {
        assert.equal(
          shim.createSign("RSA-SHA512").update(input).sign(key, "base64"),
          crypto.createSign("RSA-SHA512").update(input).sign(key, "base64")
        );
      }
      assert.equal(
        hex(shim.createSign("RSA-SHA512").update("a").update("b").sign(key)),
        hex(crypto.createSign("RSA-SHA512").update("ab").sign(key))
      );
    }
    assert.throws(() => shim.createSign("RSA-SHA256"));
  });

  await t.test("RSA-SHA512 checks, as for the request of a store on the TV", async () => {
    const [keys, other] = await Promise.all([
      core.samsungCert.generateKeyPair(),
      core.samsungCert.generateKeyPair()
    ]);
    const { info, publicKey, signature } = parseCsr(core.samsungCert.buildAuthorCsr(keys));
    const check = (data, spki, sign) =>
      shim.createVerify("RSA-SHA512").update(data).verify(publicKeyPem(spki), sign);
    assert.equal(check(info, publicKey, signature), true);
    assert.equal(check(Buffer.concat([info, Buffer.alloc(1)]), publicKey, signature), false);
    assert.equal(
      check(info, parseCsr(core.samsungCert.buildAuthorCsr(other)).publicKey, signature),
      false
    );
    const changed = Buffer.from(signature);
    changed[100] ^= 1;
    assert.equal(check(info, publicKey, changed), false);
    assert.equal(check(info, publicKey, signature.subarray(1)), false);
  });

  await t.test("ECDSA checks as Node's, on P-256 and P-384", () => {
    for (const [curve, hash] of [
      ["prime256v1", "sha256"],
      ["secp384r1", "sha384"]
    ]) {
      const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: curve });
      const pem = publicKey.export({ type: "spki", format: "pem" });
      for (const input of inputs) {
        const signature = crypto.createSign(hash).update(input).sign(privateKey);
        assert.equal(shim.createVerify(hash).update(input).verify(pem, signature), true);
        assert.equal(
          shim
            .createVerify(hash)
            .update(input + "x")
            .verify(pem, signature),
          false
        );
      }
    }
  });

  await t.test("random bytes", () => {
    const one = shim.randomBytes(32);
    assert.equal(one.length, 32);
    assert.notEqual(hex(one), hex(shim.randomBytes(32)));
  });
});
