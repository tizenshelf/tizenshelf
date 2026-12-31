import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { elf, makeTpk } from "../../core/test/tpk-helper.mjs";
import { entry, sigstore, tempDir } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const core = require("@tizenshelf/core");
const tools = require("../dist/index.js");
const { main } = require("../dist/cli.js");

const INTERNET = "http://tizen.org/privilege/internet";
const LAUNCH = "http://tizen.org/privilege/appmanager.launch";
const sha256 = (data) => createHash("sha256").update(data).digest("hex");

function filesOf(data) {
  const files = new Map();
  for (const item of core.zip.readZip(data)) files.set(item.name, core.zip.inflateEntry(item));
  return files;
}

const library = { "lib/libcore.so": elf() };
const listed = (data, extra = {}) =>
  core.validateEntry(
    entry("quiz-app", {
      kind: "tpk",
      package: "org.example.quiz",
      source: { ...entry("quiz-app").source, asset: "quiz-1.1.0.tpk" },
      artifact: { url: "https://example.invalid/q.tpk", sha256: sha256(data), size: data.length },
      privileges: [INTERNET],
      hosts: ["*"],
      minTizen: "7.0",
      ...extra
    })
  );

test("a drafted entry says what the manifest says", () => {
  const draft = tools.draftEntry(filesOf(makeTpk({ privileges: ["internet"] }, library)));
  assert.equal(draft.id, "quiz");
  assert.equal(draft.kind, "tpk");
  assert.equal(draft.package, "org.example.quiz");
  assert.equal(draft.minTizen, "7.0");
  assert.deepEqual(draft.privileges, [INTERNET]);
  assert.deepEqual(draft.hosts, ["*"]);
  assert.deepEqual(draft.effects, ["machine-code"]);
  const offline = tools.draftEntry(filesOf(makeTpk({ privileges: [] })));
  assert.deepEqual(offline.hosts, []);
  assert.equal(offline.effects, undefined);
  const inApp = '<background-category value="background-network"/>';
  const stays = tools.draftEntry(filesOf(makeTpk({ inApp }, library)));
  assert.deepEqual(stays.effects, ["machine-code", "service"]);
});

test("a manifest that the store refuses is a finding in the scan", () => {
  const files = filesOf(makeTpk({ attributes: 'type="dotnet" on-boot="true"' }));
  const finding = tools.scanPackage(files).findings.find((f) => f.rule === "unreadable-config");
  assert.match(finding.excerpt, /starts by itself/);
});

const scanWith = (findings, files = library) =>
  tools.withMachineCode(tools.scanPackage(filesOf(makeTpk({}, files))), { hosts: [], findings });
const finding = (rule, excerpt) => ({
  rule,
  file: "lib/libcore.so",
  fileHash: "1".repeat(16),
  excerpt
});

const RUN = "https://github.com/example/quiz-app/actions/runs/1/attempts/1";
const origin = {
  status: "workflow",
  proof: "attestation",
  repository: "Example/quiz-app",
  workflow: ".github/workflows/release.yml",
  ref: "refs/tags/v1.1.0",
  run: RUN
};

function review(changes = {}) {
  const data = makeTpk({}, library);
  const now = listed(data, { effects: ["machine-code"] });
  const input = {
    entry: { ...now, source: { ...now.source, tag: "v1.1.0" } },
    previous: now,
    scan: scanWith([]),
    previousScan: scanWith([]),
    external: { clamav: "clean", osv: "clean" },
    resolved: { ownerId: 1234, assetUrl: now.artifact.url, assetSha256: now.artifact.sha256 },
    prAuthor: "bot",
    botLogin: "bot",
    yara: { hits: [], previousHits: [] },
    revocations: { revoked: [] },
    scannedSha: "a".repeat(40),
    origin,
    ...changes
  };
  const decision = tools.decideMerge(input);
  return { ...decision, card: tools.renderCard({ ...input, decision }) };
}

test("a person decides on every version, also on one with nothing new", () => {
  const { auto, reasons, card } = review();
  assert.equal(auto, false);
  assert.deepEqual(reasons, [
    "It is a native app: it was not run here, and a person decides on every version."
  ]);
  assert.match(card, /- Dynamic run: not possible for a native app/);
  assert.match(card, /- Nothing of what the scan looks for\./);
});

