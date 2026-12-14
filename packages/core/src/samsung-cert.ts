// Creates a Samsung signing identity for a TV: key pairs, certificate requests and Samsung's developer CA answers.
// Ported from the NuvioTVSmart fork (GPL-3.0).

// As Tizen Studio's Samsung Certificate Extension, NuvioTVSmart-Installer and
// TizenBrew Installer do through tizen.js: two RSA-2048 key pairs, a
// certificate signing request for each, and the author and distributor
// certificates Samsung's developer CA issues for them with the user's Samsung
// account. The distributor certificate lists the TV's DUID.

import * as crypto from "crypto";
import * as fs from "fs";
import * as https from "https";
import * as path from "path";
import * as querystring from "querystring";
import * as urlModule from "url";
import * as buffers from "./buffers";
import * as der from "./der";
import { codedError } from "./errors";
import { parseCsr, publicKeyPem } from "./x509";

export interface KeyPair {
  privateKeyPem: string;
  publicKeyDer: Buffer;
}

export interface AccessInfo {
  accessToken: string;
  userId: string;
  email: string;
}

/** The identity file object: PEM keys and base64 certificate chains, leaf first. */
export interface IdentityFile {
  version: 1;
  duid: string;
  email: string;
  author: { key: string; chain: string[] };
  distributor: { key: string; chain: string[] };
  createdAt: string;
}

export interface RequestOptions {
  headers: Record<string, string>;
  /** Trusted roots for the TLS connection, see IdentityRequest.ca. */
  ca?: string | string[];
}

export type RequestFn = (
  url: string,
  options: RequestOptions,
  body: Buffer
) => Promise<{ status: number; body: Buffer }>;

export interface IdentityRequest extends AccessInfo {
  duid: string;
  /**
   * `author` is a key pair, or the ready request (DER) of a key that stays where it is: the
   * answer then has the author chain and an empty author key.
   */
  keys: { author: KeyPair | Buffer; distributor: KeyPair };
  request?: RequestFn;
  /**
   * Root certificates (PEM) for the HTTPS request to Samsung. Node 4.4.3 on
   * Tizen 5.5 ships an old root store that cannot verify Samsung's server, so
   * the caller supplies a current bundle there; newer runtimes need none.
   */
  ca?: string | string[];
  /**
   * The CA certificates (PEM) that complete each chain, for a program that is
   * one bundled file and cannot read them from the package's `ca` folder.
   */
  caCertificates?: { author: string; distributor: string };
  now?: () => string;
}

const AUTHOR_URL = "https://svdca.samsungqbe.com/apis/v3/authors";
const DISTRIBUTOR_URL = "https://svdca.samsungqbe.com/apis/v3/distributors";
const REQUEST_TIMEOUT_MS = 60000;
const MAX_ANSWER_BYTES = 256 * 1024;
const OID: Record<string, string> = {
  commonName: "2.5.4.3",
  emailAddress: "1.2.840.113549.1.9.1",
  extensionRequest: "1.2.840.113549.1.9.14",
  subjectAltName: "2.5.29.17",
  sha512WithRSAEncryption: "1.2.840.113549.1.1.13"
};
// The CAs that issue the author and the (Partner) distributor certificates,
// as NuvioTVSmart-Installer bundles them; they complete each chain.
const CA_FILES: Record<string, string> = {
  author: "vd_tizen_dev_author_ca.cer",
  distributor: "vd_tizen_dev_partner2.crt"
};

/**
 * A new RSA-2048 key pair from the runtime. Node 4.4.3 on Tizen 5.5 cannot
 * generate keys: that rejects with `KEYS_NEEDED`, and the app makes the keys
 * with WebCrypto instead.
 */
