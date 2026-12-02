// Reads the PKCS#12 signing identities Samsung's tools and TizenBrew Installer keep, without Node's crypto PKCS#12 API.
// Ported from the NuvioTVSmart fork (GPL-3.0).

// Supported: the key in a PBES2 shrouded key bag (PBKDF2 with HMAC-SHA1 or
// SHA-256 and AES-CBC, what node-forge and openssl write) or in a
// pbeWithSHAAnd3-KeyTripleDES-CBC bag (node-forge's "3des", older Tizen
// Studio files); certificates unencrypted. Other encryptions, such as RC2, are
// refused instead of guessed at. Node 4 has no PKCS#12 API, so the DER is
// walked here.

import * as crypto from "crypto";
import * as buffers from "./buffers";
import { codedError } from "./errors";

export interface SigningKey {
  /** The private key as PKCS#8 PEM. */
  keyPem: string;
  /** DER certificates, the leaf first. */
  chain: Buffer[];
}

export interface SigningIdentity {
  author: SigningKey;
  distributor: SigningKey;
}

const OID_DATA = "1.2.840.113549.1.7.1";
const OID_KEY_BAG = "1.2.840.113549.1.12.10.1.1";
const OID_SHROUDED_KEY_BAG = "1.2.840.113549.1.12.10.1.2";
const OID_CERT_BAG = "1.2.840.113549.1.12.10.1.3";
const OID_X509_CERTIFICATE = "1.2.840.113549.1.9.22.1";
const OID_PBES2 = "1.2.840.113549.1.5.13";
const OID_PBKDF2 = "1.2.840.113549.1.5.12";
const OID_PBE_SHA1_3DES = "1.2.840.113549.1.12.1.3";
const PRF_DIGESTS: Record<string, string> = {
  "1.2.840.113549.2.7": "sha1",
  "1.2.840.113549.2.9": "sha256"
};
const CIPHERS: Record<string, { name: string; keyLength: number } | undefined> = {
  "2.16.840.1.101.3.4.1.2": { name: "aes-128-cbc", keyLength: 16 },
  "2.16.840.1.101.3.4.1.22": { name: "aes-192-cbc", keyLength: 24 },
  "2.16.840.1.101.3.4.1.42": { name: "aes-256-cbc", keyLength: 32 }
};

// TizenBrew and openssl write 2048 to 10000 rounds. The count comes from a
// file other apps can write, and the derivation blocks the service, so a
// count far above that is refused rather than run.
const MAX_PBKDF2_ITERATIONS = 200000;
// The 3DES scheme derives its key and IV with SHA-1 round after round on the
// event loop, which on a Node 4 TV is slow; real Tizen Studio files use 1024
// to 2048 rounds.
const MAX_PBE_ITERATIONS = 10000;
const TAG_INTEGER = 0x02;
const TAG_OCTET_STRING = 0x04;
const TAG_OID = 0x06;
const TAG_SEQUENCE = 0x30;
const TAG_CONTEXT_0 = 0xa0;

interface Node {
  tag: number;
  end: number;
  value: Buffer;
  der: Buffer;
}

function unsupported(message: string): Error {
  return codedError("UNSUPPORTED_IDENTITY_FORMAT", message);
}

function readNode(buffer: Buffer, offset: number): Node {
  if (offset + 2 > buffer.length) throw unsupported("The identity data is truncated");
  const tag = buffer[offset];
  let length = buffer[offset + 1];
  let start = offset + 2;
  if (length & 0x80) {
    const byteCount = length & 0x7f;
    if (byteCount === 0 || byteCount > 4) throw unsupported("Unsupported DER length");
    length = 0;
    for (let i = 0; i < byteCount; i += 1) length = length * 256 + buffer[start + i];
    start += byteCount;
  }
  const end = start + length;
  if (end > buffer.length) throw unsupported("The identity data is truncated");
  return {
    tag: tag,
    end: end,
    value: buffer.slice(start, end),
    der: buffer.slice(offset, end)
  };
}

// Child nodes are read relative to their parent's value, so offsets always
// index the buffer that is passed around.
function childNodes(node: Node): Node[] {
  const result: Node[] = [];
  let offset = 0;
  while (offset < node.value.length) {
    const child = readNode(node.value, offset);
    result.push(child);
    offset = child.end;
  }
  return result;
}

function expect(node: Node | undefined, tag: number, what: string): Node {
  if (node?.tag !== tag) throw unsupported("Unexpected DER structure at " + what);
  return node;
}

