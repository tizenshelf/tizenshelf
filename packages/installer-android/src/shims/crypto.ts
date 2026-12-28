// SPDX-License-Identifier: GPL-3.0-only
// The part of Node's crypto that the engine calls in the page, built on @noble (audited) and des.js:
// hashes, HMAC, ECDH on P-256, PBKDF2, random bytes, AES-GCM, AES-CBC and 3DES-CBC (signing keys in PKCS#12 files),
// RSA-SHA512 signatures (widget signatures and the certificate request) and their check (the
// request that the store on the TV sends for a renewal), and ECDSA P-256 and P-384 checks (the Sigstore signature of the desktop installer's updates). Anything else throws.

import { cbc, gcm } from "@noble/ciphers/aes.js";
import { p256, p384 } from "@noble/curves/nist.js";
import { hmac } from "@noble/hashes/hmac.js";
import { sha1 } from "@noble/hashes/legacy.js";
import { pbkdf2 } from "@noble/hashes/pbkdf2.js";
import { sha256, sha384, sha512 } from "@noble/hashes/sha2.js";
import * as des from "des.js";

type Data = string | Uint8Array;

function bytes(data: Data, encoding?: BufferEncoding): Buffer {
  return typeof data === "string" ? Buffer.from(data, encoding ?? "utf8") : Buffer.from(data);
}

function output(out: Uint8Array, encoding?: BufferEncoding): Buffer | string {
  const buffer = Buffer.from(out);
  return encoding ? buffer.toString(encoding) : buffer;
}

const HASHES: Partial<Record<string, typeof sha1 | typeof sha256 | typeof sha512>> = {
  sha1,
  sha256,
  sha384,
  sha512
};

function hashFor(name: string): typeof sha1 | typeof sha256 | typeof sha512 {
  const hash = HASHES[name.toLowerCase()];
  if (!hash) throw new Error("Digest method not supported: " + name);
  return hash;
}

export function randomBytes(size: number): Buffer {
  return Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(size)));
}

class Hash {
  private readonly state;
  constructor(algorithm: string) {
    this.state = hashFor(algorithm).create();
  }
  update(data: Data, encoding?: BufferEncoding): this {
    this.state.update(bytes(data, encoding));
    return this;
  }
  digest(): Buffer;
  digest(encoding: BufferEncoding): string;
  digest(encoding?: BufferEncoding): Buffer | string {
    return output(this.state.digest(), encoding);
  }
}

export function createHash(algorithm: string): Hash {
  return new Hash(algorithm);
}

class Hmac {
  private readonly state;
  constructor(algorithm: string, key: Data) {
    this.state = hmac.create(hashFor(algorithm), bytes(key));
  }
  update(data: Data, encoding?: BufferEncoding): this {
    this.state.update(bytes(data, encoding));
    return this;
  }
  digest(): Buffer;
  digest(encoding: BufferEncoding): string;
  digest(encoding?: BufferEncoding): Buffer | string {
    return output(this.state.digest(), encoding);
  }
}

export function createHmac(algorithm: string, key: Data): Hmac {
  return new Hmac(algorithm, key);
}

/** A one-time key on P-256 for the second handoff exchange (docs/handoff.md). */
class Ecdh {
  private secret: Uint8Array = p256.utils.randomSecretKey();
  generateKeys(): Buffer {
    this.secret = p256.utils.randomSecretKey();
    return this.getPublicKey();
  }
  setPrivateKey(key: Data, encoding?: BufferEncoding): void {
    this.secret = bytes(key, encoding);
  }
  getPublicKey(): Buffer {
    return Buffer.from(p256.getPublicKey(this.secret, false));
  }
  /** The x coordinate of the shared point; throws for a key that is not on the curve. */
  computeSecret(theirs: Uint8Array): Buffer {
    return Buffer.from(p256.getSharedSecret(this.secret, theirs, false).subarray(1, 33));
  }
}

export function createECDH(curve: string): Ecdh {
  if (curve !== "prime256v1") throw new Error("Unsupported curve: " + curve);
  return new Ecdh();
}

export function pbkdf2Sync(
  password: Data,
  salt: Data,
  iterations: number,
  keylen: number,
  digest: string
): Buffer {
  return Buffer.from(
    pbkdf2(hashFor(digest), bytes(password), bytes(salt), { c: iterations, dkLen: keylen })
  );
}

const KEY_LENGTHS: Record<string, number> = {
  "aes-128-cbc": 16,
  "aes-192-cbc": 24,
  "aes-256-cbc": 32,
  "aes-256-gcm": 32,
  "des-ede3-cbc": 24
};