export function generateKeyPair(): Promise<KeyPair> {
  const generate = (crypto as { generateKeyPair?: typeof crypto.generateKeyPair }).generateKeyPair;
  if (typeof generate !== "function") {
    return Promise.reject(codedError("KEYS_NEEDED", "This runtime cannot generate signing keys"));
  }
  return new Promise<KeyPair>(function (resolve, reject) {
    generate(
      "rsa",
      {
        modulusLength: 2048,
        publicKeyEncoding: { type: "spki", format: "der" },
        privateKeyEncoding: { type: "pkcs8", format: "pem" }
      },
      function (error, publicKey, privateKey) {
        if (error) reject(error);
        else resolve({ privateKeyPem: privateKey, publicKeyDer: publicKey });
      }
    );
  });
}

interface CsrOptions {
  keys: KeyPair;
  subject: string[][];
  sanUris: string[];
}

const AUTHOR_SUBJECT = [[OID.commonName, "TizenShelf"]];

function name(attributes: string[][]): Buffer {
  return der.sequence(
    attributes.map(function (attribute: string[]) {
      const value =
        attribute[0] === OID.emailAddress
          ? der.ia5String(attribute[1])
          : der.printableString(attribute[1]);
      return der.set([der.sequence([der.objectIdentifier(attribute[0]), value])]);
    })
  );
}

// PKCS#10 request signed with SHA-512, the hash tizen.js uses.
// options: { keys: { privateKeyPem, publicKeyDer }, subject: [[oid, value]], sanUris }
function csrInfo(subject: string[][], publicKeyDer: Buffer, sanUris: string[]): Buffer {
  const attributes: Buffer[] = [];
  if (sanUris.length) {
    const generalNames = der.sequence(
      sanUris.map(function (uri: string) {
        return der.contextTag(6, buffers.fromString(uri), false);
      })
    );
    attributes.push(
      der.sequence([
        der.objectIdentifier(OID.extensionRequest),
        der.set([
          der.sequence([
            der.sequence([der.objectIdentifier(OID.subjectAltName), der.octetString(generalNames)])
          ])
        ])
      ])
    );
  }
  return der.sequence([
    der.integer(0),
    name(subject),
    publicKeyDer,
    der.contextTag(0, Buffer.concat(attributes), true)
  ]);
}

export function buildCsr(options: CsrOptions): Buffer {
  const info = csrInfo(options.subject, options.keys.publicKeyDer, options.sanUris);
  const signature = crypto.createSign("RSA-SHA512").update(info).sign(options.keys.privateKeyPem);
  return der.sequence([
    info,
    der.sequence([der.objectIdentifier(OID.sha512WithRSAEncryption), der.nullValue()]),
    der.bitString(signature)
  ]);
}

export function buildAuthorCsr(keys: KeyPair): Buffer {
  return buildCsr({ keys: keys, subject: AUTHOR_SUBJECT, sanUris: [] });
}

/** An author request as PEM, the form Samsung takes and the store leaves for the installer. */
export function authorCsrPem(csr: Buffer): string {
  return toPem("CERTIFICATE REQUEST", csr);
}

/**
 * The request (DER) in a PEM text, when it is what buildAuthorCsr makes: the subject TizenShelf,
 * nothing else, signed by its own key. Null for anything else.
 */
export function readAuthorCsr(text: string): Buffer | null {
  const match =
    /-----BEGIN CERTIFICATE REQUEST-----([A-Za-z0-9+/=\s]+)-----END CERTIFICATE REQUEST-----/.exec(
      text
    );
  if (!match) return null;
  try {
    const request = buffers.fromString(match[1].replace(/\s+/g, ""), "base64");
    const parts = parseCsr(request);
    const signed =
      csrInfo(AUTHOR_SUBJECT, parts.publicKey, []).equals(parts.info) &&
      crypto
        .createVerify("RSA-SHA512")
        .update(parts.info)
        .verify(publicKeyPem(parts.publicKey), parts.signature);
    return signed ? request : null;
  } catch {
    return null;
  }
}

export function buildDistributorCsr(
  keys: KeyPair,
  options: { email: string; duid: string }
): Buffer {
  return buildCsr({
    keys: keys,
    subject: [
      [OID.commonName, "TizenSDK"],
      [OID.emailAddress, options.email]
    ],
    sanUris: ["URN:tizen:packageid=", "URN:tizen:deviceid=" + options.duid]
  });
}