function decodeOid(node: Node | undefined): string {
  const oid = expect(node, TAG_OID, "object identifier");
  const bytes = oid.value;
  const parts = [Math.floor(bytes[0] / 40), bytes[0] % 40];
  let value = 0;
  for (let i = 1; i < bytes.length; i += 1) {
    value = value * 128 + (bytes[i] & 0x7f);
    if (!(bytes[i] & 0x80)) {
      parts.push(value);
      value = 0;
    }
  }
  return parts.join(".");
}

function decodeInteger(node: Node | undefined): number {
  const integer = expect(node, TAG_INTEGER, "integer");
  let value = 0;
  for (let i = 0; i < integer.value.length; i += 1) value = value * 256 + integer.value[i];
  return value;
}

function explicitContent(node: Node | undefined, what: string): Node {
  return childNodes(expect(node, TAG_CONTEXT_0, what))[0];
}

function toPem(der: Buffer): string {
  let base64 = der.toString("base64").replace(/(.{64})/g, "$1\n");
  if (!base64.endsWith("\n")) base64 += "\n";
  return "-----BEGIN PRIVATE KEY-----\n" + base64 + "-----END PRIVATE KEY-----\n";
}

function badPassword(): Error {
  return codedError("BAD_PASSWORD", "The signing identity password is wrong");
}

function checkIterations(iterations: number, max: number): void {
  if (!(iterations >= 1 && iterations <= max)) {
    throw unsupported("The signing key's round count is out of range");
  }
}

function decryptPbes2(algorithmParts: Node[], encrypted: Buffer, password: string): Buffer {
  const schemes = childNodes(expect(algorithmParts[1], TAG_SEQUENCE, "PBES2 parameters"));
  const kdf = childNodes(expect(schemes[0], TAG_SEQUENCE, "key derivation"));
  if (decodeOid(kdf[0]) !== OID_PBKDF2) throw unsupported("Only PBKDF2 is supported");
  const kdfParams = childNodes(expect(kdf[1], TAG_SEQUENCE, "PBKDF2 parameters"));
  const salt = expect(kdfParams[0], TAG_OCTET_STRING, "PBKDF2 salt").value;
  const iterations = decodeInteger(kdfParams[1]);
  checkIterations(iterations, MAX_PBKDF2_ITERATIONS);
  let digest = "sha1";
  for (let i = 2; i < kdfParams.length; i += 1) {
    if (kdfParams[i].tag === TAG_SEQUENCE) {
      const prf = PRF_DIGESTS[decodeOid(childNodes(kdfParams[i])[0])];
      if (!prf) throw unsupported("Unsupported PBKDF2 PRF");
      digest = prf;
    }
  }
  const cipherParts = childNodes(expect(schemes[1], TAG_SEQUENCE, "cipher"));
  const cipher = CIPHERS[decodeOid(cipherParts[0])];
  if (!cipher) throw unsupported("Unsupported signing key cipher");
  const iv = expect(cipherParts[1], TAG_OCTET_STRING, "cipher IV").value;
  const key = crypto.pbkdf2Sync(password, salt, iterations, cipher.keyLength, digest);
  return decrypt(cipher.name, key, iv, encrypted);
}

function decrypt(cipher: string, key: Buffer, iv: Buffer, encrypted: Buffer): Buffer {
  try {
    const decipher = crypto.createDecipheriv(cipher, key, iv);
    return Buffer.concat([decipher.update(encrypted), decipher.final()]);
  } catch {
    throw badPassword();
  }
}

// The PKCS#12 key derivation of RFC 7292 appendix B with SHA-1 (id 1: key,
// id 2: IV), over the password as a null-terminated big-endian UTF-16 string.
function pkcs12Kdf(
  password: string,
  salt: Buffer,
  iterations: number,
  id: number,
  length: number
): Buffer {
  const u = 20;
  const v = 64;
  const bytes: number[] = [];
  for (let i = 0; i < password.length; i += 1) {
    const unit = password.charCodeAt(i);
    bytes.push(unit >> 8, unit & 0xff);
  }
  bytes.push(0, 0);
  const passwordBytes = buffers.fromBytes(bytes);
  function stretch(source: Buffer): Buffer {
    const size = v * Math.ceil(source.length / v);
    const out = buffers.alloc(size);
    for (let i = 0; i < size; i += 1) out[i] = source[i % source.length];
    return out;
  }
  const input = Buffer.concat([stretch(salt), stretch(passwordBytes)]);
  const diversifier = buffers.alloc(v);
  diversifier.fill(id);
  const chunks: Buffer[] = [];
  for (let produced = 0; produced < length; produced += u) {
    let a: Buffer = Buffer.concat([diversifier, input]);
    for (let round = 0; round < iterations; round += 1) {
      a = crypto.createHash("sha1").update(a).digest();
    }
    chunks.push(a);
    // Add A (repeated to v bytes) plus one to every v-byte block of the input.
    for (let offset = 0; offset < input.length; offset += v) {
      let carry = 1;
      for (let i = v - 1; i >= 0; i -= 1) {
        const sum = input[offset + i] + a[i % u] + carry;
        input[offset + i] = sum & 0xff;
        carry = sum >> 8;
      }
    }
  }
  return Buffer.concat(chunks).slice(0, length);
}