test("the card says where the app was built, and what is wrong with it comes first", () => {
  const top = (changes) => {
    const { reasons, card } = review(changes);
    return { first: reasons[0], card: card.slice(0, card.indexOf("<details>")) };
  };
  const built = top({});
  assert.ok(
    built.card.includes(
      "Built by `.github/workflows/release.yml` at `refs/tags/v1.1.0` ([the run](" + RUN + "))."
    )
  );
  // a build of a branch can upload to a tag: the card shows the branch, and the person judges
  const uploaded = top({ origin: { ...origin, proof: "upload", ref: "main" } });
  assert.match(
    uploaded.card,
    /Uploaded to the release by `.*release\.yml` at `main` \(\[the run\]/
  );
  assert.match(uploaded.first, /^It is a native app/);
  for (const [change, words] of [
    [undefined, /^Nobody checked which workflow this native app comes from/],
    [
      tools.readOrigin({ status: "unknown", why: "no record" }),
      /^Not provably .*`no record`\. It cannot be listed/
    ],
    [
      { ...origin, repository: "example/other" },
      /^It comes from a workflow of `example\/other`, not of/
    ]
  ]) {
    const { first, card } = top({ origin: change });
    assert.match(first, words);
    assert.ok(card.includes(first));
  }
});

test("review reads the origin file and writes it on the card", async () => {
  const dir = tempDir();
  const data = makeTpk({});
  const at = (name) => path.join(dir, name);
  writeFileSync(at("entry.json"), JSON.stringify(listed(data)));
  writeFileSync(at("origin.json"), JSON.stringify({ status: "unknown", why: "no record" }));
  mkdirSync(at("new"));
  for (const [name, content] of filesOf(data)) {
    mkdirSync(path.dirname(at("new/" + name)), { recursive: true });
    writeFileSync(at("new/" + name), content);
  }
  const args = "--clamav clean --osv clean".split(" ");
  for (const name of ["entry", "origin"]) args.push("--" + name, at(name + ".json"));
  args.push("--dir", at("new"), "--report", at("report.md"), "--decision", at("decision.json"));
  const deps = { resolver: { resolve: async () => ({}) }, storeRelease: async () => false };
  assert.equal(await main(["review", ...args], () => {}, deps), 0);
  assert.match(
    readFileSync(at("report.md"), "utf8"),
    /- Not provably built from its source: `no record`/
  );
});

test("an origin file of another shape stops the review", () => {
  assert.deepEqual(tools.readOrigin(origin), origin);
  for (const wrong of [
    null,
    {},
    { status: "fine" },
    { status: "unknown" },
    { ...origin, ref: undefined },
    { ...origin, proof: "word" },
    { ...origin, run: "x".repeat(501) }
  ]) {
    assert.throws(() => tools.readOrigin(wrong), /the origin has/);
  }
});

test("the card says in words what the code can do, and for an update only what is new", () => {
  const before = [finding("starts-programs", "execlp")];
  const now = [
    ...before,
    finding("opens-port", "listen"),
    finding("hidden-code", "res/data.bin"),
    finding("unreadable-code", "no symbols")
  ];
  const update = review({ scan: scanWith(now), previousScan: scanWith(before) });
  const top = update.card.slice(0, update.card.indexOf("<details>"));
  assert.match(top, /New in its code since the approved version/);
  assert.match(top, /- Can open a port: `listen`/);
  assert.match(top, /- Hides a \.NET or Windows program under another name: `res\/data\.bin`/);
  assert.match(top, /- Could not be read: `lib\/libcore\.so`/);
  assert.doesNotMatch(top, /execlp/);
  const first = review({ scan: scanWith(now), previousScan: undefined, previous: undefined });
  assert.match(first.card, /- Can start other programs: `execlp`/);
  const many = Array.from({ length: 9 }, (_, n) => finding("outside-folder", "/opt/" + String(n)));
  assert.match(
    review({ scan: scanWith(many) }).card,
    /outside its own: (`\/opt\/\d`,? ?){6} and 3 more/
  );
});

test("the entry names the machine code and the privileges; a person may add an effect", () => {
  const said = (changes) => review(changes).reasons.join("\n");
  const { entry: base } = { entry: listed(makeTpk({}, library), { effects: ["machine-code"] }) };
  assert.match(
    said({ entry: { ...base, effects: undefined } }),
    /set "effects" to \["machine-code"\]/
  );
  assert.doesNotMatch(
    said({ entry: { ...base, effects: ["listens", "machine-code"] } }),
    /set "effects"/
  );
  assert.match(said({ scan: scanWith([], {}) }), /set "effects" to \[\]/);
  assert.match(said({ entry: { ...base, privileges: [] } }), /not what the app asks for/);
  const launching = tools.scanPackage(
    filesOf(makeTpk({ privileges: ["internet", LAUNCH] }, library))
  );
  assert.doesNotMatch(said({ scan: launching }), /above the public level/);
});

async function bump(data, before) {
  const latest = {
    source: { ...before.source, tag: "v2.0.0", asset: "quiz-2.0.0.tpk" },
    artifactUrl: "https://example.invalid/2.tpk"
  };
  return tools.bumpEntry(
    { ...before, icon: { url: "https://example.invalid/i.png", sha256: "c".repeat(64), size: 9 } },
    { resolve: async () => ({}), latest: async () => latest },
    async () => data,
    undefined,
    { get: async () => ({}), getBytes: async () => data, unpack: async () => filesOf(data) }
  );
}

test("the bot writes what the new manifest asks for, and keeps what a person listed", async () => {
  const before = listed(makeTpk({}), { effects: ["listens"] });
  const next = await bump(makeTpk({ api: "8.0", privileges: [LAUNCH] }, library), before);
  assert.deepEqual(next.privileges, [LAUNCH]);
  assert.deepEqual(next.hosts, []);
  assert.equal(next.minTizen, "8.0");
  assert.deepEqual(next.effects, ["listens", "machine-code"]);
  const newer = await bump(makeTpk({ api: "6.5" }), listed(makeTpk({}), { minTizen: "10.0" }));
  assert.equal(newer.minTizen, "10.0");
  await assert.rejects(bump(makeTpk({ pkg: "org.example.other" }), before), /another package id/);
  await assert.rejects(
    bump(makeTpk({ attributes: 'type="dotnet" auto-restart="true"' }), before),
    /starts by itself/
  );
});

test("publish refuses two entries with one package id", async () => {
  const dir = tempDir();
  const one = listed(makeTpk({}));
  for (const id of ["quiz-app", "quiz-two"])
    writeFileSync(path.join(dir, id + ".json"), JSON.stringify({ ...one, id }));
  await assert.rejects(
    tools.publish({
      entriesDir: dir,
      siteDir: path.join(tempDir(), "site"),
      now: new Date("2026-12-31T12:00:00Z"),
      signer: sigstore.signer,
      trust: sigstore.trust
    }),
    /quiz-two\.json: quiz-app\.json has the package id org\.example\.quiz already/
  );
});
