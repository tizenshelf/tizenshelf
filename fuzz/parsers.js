// SPDX-License-Identifier: GPL-3.0-only
// Fuzzes the parsers that read untrusted input: zip, tar.gz, XML, catalog JSON and
// Sigstore bundles (with the X.509 certificates in them).
// Each must take any input and either return or throw a coded error, never crash
// with a TypeError or RangeError, and never stall on one input.
//
//   npm run fuzz                      300 inputs per parser
//   FUZZ_RUNS=50000 npm run fuzz      what CI runs
"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const zlib = require("node:zlib");
const fc = require("fast-check");
const core = require("../packages/core/dist/index.js");

const RUNS = Number(process.env.FUZZ_RUNS) || 300;
const SLOW_MS = 2000;

function expectCoded(run) {
  const start = Date.now();
  try {
    run();
  } catch (error) {
    assert.ok(error instanceof Error, "threw a non-Error: " + String(error));
    assert.equal(typeof error.code, "string", "uncoded " + error.name + ": " + error.message);
  }
  assert.ok(Date.now() - start < SLOW_MS, "one input took over " + SLOW_MS + " ms");
}

// A valid input with some bytes overwritten and maybe cut short: reaches past the first checks.
function mutated(seed) {
  return fc
    .record({
      edits: fc.array(fc.tuple(fc.nat(seed.length - 1), fc.integer({ min: 0, max: 255 })), {
        maxLength: 8
      }),
      cut: fc.nat(seed.length)
    })
    .map(({ edits, cut }) => {
      const copy = Buffer.from(seed);
      for (const [at, byte] of edits) copy[at] = byte;
      return cut === 0 ? copy : copy.subarray(0, cut);
    });
}

function bytes(seed) {
  return fc.oneof(
    fc.uint8Array({ maxLength: 4096 }).map((a) => Buffer.from(a)),
    mutated(seed)
  );
}

const zipSeed = core.zip.writeZip([
  { name: "config.xml", data: Buffer.from("<widget/>") },
  { name: "a/b.js", data: Buffer.from("x".repeat(100)) }
]);

function tarHeader(name, size) {
  const block = Buffer.alloc(512);
  block.write(name, 0);
  block.write("0000644\0", 100);
  block.write(size.toString(8).padStart(11, "0") + "\0", 124);
  block.write("00000000000\0", 136);
  block.fill(0x20, 148, 156);
  block.write("0", 156);
  block.write("ustar\u000000", 257);
  let sum = 0;
  for (const byte of block) sum += byte;
  block.write(sum.toString(8).padStart(6, "0") + "\0 ", 148);
  return block;
}
const tarSeed = zlib.gzipSync(
  Buffer.concat([
    tarHeader("package/index.js", 5),
    Buffer.from("hello".padEnd(512, "\0")),
    Buffer.alloc(1024)
  ])
);

const configSeed = core.configXml.buildConfigXml({
  packageId: "AbCdEf1234",
  appName: "Fuzz & <app>",
  version: "1.0.0",
  widgetId: "https://example.invalid/app",
  contentSrc: "index.html",
  icon: "icon.png",
  privileges: ["http://tizen.org/privilege/internet"],
  accessOrigins: ["*"],
  allowNavigation: [],
  csp: "default-src 'self'",
  service: { id: "AbCdEf1234.Svc", src: "service.js", name: "Svc" }
});
const xmlText = fc.oneof(
  fc.string({ unit: fc.constantFrom(..."<>/=\"'!-?[]&;#x: \nab", "CDATA", "DOCTYPE", "&amp;") }),
  fc.string({ unit: "grapheme", maxLength: 300 }),
  mutated(Buffer.from(configSeed)).map((b) => b.toString("utf8"))
);

const entrySeed = {
  id: "demo-app",
  name: "Demo app",
  summary: "Shows what an entry looks like.",
  category: "tools",
  kind: "wgt",
  source: {
    type: "github-release",
    repo: "example/demo",
    ownerId: 1,
    tag: "v1.0.0",
    asset: "demo.wgt"
  },
  artifact: { url: "https://example.invalid/demo.wgt", sha256: "a".repeat(64), size: 1024 },
  author: { name: "Example", github: "example", confirmed: true },
  badge: "reviewed",
  privileges: ["http://tizen.org/privilege/internet"],
  hosts: ["example.invalid"],
  minTizen: "3.0",
  debugStart: false,
  rollout: { approvedBy: "human", mergedAt: "2026-12-01T00:00:00Z" }
};
// The seed with one field swapped for any JSON value, or any JSON value at all.
const entryValue = fc.oneof(
  fc.jsonValue(),
  fc
    .tuple(fc.constantFrom(...Object.keys(entrySeed)), fc.jsonValue())
    .map(([key, value]) => ({ ...entrySeed, [key]: value }))
);