function decryptPbeSha13Des(algorithmParts: Node[], encrypted: Buffer, password: string): Buffer {
  const params = childNodes(expect(algorithmParts[1], TAG_SEQUENCE, "PBE parameters"));
  const salt = expect(params[0], TAG_OCTET_STRING, "PBE salt").value;
  const iterations = decodeInteger(params[1]);
  checkIterations(iterations, MAX_PBE_ITERATIONS);
  const key = pkcs12Kdf(password, salt, iterations, 1, 24);
  const iv = pkcs12Kdf(password, salt, iterations, 2, 8);
  return decrypt("des-ede3-cbc", key, iv, encrypted);
}

function decryptShroudedKey(algorithm: Node, encrypted: Buffer, password: string): Buffer {
  const algorithmParts = childNodes(expect(algorithm, TAG_SEQUENCE, "encryption algorithm"));
  const oid = decodeOid(algorithmParts[0]);
  if (oid === OID_PBES2) return decryptPbes2(algorithmParts, encrypted, password);
  if (oid === OID_PBE_SHA1_3DES) return decryptPbeSha13Des(algorithmParts, encrypted, password);
  throw unsupported("Unsupported signing key encryption");
}

interface Collected {
  keyDer: Buffer | null;
  chain: Buffer[];
}

function readSafeBags(safeContents: Node, password: string, identity: Collected): void {
  childNodes(expect(safeContents, TAG_SEQUENCE, "safe contents")).forEach(function (bag) {
    const parts = childNodes(expect(bag, TAG_SEQUENCE, "safe bag"));
    const bagId = decodeOid(parts[0]);
    const bagValue = explicitContent(parts[1], "safe bag value");
    if (bagId === OID_SHROUDED_KEY_BAG) {
      const encryptedInfo = childNodes(expect(bagValue, TAG_SEQUENCE, "encrypted key"));
      const keyDer = decryptShroudedKey(
        encryptedInfo[0],
        expect(encryptedInfo[1], TAG_OCTET_STRING, "encrypted key data").value,
        password
      );
      // A wrong password that still unpads cleanly yields garbage, not a key.
      if (keyDer[0] !== TAG_SEQUENCE) throw badPassword();
      identity.keyDer = keyDer;
    } else if (bagId === OID_KEY_BAG) {
      identity.keyDer = expect(bagValue, TAG_SEQUENCE, "key").der;
    } else if (bagId === OID_CERT_BAG) {
      const certParts = childNodes(expect(bagValue, TAG_SEQUENCE, "certificate bag"));
      if (decodeOid(certParts[0]) === OID_X509_CERTIFICATE) {
        identity.chain.push(explicitContent(certParts[1], "certificate value").value);
      }
    }
  });
}

export function readPkcs12(der: Buffer, password: string | null | undefined): SigningKey {
  const identity: Collected = { keyDer: null, chain: [] };
  const pfx = childNodes(expect(readNode(der, 0), TAG_SEQUENCE, "PFX"));
  const authSafe = childNodes(expect(pfx[1], TAG_SEQUENCE, "authenticated safe"));
  if (decodeOid(authSafe[0]) !== OID_DATA) {
    throw unsupported("Signed PKCS#12 files are not supported");
  }
  const safeList = readNode(
    expect(explicitContent(authSafe[1], "authenticated safe content"), TAG_OCTET_STRING, "data")
      .value,
    0
  );
  childNodes(expect(safeList, TAG_SEQUENCE, "content list")).forEach(function (contentInfo) {
    const parts = childNodes(expect(contentInfo, TAG_SEQUENCE, "content info"));
    if (decodeOid(parts[0]) !== OID_DATA) {
      throw unsupported("Encrypted certificate bags are not supported");
    }
    const data = expect(explicitContent(parts[1], "content"), TAG_OCTET_STRING, "data").value;
    readSafeBags(readNode(data, 0), password || "", identity);
  });
  if (!identity.keyDer) throw unsupported("The signing identity has no private key");
  if (!identity.chain.length) throw unsupported("The signing identity has no certificate");
  return { keyPem: toPem(identity.keyDer), chain: identity.chain };
}