function toPem(label: string, derBytes: Buffer): string {
  const base64 = derBytes
    .toString("base64")
    .replace(/(.{64})/g, "$1\n")
    .replace(/\n$/, "");
  return "-----BEGIN " + label + "-----\n" + base64 + "\n-----END " + label + "-----\n";
}

function firstPemCertificate(text: string): string | null {
  const match = /-----BEGIN CERTIFICATE-----([\s\S]+?)-----END CERTIFICATE-----/.exec(text);
  return match ? match[1].replace(/\s+/g, "") : null;
}

function multipart(
  fields: Record<string, string>,
  file: { field: string; name: string; data: Buffer }
): { boundary: string; body: Buffer } {
  const boundary = "----NuvioForm" + crypto.randomBytes(12).toString("hex");
  const parts: Buffer[] = [];
  Object.keys(fields).forEach(function (key) {
    parts.push(
      buffers.fromString(
        "--" +
          boundary +
          '\r\nContent-Disposition: form-data; name="' +
          key +
          '"\r\n\r\n' +
          fields[key] +
          "\r\n"
      )
    );
  });
  parts.push(
    buffers.fromString(
      "--" +
        boundary +
        '\r\nContent-Disposition: form-data; name="' +
        file.field +
        '"; filename="' +
        file.name +
        '"\r\nContent-Type: application/octet-stream\r\n\r\n'
    ),
    file.data,
    buffers.fromString("\r\n--" + boundary + "--\r\n")
  );
  return { boundary: boundary, body: Buffer.concat(parts) };
}

function defaultRequest(
  url: string,
  options: RequestOptions,
  body: Buffer
): Promise<{ status: number; body: Buffer }> {
  return new Promise(function (resolve, reject) {
    const parsed = urlModule.parse(url);
    let settled = false;
    let stalled: ReturnType<typeof setTimeout> | null = null;
    function settle(error: Error | null, answer?: { status: number; body: Buffer }): void {
      if (settled) return;
      settled = true;
      if (stalled) clearTimeout(stalled);
      if (error) reject(error);
      else resolve(answer as { status: number; body: Buffer });
    }
    const request = https.request(
      {
        hostname: parsed.hostname,
        port: parsed.port || 443,
        path: parsed.path,
        method: "POST",
        headers: options.headers,
        ...(options.ca ? { ca: options.ca } : {})
      },
      function (response) {
        const chunks: Buffer[] = [];
        let received = 0;
        // The request's idle timeout also covers a body that stalls after the
        // headers; the whole answer must arrive within the same limit.
        stalled = setTimeout(function () {
          response.destroy();
          settle(codedError("CERT_REQUEST_FAILED", "Samsung's answer stalled"));
        }, REQUEST_TIMEOUT_MS);
        response.on("data", function (chunk: Buffer) {
          received += chunk.length;
          if (received <= MAX_ANSWER_BYTES) chunks.push(chunk);
        });
        response.on("error", function (streamError: Error) {
          settle(codedError("CERT_REQUEST_FAILED", String(streamError.message || streamError)));
        });
        response.on("aborted", function () {
          settle(codedError("CERT_REQUEST_FAILED", "The connection to Samsung was lost"));
        });
        response.on("end", function () {
          settle(null, { status: response.statusCode || 0, body: Buffer.concat(chunks) });
        });
      }
    );
    request.setTimeout(REQUEST_TIMEOUT_MS, function () {
      request.abort();
      settle(codedError("CERT_REQUEST_FAILED", "Samsung did not answer in time"));
    });
    request.on("error", function (error: Error) {
      settle(codedError("CERT_REQUEST_FAILED", String(error.message || error)));
    });
    request.end(body);
  });
}

function post(
  request: RequestFn,
  url: string,
  form: { boundary: string; body: Buffer },
  ca?: string | string[]
): Promise<string> {
  const headers = {
    "Content-Type": "multipart/form-data; boundary=" + form.boundary,
    "Content-Length": String(form.body.length)
  };
  return request(url, { headers: headers, ca: ca }, form.body).then(function (answer) {
    const text = answer.body.toString("utf8");
    const leaf = answer.status === 200 ? firstPemCertificate(text) : null;
    if (!leaf) {
      throw codedError(
        "CERT_REFUSED",
        "Samsung refused the certificate request (HTTP " +
          String(answer.status) +
          "): " +
          text.slice(0, 300)
      );
    }
    return leaf;
  });
}