const options = { numRuns: RUNS };

test("readZip and inflateEntry", () => {
  fc.assert(
    fc.property(bytes(zipSeed), (data) =>
      expectCoded(() => core.zip.readZip(data).forEach((entry) => core.zip.inflateEntry(entry)))
    ),
    options
  );
});

test("checkArchive", async () => {
  await fc.assert(
    fc.asyncProperty(bytes(zipSeed), async (data) => {
      const start = Date.now();
      await core.zip.checkArchive(data).catch((error) => {
        assert.equal(typeof error.code, "string", "uncoded " + error.name + ": " + error.message);
      });
      assert.ok(Date.now() - start < SLOW_MS, "one input took over " + SLOW_MS + " ms");
    }),
    options
  );
});

test("readTarGz", () => {
  fc.assert(
    fc.property(
      fc.oneof(
        bytes(tarSeed),
        mutated(zlib.gunzipSync(tarSeed)).map((t) => zlib.gzipSync(t))
      ),
      (data) => expectCoded(() => core.readTarGz(data))
    ),
    options
  );
});

test("parseXml and readConfigXml", () => {
  fc.assert(
    fc.property(xmlText, (text) => {
      expectCoded(() => core.parseXml(text));
      expectCoded(() => core.configXml.readConfigXml(text));
    }),
    options
  );
});

test("validateEntry", () => {
  fc.assert(
    fc.property(entryValue, (value) => expectCoded(() => core.validateEntry(value))),
    options
  );
});

test("readRevocations", () => {
  const list = fc.oneof(
    fc.jsonValue().map((v) => JSON.stringify(v)),
    fc
      .array(fc.record({ id: fc.jsonValue(), versions: fc.jsonValue(), reason: fc.jsonValue() }))
      .map((revoked) => JSON.stringify({ revoked })),
    fc.string()
  );
  fc.assert(
    fc.property(list, (text) => expectCoded(() => core.readRevocations(Buffer.from(text)))),
    options
  );
});

// A bundle from the local Sigstore stand-in with one field swapped for any JSON value, or its
// certificate with bytes overwritten: the verifier refuses either with a coded error.
const { localSigstore } = require("../packages/catalog-tools/dist/index.js");
const local = localSigstore();
const signed = Buffer.from('{"_type":"timestamp","version":1}');
const bundleSeed = local.sign(signed);
const trustedRoot = local.trustedRoot;
const policy = {
  identities: ["https://example.invalid/never"],
  issuer: "https://token.actions.githubusercontent.com",
  repository: "https://example.invalid",
  ref: "refs/heads/main"
};
const certificateSeed = Buffer.from(bundleSeed.verificationMaterial.certificate.rawBytes, "base64");
const entrySeedOf = bundleSeed.verificationMaterial.tlogEntries[0];

test("verifyBundle and parseCertificate", () => {
  const bundle = fc.oneof(
    fc.jsonValue(),
    fc
      .tuple(fc.constantFrom(...Object.keys(bundleSeed)), fc.jsonValue())
      .map(([key, value]) => ({ ...bundleSeed, [key]: value })),
    fc.tuple(fc.constantFrom(...Object.keys(entrySeedOf)), fc.jsonValue()).map(([key, value]) => ({
      ...bundleSeed,
      verificationMaterial: {
        ...bundleSeed.verificationMaterial,
        tlogEntries: [{ ...entrySeedOf, [key]: value }]
      }
    })),
    mutated(certificateSeed).map((der) => ({
      ...bundleSeed,
      verificationMaterial: {
        ...bundleSeed.verificationMaterial,
        certificate: { rawBytes: der.toString("base64") }
      }
    }))
  );
  fc.assert(
    fc.property(bundle, (value) =>
      expectCoded(() => core.verifyBundle(value, signed, trustedRoot, policy))
    ),
    options
  );
  fc.assert(
    fc.property(bytes(certificateSeed), (der) =>
      expectCoded(() => core.x509.parseCertificate(der))
    ),
    options
  );
});