// 3DES-CBC with PKCS#7 padding checked as strictly as OpenSSL does (des.js accepts a pad of 0).
function desEde3Cbc(key: Buffer, iv: Buffer, data: Buffer, decrypt: boolean): Uint8Array {
  if (!decrypt) throw new Error("Only 3DES decryption is supported");
  const cipher = des.CBC.instantiate(des.EDE).create({ type: "decrypt", key, iv, padding: false });
  const out = Buffer.from([...cipher.update(data), ...cipher.final()]);
  const pad = out.length ? out[out.length - 1] : 0;
  if (pad < 1 || pad > 8 || !out.subarray(out.length - pad).every((b) => b === pad)) {
    throw new Error("bad decrypt");
  }
  return out.subarray(0, out.length - pad);
}

// The whole message is held until final(): the engine only seals and opens small records.
class Cipher {
  private readonly chunks: Buffer[] = [];
  private tag: Buffer | null = null;
  constructor(
    private readonly algorithm: string,
    private readonly key: Buffer,
    private readonly iv: Buffer,
    private readonly decrypt: boolean
  ) {
    const length = KEY_LENGTHS[algorithm.toLowerCase()];
    if (!length) throw new Error("Unsupported cipher: " + algorithm);
    if (key.length !== length) throw new Error("Invalid key length");
  }
  update(data: Data, encoding?: BufferEncoding): Buffer {
    this.chunks.push(bytes(data, encoding));
    return Buffer.alloc(0);
  }
  setAuthTag(tag: Uint8Array): this {
    this.tag = Buffer.from(tag);
    return this;
  }
  getAuthTag(): Buffer {
    if (!this.tag) throw new Error("No auth tag before final()");
    return this.tag;
  }
  final(): Buffer {
    const data = Buffer.concat(this.chunks);
    const name = this.algorithm.toLowerCase();
    if (name === "des-ede3-cbc")
      return Buffer.from(desEde3Cbc(this.key, this.iv, data, this.decrypt));
    if (name === "aes-256-gcm") {
      const box = gcm(this.key, this.iv);
      if (this.decrypt) {
        if (!this.tag) throw new Error("No auth tag set");
        return Buffer.from(box.decrypt(Buffer.concat([data, this.tag])));
      }
      const sealed = box.encrypt(data);
      this.tag = Buffer.from(sealed.subarray(sealed.length - 16));
      return Buffer.from(sealed.subarray(0, sealed.length - 16));
    }
    const box = cbc(this.key, this.iv);
    return Buffer.from(this.decrypt ? box.decrypt(data) : box.encrypt(data));
  }
}

export function createCipheriv(algorithm: string, key: Uint8Array, iv: Uint8Array): Cipher {
  return new Cipher(algorithm, Buffer.from(key), Buffer.from(iv), false);
}

export function createDecipheriv(algorithm: string, key: Uint8Array, iv: Uint8Array): Cipher {
  return new Cipher(algorithm, Buffer.from(key), Buffer.from(iv), true);
}

// DER: the type-length-value items laid one after another in `der`.
function items(der: Uint8Array): { tag: number; value: Uint8Array }[] {
  const found = [];
  for (let at = 0; at < der.length;) {
    const tag = der[at];
    let length = der[at + 1];
    at += 2;
    if (length & 0x80) {
      const count = length & 0x7f;
      length = 0;
      for (let i = 0; i < count; i += 1) length = length * 256 + der[at + i];
      at += count;
    }
    if (at + length > der.length) throw new Error("Truncated DER");
    found.push({ tag, value: der.subarray(at, at + length) });
    at += length;
  }
  return found;
}

const big = (value: Uint8Array): bigint =>
  BigInt("0x" + (Buffer.from(value).toString("hex") || "0"));

function power(base: bigint, exponent: bigint, modulus: bigint): bigint {
  let result = 1n;
  base %= modulus;
  for (; exponent > 0n; exponent >>= 1n) {
    if (exponent & 1n) result = (result * base) % modulus;
    base = (base * base) % modulus;
  }
  return result;
}

function inverse(value: bigint, modulus: bigint): bigint {
  let [a, b, x, y] = [value % modulus, modulus, 1n, 0n];
  while (b !== 0n) {
    const q = a / b;
    [a, b, x, y] = [b, a - q * b, y, x - q * y];
  }
  if (a !== 1n) throw new Error("Not invertible");
  return ((x % modulus) + modulus) % modulus;
}

// The AlgorithmIdentifier content of rsaEncryption (OID 1.2.840.113549.1.1.1, NULL parameters).
const RSA_ENCRYPTION = "06092a864886f70d0101010500";
// The DER DigestInfo prefix of a SHA-512 digest (RFC 8017 section 9.2, note 1).
const SHA512_INFO = Buffer.from("3051300d060960864801650304020305000440", "hex");