function caChainEntry(role: string, given?: string): string {
  const text =
    given === undefined
      ? fs.readFileSync(path.join(__dirname, "..", "ca", CA_FILES[role]), "utf8")
      : given;
  const certificate = firstPemCertificate(text);
  if (!certificate) throw codedError("CA_MISSING", "The bundled CA certificate is unreadable");
  return certificate;
}

/**
 * Asks Samsung's developer CA for an author and a distributor certificate and
 * resolves with the identity file object (each leaf followed by its CA).
 * Rejects with CERT_REFUSED or CERT_REQUEST_FAILED.
 */
export function requestIdentity(options: IdentityRequest): Promise<IdentityFile> {
  const request = options.request || defaultRequest;
  const account = { access_token: options.accessToken, user_id: options.userId, platform: "VD" };
  const author = options.keys.author;
  const authorForm = multipart(account, {
    field: "csr",
    name: "author.csr",
    data: buffers.fromString(
      authorCsrPem(Buffer.isBuffer(author) ? author : buildAuthorCsr(author))
    )
  });
  return post(request, AUTHOR_URL, authorForm, options.ca).then(function (authorLeaf) {
    const distributorForm = multipart(
      {
        access_token: options.accessToken,
        user_id: options.userId,
        platform: "VD",
        privilege_level: "Partner",
        developer_type: "Individual"
      },
      {
        field: "csr",
        name: "distributor.csr",
        data: buffers.fromString(
          toPem(
            "CERTIFICATE REQUEST",
            buildDistributorCsr(options.keys.distributor, {
              email: options.email,
              duid: options.duid
            })
          )
        )
      }
    );
    return post(request, DISTRIBUTOR_URL, distributorForm, options.ca).then(
      function (distributorLeaf) {
        return {
          version: 1 as const,
          duid: options.duid,
          email: options.email,
          author: {
            key: Buffer.isBuffer(author) ? "" : author.privateKeyPem,
            chain: [authorLeaf, caChainEntry("author", options.caCertificates?.author)]
          },
          distributor: {
            key: options.keys.distributor.privateKeyPem,
            chain: [
              distributorLeaf,
              caChainEntry("distributor", options.caCertificates?.distributor)
            ]
          },
          createdAt: options.now ? options.now() : new Date().toISOString()
        };
      }
    );
  });
}

function fromQuery(text: string): Record<string, unknown> | null {
  const query: Record<string, unknown> = querystring.parse(text);
  if (typeof query.code === "string" && query.code) {
    try {
      return JSON.parse(query.code) as Record<string, unknown>;
    } catch {
      return null;
    }
  }
  return query;
}

// A string or a number in a pasted JSON field, otherwise nothing.
function scalar(value: unknown): string | null {
  if (typeof value === "string" && value) return value;
  return typeof value === "number" ? String(value) : null;
}

// Samsung's sign-in hands back JSON (access_token, userId, inputEmailID).
// People paste it, the query string, or the whole callback address.
export function parseAccessInfo(text: string): AccessInfo | null {
  const value = text.trim();
  let data: Record<string, unknown> | null = null;
  try {
    data = JSON.parse(value) as Record<string, unknown>;
  } catch {
    const questionMark = value.indexOf("?");
    data = fromQuery(questionMark >= 0 ? value.slice(questionMark + 1) : value);
  }
  if (typeof data !== "object" || data === null) return null;
  const accessToken = scalar(data.access_token) ?? scalar(data.accessToken);
  const userId = scalar(data.userId) ?? scalar(data.user_id);
  if (!accessToken || !userId) return null;
  return {
    accessToken: accessToken,
    userId: userId,
    email: scalar(data.inputEmailID) ?? scalar(data.email) ?? userId
  };
}
