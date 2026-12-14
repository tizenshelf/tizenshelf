import assert from "node:assert/strict";
import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import https from "node:https";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const caDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "ca");
const { samsungCert } = require("../dist/index.js");

// Walks DER just far enough to split a CertificationRequest into its parts.
function readTlv(buffer, offset = 0) {
  let length = buffer[offset + 1];
  let start = offset + 2;
  if (length & 0x80) {
    const count = length & 0x7f;
    length = buffer.readUIntBE(start, count);
    start += count;
  }
  return {
    tag: buffer[offset],
    start,
    end: start + length,
    raw: buffer.subarray(offset, start + length)
  };
}

function children(buffer, node) {
  const list = [];
  for (let offset = node.start; offset < node.end;) {
    const child = readTlv(buffer, offset);
    list.push(child);
    offset = child.end;
  }
  return list;
}

function opensslAvailable() {
  try {
    execFileSync("openssl", ["version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

const keys = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const keyPair = {
  privateKeyPem: keys.privateKey.export({ type: "pkcs8", format: "pem" }),
  publicKeyDer: keys.publicKey.export({ type: "spki", format: "der" })
};

test("the CSR signature verifies with its own public key", () => {
  const csr = samsungCert.buildCsr({
    keys: keyPair,
    subject: [["2.5.4.3", "TizenShelf"]],
    sanUris: []
  });
  const top = readTlv(csr);
  const [info, algorithm, signature] = children(csr, top);
  assert.equal(info.tag, 0x30);
  assert.ok(
    algorithm.raw.includes(Buffer.from([0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x0d]))
  );
  // BIT STRING with no unused bits.
  const signatureBytes = csr.subarray(signature.start + 1, signature.end);
  assert.ok(
    crypto.verify("sha512", info.raw, keys.publicKey, signatureBytes),
    "SHA512withRSA over CertificationRequestInfo"
  );
});

test("the distributor CSR carries the email and the TV in its subject alternative names", (t) => {
  const csr = samsungCert.buildDistributorCsr(keyPair, {
    email: "dev@example.invalid",
    duid: "TESTDUID01"
  });
  const text = csr.toString("latin1");
  assert.ok(text.includes("TizenSDK"));
  assert.ok(text.includes("dev@example.invalid"));
  assert.ok(text.includes("URN:tizen:packageid="));
  assert.ok(text.includes("URN:tizen:deviceid=TESTDUID01"));
  if (!opensslAvailable()) return t.skip("openssl is not installed");
  const dir = mkdtempSync(path.join(os.tmpdir(), "nuvio-csr-"));
  try {
    writeFileSync(path.join(dir, "d.csr"), csr);
    const out = execFileSync(
      "openssl",
      ["req", "-inform", "DER", "-in", path.join(dir, "d.csr"), "-noout", "-text", "-verify"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }
    );
    assert.match(out, /Subject: CN\s*=\s*TizenSDK, emailAddress\s*=\s*dev@example\.invalid/);
    assert.match(out, /URI:URN:tizen:deviceid=TESTDUID01/);
    assert.match(out, /sha512WithRSAEncryption/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the author CSR names TizenShelf", () => {
  const csr = samsungCert.buildAuthorCsr(keyPair);
  assert.ok(csr.toString("latin1").includes("TizenShelf"));
  assert.ok(!csr.toString("latin1").includes("URN:tizen"));
});

// A fake Samsung CA endpoint: records each multipart form and answers a PEM.
function fakeSamsung(answers) {
  const calls = [];
  const request = (url, options, body) => {
    calls.push({ url, headers: options.headers, body: body.toString("latin1") });
    const answer = answers[url];
    return Promise.resolve({ status: answer.status || 200, body: Buffer.from(answer.body) });
  };
  return { calls, request };
}

function pem(der) {
  return `-----BEGIN CERTIFICATE-----\n${der.toString("base64").replace(/(.{64})/g, "$1\n")}\n-----END CERTIFICATE-----\n`;
}

test("requests both certificates with the fields Samsung's tools send", async () => {
  const author = "https://svdca.samsungqbe.com/apis/v3/authors";
  const distributor = "https://svdca.samsungqbe.com/apis/v3/distributors";
  const samsung = fakeSamsung({
    [author]: { body: pem(Buffer.from("AUTHORLEAF")) },
    [distributor]: { body: pem(Buffer.from("DISTRIBUTORLEAF")) }
  });
  const identity = await samsungCert.requestIdentity({
    accessToken: "token-1",
    userId: "user-1",
    email: "dev@example.invalid",
    duid: "TESTDUID01",
    keys: { author: keyPair, distributor: keyPair },
    request: samsung.request,
    now: () => "2026-11-28T00:00:00.000Z"
  });
  assert.deepEqual(
    samsung.calls.map((call) => call.url),
    [author, distributor]
  );
  for (const call of samsung.calls) {
    assert.match(call.headers["Content-Type"], /^multipart\/form-data; boundary=/);
    assert.match(call.body, /name="access_token"\r\n\r\ntoken-1\r\n/);
    assert.match(call.body, /name="user_id"\r\n\r\nuser-1\r\n/);
    assert.match(call.body, /name="platform"\r\n\r\nVD\r\n/);
    assert.match(
      call.body,
      /name="csr"; filename="(author|distributor)\.csr"\r\nContent-Type: application\/octet-stream/
    );
  }
  assert.match(samsung.calls[1].body, /name="privilege_level"\r\n\r\nPartner\r\n/);
  assert.match(samsung.calls[1].body, /name="developer_type"\r\n\r\nIndividual\r\n/);
  assert.equal(identity.version, 1);
  assert.equal(identity.duid, "TESTDUID01");
  assert.equal(identity.author.key, keyPair.privateKeyPem);
  assert.equal(Buffer.from(identity.author.chain[0], "base64").toString(), "AUTHORLEAF");
  assert.equal(Buffer.from(identity.distributor.chain[0], "base64").toString(), "DISTRIBUTORLEAF");
  // Each leaf is followed by the Samsung CA that issues it.
  const authorCa = readFileSync(path.join(caDir, "vd_tizen_dev_author_ca.cer"), "utf8");
  assert.equal(identity.author.chain.length, 2);
  assert.ok(authorCa.includes(identity.author.chain[1].slice(0, 40)));
  const partnerCa = readFileSync(path.join(caDir, "vd_tizen_dev_partner2.crt"), "utf8");
  assert.equal(identity.distributor.chain.length, 2);
  assert.ok(partnerCa.includes(identity.distributor.chain[1].slice(0, 40)));
  assert.notEqual(identity.distributor.chain[1], identity.author.chain[1]);
  // The posted requests are well-formed CSRs: the author's verifies, the
  // distributor's subject (not just some field) names TizenSDK and the TV is in
  // the requested extensions.
  const csrs = samsung.calls.map((call) => {
    const body = /BEGIN CERTIFICATE REQUEST-----\r?\n([\s\S]+?)-----END/.exec(call.body)[1];
    return Buffer.from(body.replace(/\s+/g, ""), "base64");
  });
  const [authorInfo, , authorSignature] = children(csrs[0], readTlv(csrs[0]));
  assert.ok(
    crypto.verify(
      "sha512",
      authorInfo.raw,
      keys.publicKey,
      csrs[0].subarray(authorSignature.start + 1, authorSignature.end)
    )
  );
  const info = children(csrs[1], children(csrs[1], readTlv(csrs[1]))[0]);
  assert.ok(info[1].raw.toString("latin1").includes("TizenSDK"));
  assert.ok(!info[3].raw.toString("latin1").includes("TizenSDK"));
  assert.ok(info[3].raw.toString("latin1").includes("URN:tizen:deviceid=TESTDUID01"));
});

test("the CA certificates can come from the caller instead of the package folder", async () => {
  const author = "https://svdca.samsungqbe.com/apis/v3/authors";
  const distributor = "https://svdca.samsungqbe.com/apis/v3/distributors";
  const samsung = fakeSamsung({
    [author]: { body: pem(Buffer.from("AUTHORLEAF")) },
    [distributor]: { body: pem(Buffer.from("DISTRIBUTORLEAF")) }
  });
  const options = {
    accessToken: "token-1",
    userId: "user-1",
    email: "dev@example.invalid",
    duid: "TESTDUID01",
    keys: { author: keyPair, distributor: keyPair },
    request: samsung.request
  };
  const identity = await samsungCert.requestIdentity({
    ...options,
    caCertificates: { author: pem(Buffer.from("CA-ONE")), distributor: pem(Buffer.from("CA-TWO")) }
  });
  assert.equal(Buffer.from(identity.author.chain[1], "base64").toString(), "CA-ONE");
  assert.equal(Buffer.from(identity.distributor.chain[1], "base64").toString(), "CA-TWO");
  await assert.rejects(
    samsungCert.requestIdentity({ ...options, caCertificates: { author: "x", distributor: "y" } }),
    { code: "CA_MISSING" }
  );
});

test("the root certificates option reaches the https request", async (t) => {
  const seen = [];
  t.mock.method(https, "request", (settings) => {
    seen.push(settings);
    const handlers = {};
    return {
      on: (event, handler) => (handlers[event] = handler),
      setTimeout: () => {},
      abort: () => {},
      end: () => handlers.error(new Error("stub: no network"))
    };
  });
  const ca = ["-----BEGIN CERTIFICATE-----\nroot\n-----END CERTIFICATE-----\n"];
  await assert.rejects(
    samsungCert.requestIdentity({
      accessToken: "x",
      userId: "y",
      email: "e",
      duid: "D",
      keys: { author: keyPair, distributor: keyPair },
      ca
    }),
    { code: "CERT_REQUEST_FAILED" }
  );
  assert.deepEqual(seen[0].ca, ca);
  assert.equal(seen[0].hostname, "svdca.samsungqbe.com");
  // Without the option nothing is set, so newer runtimes keep their own roots.
  await assert.rejects(
    samsungCert.requestIdentity({
      accessToken: "x",
      userId: "y",
      email: "e",
      duid: "D",
      keys: { author: keyPair, distributor: keyPair }
    }),
    { code: "CERT_REQUEST_FAILED" }
  );
  assert.equal("ca" in seen[1], false);
});

test("a refused request reports Samsung's answer", async () => {
  const author = "https://svdca.samsungqbe.com/apis/v3/authors";
  const samsung = fakeSamsung({ [author]: { status: 401, body: "invalid token" } });
  await assert.rejects(
    samsungCert.requestIdentity({
      accessToken: "x",
      userId: "y",
      email: "e",
      duid: "D",
      keys: { author: keyPair, distributor: keyPair },
      request: samsung.request
    }),
    (error) => error.code === "CERT_REFUSED" && /invalid token/.test(error.message)
  );
});

test("access info is read from JSON, a query string or the whole callback address", () => {
  const expected = { accessToken: "AT", userId: "U1", email: "a@b.c" };
  assert.deepEqual(
    samsungCert.parseAccessInfo('{"access_token":"AT","userId":"U1","inputEmailID":"a@b.c"}'),
    expected
  );
  assert.deepEqual(
    samsungCert.parseAccessInfo("access_token=AT&userId=U1&inputEmailID=a%40b.c"),
    expected
  );
  assert.deepEqual(
    samsungCert.parseAccessInfo(
      "http://localhost:4794/signin/callback?code=" +
        encodeURIComponent('{"access_token":"AT","userId":"U1","inputEmailID":"a@b.c"}')
    ),
    expected
  );
  assert.equal(samsungCert.parseAccessInfo("nothing useful"), null);
});

test("new key pairs come from the runtime when it can make them", async () => {
  const pair = await samsungCert.generateKeyPair();
  assert.match(pair.privateKeyPem, /^-----BEGIN PRIVATE KEY-----/);
  assert.equal(pair.publicKeyDer[0], 0x30);
});

test("a runtime that cannot make keys asks the caller for them", async () => {
  const original = crypto.generateKeyPair;
  delete crypto.generateKeyPair;
  try {
    await assert.rejects(samsungCert.generateKeyPair(), (error) => error.code === "KEYS_NEEDED");
  } finally {
    crypto.generateKeyPair = original;
  }
});

// The built-in https client against a stand-in for https.request: `answer(request, respond)`
// plays the server, `respond(status, ...chunks)` hands back a response that can still emit.
function stubHttps(t, answer) {
  const sent = [];
  t.mock.method(https, "request", (settings, onResponse) => {
    const request = new EventEmitter();
    request.aborted = false;
    request.abort = () => (request.aborted = true);
    request.setTimeout = (ms, handler) => (request.timeout = { ms, handler });
    request.end = (body) => {
      sent.push({ settings, body });
      answer(request, (status, ...chunks) => {
        const response = new EventEmitter();
        response.statusCode = status;
        response.destroy = () => (response.destroyed = true);
        onResponse(response);
        for (const chunk of chunks) response.emit("data", Buffer.from(chunk));
        return response;
      });
    };
    return request;
  });
  return sent;
}

const request = (extra = {}) =>
  samsungCert.requestIdentity({
    accessToken: "x",
    userId: "y",
    email: "e",
    duid: "D",
    keys: { author: keyPair, distributor: keyPair },
    ...extra
  });

test("the built-in client posts to Samsung on port 443 and reads the answer in chunks", async (t) => {
  const leaf = pem(Buffer.from("LEAF"));
  const sent = stubHttps(t, (_request, respond) => {
    respond(200, leaf.slice(0, 10), leaf.slice(10)).emit("end");
  });
  const identity = await request();
  assert.equal(Buffer.from(identity.author.chain[0], "base64").toString(), "LEAF");
  assert.equal(sent.length, 2);
  assert.equal(sent[0].settings.port, 443);
  assert.equal(sent[0].settings.method, "POST");
  assert.equal(sent[0].settings.headers["Content-Length"], String(sent[0].body.length));
});

test("an answer above 256 KiB is cut there and is no certificate", async (t) => {
  stubHttps(t, (_request, respond) => {
    // What arrives after the limit is dropped, so the certificate behind the filler never counts.
    respond(200, "x".repeat(250 * 1024), "x".repeat(10 * 1024) + pem(Buffer.from("LATE"))).emit(
      "end"
    );
  });
  await assert.rejects(request(), (error) => {
    assert.equal(error.code, "CERT_REFUSED");
    assert.match(error.message, /HTTP 200/);
    return true;
  });
});

test("a response without a status is refused as HTTP 0", async (t) => {
  stubHttps(t, (_request, respond) => respond(undefined, "x").emit("end"));
  await assert.rejects(request(), { code: "CERT_REFUSED", message: /HTTP 0/ });
});

test("a lost, failed or stalled answer fails the request once", async (t) => {
  const cases = [
    [(response) => response.emit("aborted"), /connection to Samsung was lost/],
    [(response) => response.emit("error", new Error("reset")), /reset/],
    // An error without a message is reported by its text; a later end changes nothing.
    [
      (response) => {
        response.emit("error", "ECONNRESET");
        response.emit("end");
      },
      /ECONNRESET/
    ]
  ];
  for (const [fail, message] of cases) {
    t.mock.restoreAll();
    stubHttps(t, (_request, respond) => fail(respond(200, "partial")));
    await assert.rejects(request(), { code: "CERT_REQUEST_FAILED", message }, String(message));
  }
});

test("a body that stops arriving after the headers times out and is dropped", async (t) => {
  // Node 18 has no mock timers: the stall timer is caught as it is set and run by hand.
  const timers = [];
  t.mock.method(globalThis, "setTimeout", (handler, ms) => timers.push({ handler, ms }));
  t.mock.method(globalThis, "clearTimeout", () => {});
  let response;
  stubHttps(t, (_request, respond) => {
    response = respond(200, "partial");
  });
  const pending = request();
  await new Promise(setImmediate);
  assert.equal(timers.at(-1).ms, 60000);
  timers.at(-1).handler();
  await assert.rejects(pending, { code: "CERT_REQUEST_FAILED", message: /stalled/ });
  assert.equal(response.destroyed, true);
});

test("no answer within the time limit aborts the request", async (t) => {
  let sent;
  stubHttps(t, (request) => {
    sent = request;
    request.timeout.handler();
    // The abort makes the socket fail too; that second report is ignored.
    request.emit("error", new Error("socket hang up"));
  });
  await assert.rejects(request(), {
    code: "CERT_REQUEST_FAILED",
    message: /did not answer in time/
  });
  assert.equal(sent.timeout.ms, 60000);
  assert.equal(sent.aborted, true);
});

test("a request error without a message is reported by its text", async (t) => {
  stubHttps(t, (request) => request.emit("error", "EAI_AGAIN"));
  await assert.rejects(request(), { code: "CERT_REQUEST_FAILED", message: "EAI_AGAIN" });
});

test("access info takes the other field names, numbers and the user id as the email", () => {
  assert.deepEqual(samsungCert.parseAccessInfo('{"accessToken":"AT","user_id":42,"email":"x@y"}'), {
    accessToken: "AT",
    userId: "42",
    email: "x@y"
  });
  assert.deepEqual(samsungCert.parseAccessInfo("access_token=AT&userId=U1"), {
    accessToken: "AT",
    userId: "U1",
    email: "U1"
  });
  // JSON that is no object, a code that is no JSON, or a missing user is nothing.
  for (const text of ["5", "null", "?code=%7Bbroken", '{"access_token":"AT","userId":true}']) {
    assert.equal(samsungCert.parseAccessInfo(text), null, text);
  }
});

test("a key pair the runtime fails to make is reported", async (t) => {
  t.mock.method(crypto, "generateKeyPair", (_type, _options, callback) =>
    callback(new Error("no entropy"))
  );
  await assert.rejects(samsungCert.generateKeyPair(), /no entropy/);
});

test("a ready author request goes to Samsung as it is, and only a TizenShelf request signed by its own key is read", async () => {
  const csr = samsungCert.buildAuthorCsr(keyPair);
  const text = samsungCert.authorCsrPem(csr);
  assert.deepEqual(samsungCert.readAuthorCsr(text), csr);
  const other = samsungCert.buildDistributorCsr(keyPair, { email: "a@example.invalid", duid: "D" });
  assert.equal(samsungCert.readAuthorCsr(samsungCert.authorCsrPem(other)), null);
  const forged = Buffer.from(csr);
  forged[forged.length - 1] ^= 1;
  assert.equal(samsungCert.readAuthorCsr(samsungCert.authorCsrPem(forged)), null);
  assert.equal(samsungCert.readAuthorCsr("not a request"), null);

  const samsung = fakeSamsung({
    "https://svdca.samsungqbe.com/apis/v3/authors": { body: pem(Buffer.from("AUTHORLEAF")) },
    "https://svdca.samsungqbe.com/apis/v3/distributors": { body: pem(Buffer.from("DISTLEAF")) }
  });
  const identity = await samsungCert.requestIdentity({
    accessToken: "token-1",
    userId: "user-1",
    email: "dev@example.invalid",
    duid: "TESTDUID01",
    keys: { author: csr, distributor: keyPair },
    request: samsung.request
  });
  assert.ok(samsung.calls[0].body.replace(/\r/g, "").includes(text));
  assert.equal(identity.author.key, "");
  assert.equal(identity.distributor.key, keyPair.privateKeyPem);
});