// The number that a signature by a key of `size` bytes stands for: RFC 8017 section 9.2.
function encodedSha512(message: Buffer, size: number): bigint {
  const info = Buffer.concat([SHA512_INFO, sha512(message)]);
  if (size < info.length + 11) throw new Error("Key too small");
  return big(
    Buffer.concat([
      Buffer.from([0, 1]),
      Buffer.alloc(size - info.length - 3, 0xff),
      Buffer.from([0]),
      info
    ])
  );
}

const byteLength = (n: bigint): number => Math.ceil(n.toString(16).length / 2);

// RFC 8017 section 8.2.2, with the key of a SubjectPublicKeyInfo.
function verifyRsaSha512(message: Buffer, spki: Buffer, signature: Uint8Array): boolean {
  const [algorithm, key] = items(items(spki)[0].value);
  if (Buffer.from(algorithm.value).toString("hex") !== RSA_ENCRYPTION) {
    throw new Error("Only RSA keys are supported");
  }
  const [n, e] = items(items(key.value.subarray(1))[0].value).map((item) => big(item.value));
  const size = byteLength(n);
  const s = big(signature);
  return signature.length === size && s < n && power(s, e, n) === encodedSha512(message, size);
}

// RSASSA-PKCS1-v1_5 with SHA-512 and an unencrypted PKCS#8 key, as RFC 8017 section 8.2.1.
// The private operation is blinded and its result checked, as OpenSSL does.
function signRsaSha512(message: Buffer, keyPem: string): Buffer {
  const match = /-----BEGIN PRIVATE KEY-----([^-]+)-----END PRIVATE KEY-----/.exec(keyPem);
  if (!match) throw new Error("Only an unencrypted PKCS#8 RSA key is supported");
  const pkcs8 = items(items(Buffer.from(match[1], "base64"))[0].value);
  if (Buffer.from(pkcs8[1]?.value ?? []).toString("hex") !== RSA_ENCRYPTION) {
    throw new Error("Only RSA keys are supported");
  }
  const [n, e, , p, q, dp, dq, qinv] = items(items(pkcs8[2].value)[0].value)
    .slice(1)
    .map((item) => big(item.value));
  const size = byteLength(n);
  const m = encodedSha512(message, size);
  let r = 0n;
  while (r < 2n) r = big(randomBytes(size)) % n;
  const blinded = (m * power(r, e, n)) % n;
  const m1 = power(blinded, dp, p);
  const m2 = power(blinded, dq, q);
  const h = (qinv * (((m1 - m2) % p) + p)) % p;
  const s = ((m2 + h * q) * inverse(r, n)) % n;
  if (power(s, e, n) !== m) throw new Error("RSA signature check failed");
  return Buffer.from(s.toString(16).padStart(size * 2, "0"), "hex");
}

class Sign {
  private readonly chunks: Buffer[] = [];
  constructor(algorithm: string) {
    if (algorithm.toUpperCase() !== "RSA-SHA512") throw new Error("Unsupported: " + algorithm);
  }
  update(data: Data, encoding?: BufferEncoding): this {
    this.chunks.push(bytes(data, encoding));
    return this;
  }
  sign(keyPem: string): Buffer;
  sign(keyPem: string, encoding: BufferEncoding): string;
  sign(keyPem: string, encoding?: BufferEncoding): Buffer | string {
    return output(signRsaSha512(Buffer.concat(this.chunks), keyPem), encoding);
  }
}

export function createSign(algorithm: string): Sign {
  return new Sign(algorithm);
}

// The curve OIDs as they stand in a SubjectPublicKeyInfo, and the length of the curve's point.
const P256_OID = Buffer.from("06082a8648ce3d030107", "hex");
const P384_OID = Buffer.from("06052b81040022", "hex");

class Verify {
  private readonly chunks: Buffer[] = [];
  constructor(private readonly algorithm: string) {}
  update(data: Data, encoding?: BufferEncoding): this {
    this.chunks.push(bytes(data, encoding));
    return this;
  }
  /** RSA-SHA512, or an ECDSA check: `keyPem` is a P-256 or P-384 public key, `signature` DER. */
  verify(keyPem: string, signature: Uint8Array): boolean {
    const spki = Buffer.from(keyPem.replace(/-----[A-Z ]+-----|\s/g, ""), "base64");
    if (this.algorithm === "RSA-SHA512") {
      return verifyRsaSha512(Buffer.concat(this.chunks), spki, signature);
    }
    const curve = spki.includes(P256_OID) ? p256 : spki.includes(P384_OID) ? p384 : null;
    if (!curve) throw new Error("Only P-256 and P-384 keys are checked");
    const point = spki.subarray(spki.length - (curve === p256 ? 65 : 97));
    const digest = hashFor(this.algorithm)(Buffer.concat(this.chunks));
    return curve.verify(signature, digest, point, { prehash: false, format: "der", lowS: false });
  }
}

export function createVerify(algorithm: string): Verify {
  return new Verify(algorithm);
}
