import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { entry } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const {
  q,
  decideMerge,
  renderCard,
  renderReport,
  readAcceptedHosts,
  scanPackage,
  liveResolver
} = require("../dist/index.js");

const INTERNET = "http://tizen.org/privilege/internet";
const BOT = "catalog-bot";

const previous = entry("demo-app", {
  privileges: [INTERNET],
  hosts: ["api.example.invalid"]
});
const bumped = {
  ...previous,
  source: { ...previous.source, tag: "v1.1.0", asset: "demo-app-1.1.0.wgt" },
  artifact: {
    url: "https://example.invalid/v1.1.0/demo-app.wgt",
    sha256: "b".repeat(64),
    size: 2048
  }
};
const scan = {
  privileges: [INTERNET],
  hosts: ["api.example.invalid"],
  linkHosts: [],
  homeNetwork: [],
  findings: [
    { rule: "eval", file: "app.js", fileHash: "1111111111111111", line: 3, excerpt: "eval(code)" }
  ],
  effects: []
};
const clean = { clamav: "clean", osv: "clean" };
const noRevocations = { revoked: [] };
const SHA = "a".repeat(40);
const clocks = (loaded = true) =>
  [0, 30, 90, 365].map((offsetDays) => ({ offsetDays, hosts: [], cpuMs: 1, loaded }));
const dynamicFor = (value, extra = {}) => ({
  entryId: value.id,
  artifactSha256: value.artifact.sha256,
  clean: true,
  findings: [],
  perClock: clocks(),
  ...extra
});
const yaraClean = { hits: [], previousHits: [] };
const resolvedFor = (value) => ({
  ownerId: 1234,
  assetUrl: value.artifact.url,
  assetSha256: value.artifact.sha256
});

function input(changes = {}) {
  return {
    entry: bumped,
    previous,
    scan,
    previousScan: scan,
    external: clean,
    resolved: resolvedFor(bumped),
    prAuthor: BOT,
    botLogin: BOT,
    dynamic: dynamicFor(changes.entry ?? bumped),
    yara: yaraClean,
    revocations: noRevocations,
    scannedSha: SHA,
    ...changes
  };
}

test("a clean bump from the update bot, confirmed by GitHub, could merge alone", () => {
  assert.deepEqual(decideMerge(input()), { auto: true, reasons: [], notes: [] });
});

test("only a person calls a version urgent; the next version's update may drop the word", () => {
  const urgent = { version: "v1.1.0", reason: "Fixes a hole." };
  assert.deepEqual(decideMerge(input({ entry: { ...bumped, urgent } })).reasons, [
    "Only a person may call a version urgent."
  ]);
  assert.equal(decideMerge(input({ previous: { ...previous, urgent } })).auto, true);
});

const npmPrevious = entry("npm-app", {
  kind: "tizenbrew-mods",
  source: { type: "npm", package: "demo", version: "1.0.0", maintainers: ["a", "b"] },
  artifact: {
    url: "https://registry.npmjs.org/demo/-/demo-1.0.0.tgz",
    sha256: "c".repeat(64),
    size: 10
  }
});
const npmBumped = {
  ...npmPrevious,
  source: { ...npmPrevious.source, version: "1.0.1" },
  artifact: {
    url: "https://registry.npmjs.org/demo/-/demo-1.0.1.tgz",
    sha256: "d".repeat(64),
    size: 11
  }
};
const npmResolved = {
  tarballUrl: npmBumped.artifact.url,
  integrity: "sha512-x",
  maintainers: ["b", "a"]
};
const npmInput = (changes = {}) =>
  input({
    entry: npmBumped,
    previous: npmPrevious,
    resolved: npmResolved,
    integrity: "ok",
    ...changes
  });

const tagPrevious = entry("tag-app", {
  kind: "tizenbrew-app",
  source: {
    type: "github-tag",
    repo: "example/tag-app",
    ownerId: 1234,
    tag: "v1",
    commit: "c".repeat(40)
  },
  artifact: {
    url: "https://github.com/example/tag-app/archive/v1.tar.gz",
    sha256: "e".repeat(64),
    size: 5
  }
});
const tagBumped = {
  ...tagPrevious,
  source: { ...tagPrevious.source, tag: "v2", commit: "d".repeat(40) },
  artifact: {
    url: "https://github.com/example/tag-app/archive/v2.tar.gz",
    sha256: "f".repeat(64),
    size: 6
  }
};
const tagInput = (changes = {}) =>
  input({
    entry: tagBumped,
    previous: tagPrevious,
    scan: { ...scan, privileges: [] },
    previousScan: { ...scan, privileges: [] },
    resolved: { ownerId: 1234, commit: "d".repeat(40) },
    ...changes
  });

test("npm and tag updates that match their sources could merge alone too", () => {
  assert.deepEqual(decideMerge(npmInput()).reasons, []);
  assert.deepEqual(decideMerge(tagInput()).reasons, []);
});

// A new finding of a rule the approved version had too: shown, and no reason to wait.
const noted = (change, pattern) => {
  const decision = decideMerge(change);
  assert.equal(decision.auto, true, decision.reasons.join(" | "));
  assert.ok(
    decision.notes.some((note) => pattern.test(note)),
    decision.notes.join(" | ")
  );
};
const one = (change, pattern) => {
  const decision = decideMerge(change);
  assert.equal(decision.auto, false);
  assert.ok(
    decision.reasons.some((reason) => pattern.test(reason)),
    decision.reasons.join(" | ")
  );
  return decision;
};

test("a new app and a pull request that is not the bot's go to a person", () => {
  assert.equal(
    one(input({ previous: undefined, previousScan: undefined }), /new app/).reasons.length,
    1
  );
  assert.equal(one(input({ prAuthor: "someone" }), /update bot's pull requests/).reasons.length, 1);
  assert.equal(one(input({ prAuthor: undefined }), /update bot's pull requests/).reasons.length, 1);
  one(
    input({
      entry: { ...bumped, badge: "verified" },
      previous: { ...previous, badge: "verified" }
    }),
    /verified badge/
  );
});

test("the dynamic run, YARA and the scanned commit each have to be clean and present", () => {
  one(input({ dynamic: null }), /dynamic run did not happen/);
  one(input({ dynamic: undefined }), /dynamic run did not happen/);
  const bomb = {
    ...dynamicFor(bumped),
    clean: false,
    findings: [
      { kind: "undeclared-host", offsetDays: 90, detail: "bomb.test (GET Fetch)" },
      { kind: "undeclared-host", offsetDays: 365, detail: "bomb.test (GET Fetch)" },
      { kind: "crash", offsetDays: 0, detail: "crash: x" }
    ]
  };
  one(
    input({ dynamic: bomb }),
    /dynamic run found: `undeclared-host at \+90 days`, `undeclared-host at \+365 days`, `crash at \+0 days`/
  );
  one(
    input({ dynamic: dynamicFor(bumped, { perClock: clocks().slice(1) }) }),
    /did not load the app at every clock/
  );
  one(
    input({ dynamic: dynamicFor(bumped, { perClock: clocks(false) }) }),
    /did not load the app at every clock/
  );
  one(input({ dynamic: dynamicFor(previous) }), /about another entry or file/);
  const reached = clocks().map((clock) => ({ ...clock, hosts: ["api.new.test", "localhost"] }));
  one(
    input({ dynamic: dynamicFor(bumped, { perClock: reached }) }),
    /reached hosts whose domains observedHosts does not list: `api\.new\.test`/
  );
  const shown = { ...bumped, observedHosts: ["new.test"] };
  const before = { ...previous, observedHosts: ["new.test"] };
  assert.deepEqual(
    decideMerge(
      input({ entry: shown, previous: before, dynamic: dynamicFor(shown, { perClock: reached }) })
    ),
    { auto: true, reasons: [], notes: [] }
  );
  one(input({ yara: null }), /YARA could not scan/);
  const hit = "crypto_miner\tjs/a.js\t" + "1".repeat(16);
  one(
    input({ yara: { hits: [hit], previousHits: [] } }),
    /YARA matched 1 new file\(s\): rules `crypto_miner`/
  );
  // A match the approved version already had, in a file that did not change, is not new.
  assert.deepEqual(decideMerge(input({ yara: { hits: [hit], previousHits: [hit] } })).reasons, []);
  // ...but the same rule in a changed file is.
  const changed = "crypto_miner\tjs/a.js\t" + "2".repeat(16);
  one(input({ yara: { hits: [changed], previousHits: [hit] } }), /YARA matched 1 new/);
  one(input({ scannedSha: undefined }), /commit that was scanned is not recorded/);
  one(input({ scannedSha: "main" }), /commit that was scanned is not recorded/);
});

test("a version that revocations.json revokes never merges, and an unread list is a doubt", () => {
  const revoked = { revoked: [{ id: "demo-app", versions: ["v1.1.0"], reason: "stole data" }] };
  one(input({ revocations: revoked }), /revocations\.json revokes/);
  const elsewhere = { revoked: [{ id: "other-app", versions: ["v1.1.0"], reason: "x" }] };
  assert.deepEqual(decideMerge(input({ revocations: elsewhere })).reasons, []);
  one(input({ revocations: null }), /list of revoked versions was not checked/);
  one(input({ revocations: undefined }), /list of revoked versions was not checked/);
});

test("a rebuild recipe and the verified badge need the rebuild to match", () => {
  const recipe = { image: "node@sha256:" + "a".repeat(64), steps: ["make"], output: "a.wgt" };
  const built = { ...bumped, build: recipe };
  const builtBefore = { ...previous, build: recipe };
  const equal = { status: "equal", equal: true, differences: [], authorConfirmed: false };
  assert.deepEqual(
    decideMerge(input({ entry: built, previous: builtBefore, rebuild: equal })).reasons,
    []
  );
  one(input({ entry: built, previous: builtBefore }), /rebuild from source does not match/);
  one(
    input({
      entry: built,
      previous: builtBefore,
      rebuild: { ...equal, status: "different", equal: false }
    }),
    /rebuild from source does not match/
  );
  const verified = {
    entry: { ...built, badge: "verified" },
    previous: { ...builtBefore, badge: "verified" }
  };
  const reasons = decideMerge(input({ ...verified, rebuild: equal })).reasons;
  assert.deepEqual(reasons, [
    "The verified badge needs the author's confirmation file in the source."
  ]);
  assert.deepEqual(
    decideMerge(input({ ...verified, rebuild: { ...equal, authorConfirmed: true } })).reasons,
    []
  );
  assert.equal(decideMerge(input({ ...verified, rebuild: null })).reasons.length, 2);
  // Changing the recipe is a change to the entry, so a person looks at it.
  one(input({ entry: built, rebuild: equal }), /entry fields changed.*`build`/);
});

test("quoted text keeps no direction mark and no control character", () => {
  assert.equal(q("a\u202Eb\u2066c`\u0007d"), "`abc d`");
});

test("the report lists the dynamic findings and the rebuild differences as code spans", () => {
  const dynamic = {
    clean: false,
    findings: [{ kind: "undeclared-host", offsetDays: 90, detail: "@evil.test (GET Fetch)" }],
    perClock: [{ offsetDays: 90, hosts: ["evil.test"], cpuMs: 12 }]
  };
  const rebuild = {
    status: "different",
    equal: false,
    differences: ["js/app.js: content differs"],
    authorConfirmed: false
  };
  const given = input({ dynamic, rebuild });
  const report = renderReport({ ...given, decision: decideMerge(given) });
  assert.match(report, /- Dynamic run: \*\*findings\*\*/);
  assert.match(report, /- observedHosts: \[`"evil\.test"`\]/);
  assert.match(report, /- `undeclared-host` at \+90 days: `@evil\.test \(GET Fetch\)`/);
  assert.match(report, /- Rebuild from source: different\n {2}- `js\/app\.js: content differs`/);
  assert.match(report, /- Author confirmation in the source: missing/);
});

test("facts that GitHub or npm do not confirm go to a person: transfer, takeover, moved tag, replaced file", () => {
  // Same name, new numeric owner id: the entry's own ownerId is still the old one.
  one(
    input({ resolved: { ...resolvedFor(bumped), ownerId: 999 } }),
    /owner id on GitHub is `999`, not `1234`/
  );
  one(
    npmInput({ resolved: { ...npmResolved, maintainers: ["a", "mallory"] } }),
    /npm maintainers on the registry is `a, mallory`/
  );
  one(
    tagInput({ resolved: { ownerId: 1234, commit: "e".repeat(40) } }),
    /commit the tag points at now is `e+`/
  );
  one(
    input({ resolved: { ...resolvedFor(bumped), assetSha256: "9".repeat(64) } }),
    /release file digest on GitHub is/
  );
  one(
    input({ resolved: { ...resolvedFor(bumped), assetSha256: undefined } }),
    /release file digest on GitHub is/
  );
  // The attacker's own file under a new address.
  one(
    input({ resolved: { ...resolvedFor(bumped), assetUrl: "https://example.invalid/real.wgt" } }),
    /release file address on GitHub/
  );
  one(
    npmInput({ resolved: { ...npmResolved, tarballUrl: "https://evil.example.invalid/x.tgz" } }),
    /npm tarball address on the registry/
  );
  one(npmInput({ integrity: "mismatch" }), /npm integrity of the downloaded file/);
  one(npmInput({ integrity: undefined }), /npm integrity of the downloaded file/);
  one(input({ resolved: null }), /could not be asked/);
});

test("a source that moved since the last version is caught even when the entry copies the old facts", () => {
  one(
    npmInput({
      resolved: { ...npmResolved, maintainers: ["a", "b", "c"] },
      entry: { ...npmBumped, source: { ...npmBumped.source, maintainers: ["a", "b", "c"] } }
    }),
    /maintainers/
  );
  const moved = {
    ...tagBumped,
    source: { ...tagBumped.source, tag: "v1", commit: "e".repeat(40) }
  };
  one(
    tagInput({ entry: moved, resolved: { ownerId: 1234, commit: "e".repeat(40) } }),
    /commit of the same tag is `e+`, not `c+`/
  );
  one(
    input({ entry: { ...bumped, source: { ...bumped.source, repo: "someone/demo-app" } } }),
    /repository is/
  );
});

test("every entry field except the version pins must equal the approved one", () => {
  const edits = {
    name: "Another name",
    summary: "Another summary.",
    category: "audio",
    kind: "tizenbrew-mods",
    debugStart: true,
    minTizen: "9.0",
    badge: "community",
    hosts: ["api.example.invalid", "new.example.invalid"],
    privileges: [INTERNET, "http://tizen.org/privilege/application.launch"],
    author: { name: "Example", confirmed: false },
    rollout: { approvedBy: "human", mergedAt: "2001-01-01T00:00:00Z" },
    id: "other-app"
  };
  for (const [field, value] of Object.entries(edits)) {
    one(
      input({ entry: { ...bumped, [field]: value } }),
      new RegExp(`entry fields changed.*\`${field}\``)
    );
  }
  // The pins themselves may move.
  assert.deepEqual(decideMerge(input()).reasons, []);
  // So may what the entry says about the pinned version: the bot writes both with every update.
  const facts = { released: "2026-12-01", changes: "Fixes the player." };
  assert.deepEqual(decideMerge(input({ entry: { ...bumped, ...facts } })).reasons, []);
  const told = { ...previous, released: "2026-11-01", changes: "The first release." };
  assert.deepEqual(
    decideMerge(input({ previous: told, entry: { ...bumped, ...facts } })).reasons,
    []
  );
  assert.deepEqual(decideMerge(input({ previous: told })).reasons, []);
});

test("a widget's privileges must be what its own config.xml asks for", () => {
  one(
    input({
      entry: { ...bumped, privileges: [] },
      previous: { ...previous, privileges: [] },
      scan,
      previousScan: scan
    }),
    /not what the widget asks for \(missing: `internet`; extra: none\)/
  );
});

test("an update that lists its widget's own privileges waits only for a new one", () => {
  const READ = "http://tizen.org/privilege/filesystem.read";
  const grown = { ...scan, privileges: [READ, INTERNET] };
  const { reasons } = decideMerge(
    input({ entry: { ...bumped, privileges: [READ, INTERNET] }, scan: grown })
  );
  assert.equal(reasons.length, 1, reasons.join(" | "));
  assert.match(reasons[0], /new privilege.*filesystem\.read/);
  const fewer = { ...scan, privileges: [] };
  assert.deepEqual(
    decideMerge(input({ entry: { ...bumped, privileges: [] }, scan: fewer })).reasons,
    []
  );
});

test("an update that lists its widget's own privileges waits only for a new one", () => {
  const READ = "http://tizen.org/privilege/filesystem.read";
  const grown = { ...scan, privileges: [READ, INTERNET] };
  const { reasons } = decideMerge(
    input({ entry: { ...bumped, privileges: [READ, INTERNET] }, scan: grown })
  );
  assert.equal(reasons.length, 1, reasons.join(" | "));
  assert.match(reasons[0], /new privilege.*filesystem\.read/);
  const fewer = { ...scan, privileges: [] };
  assert.deepEqual(
    decideMerge(input({ entry: { ...bumped, privileges: [] }, scan: fewer })).reasons,
    []
  );
});

test("the revoked list only grows, and a revoked version cannot be pinned", () => {
  const revoked = { versions: ["v0.9.0"], reason: "bad" };
  const withRevoked = { ...previous, revoked };
  one(
    input({
      previous: withRevoked,
      entry: { ...bumped, revoked: { versions: [], reason: "bad" } }
    }),
    /lost a version/
  );
  one(input({ previous: withRevoked, entry: { ...bumped, revoked: undefined } }), /lost a version/);
  assert.deepEqual(
    decideMerge(
      input({
        previous: withRevoked,
        entry: { ...bumped, revoked: { versions: ["v0.9.0", "v0.9.1"], reason: "bad" } }
      })
    ).reasons,
    []
  );
  one(input({ entry: { ...bumped, revoked: { versions: ["v1.1.0"], reason: "bad" } } }), /revokes/);
  one(
    input({ previous: { ...previous, revoked: { versions: ["v1.1.0"], reason: "bad" } } }),
    /was revoked/
  );
});

test("a partner privilege goes to a person even when the last version asked for it too", () => {
  const kill = "http://tizen.org/privilege/appmanager.kill";
  const both = { ...scan, privileges: [kill] };
  one(tagInput({ scan: both, previousScan: both }), /above the public level: `appmanager\.kill`/);
});

test("the store's own partner privilege is new once and named; for any other app or privilege nothing changes", () => {
  const certificate = "http://tizen.org/privilege/appmanager.certificate";
  const kill = "http://tizen.org/privilege/appmanager.kill";
  const asks = (id, name, before = [name]) =>
    decideMerge(
      input({
        entry: { ...bumped, id },
        previous: { ...previous, id },
        scan: { ...scan, privileges: [name, INTERNET] },
        previousScan: { ...scan, privileges: [...before, INTERNET] }
      })
    );
  const store = asks("tizenshelf", certificate);
  assert.deepEqual(store.reasons, []);
  assert.match(store.notes.join(), /partner-level privilege `appmanager\.certificate`/);
  const first = asks("tizenshelf", certificate, []);
  assert.equal(first.reasons.length, 1, first.reasons.join(" | "));
  assert.match(first.reasons[0], /1 new privilege\(s\): `appmanager\.certificate`/);
  for (const [id, name] of [
    ["demo-app", certificate],
    ["tizenshelf", kill]
  ]) {
    const { reasons, notes } = asks(id, name);
    assert.match(reasons.join(), /above the public level/);
    assert.doesNotMatch(notes.join(), /partner-level/);
  }
});

test("scanner results, new privileges, hosts and findings, and a changed manifest go to a person", () => {
  one(input({ external: { clamav: "infected", osv: "clean" } }), /ClamAV reports an infection/);
  one(input({ external: { clamav: "error", osv: "clean" } }), /ClamAV could not scan/);
  one(
    input({ external: { clamav: "clean", osv: "vulnerable" } }),
    /OSV reports a known vulnerability/
  );
  one(input({ external: { clamav: "clean", osv: "error" } }), /OSV could not check/);
  one(
    input({
      scan: { ...scan, privileges: [INTERNET, "http://tizen.org/privilege/tv.inputdevice"] }
    }),
    /1 new privilege\(s\): `tv\.inputdevice`/
  );
  one(
    input({ scan: { ...scan, hosts: [...scan.hosts, "evil.example.net"] } }),
    /new domains: `evil\.example\.net`/
  );
  one(
    input({
      scan: {
        ...scan,
        findings: [
          ...scan.findings,
          { rule: "sdbd", file: "a.js", fileHash: "2222222222222222", line: 1, excerpt: "26101" }
        ]
      }
    }),
    /1 new finding\(s\): `sdbd`/
  );
  const manifest = { main: '"a.js"', websiteURL: '"https://a.invalid/"' };
  one(
    input({
      previousScan: { ...scan, manifest },
      scan: {
        ...scan,
        manifest: { ...manifest, websiteURL: '"https://evil.invalid/"', serviceFile: '"s.js"' }
      }
    }),
    /package\.json changed: `serviceFile`, `websiteURL`/
  );
  one(
    input({
      previousScan: { ...scan, manifest: { icon: "aa" } },
      scan: { ...scan, manifest: { icon: "bb" } }
    }),
    /^Its icon changed\.$/
  );
});

test("an update of a listed community app merges like a reviewed one", () => {
  // Jellyfin is listed with the community badge: the owner approved it when it was added.
  const community = input({
    entry: { ...bumped, badge: "community" },
    previous: { ...previous, badge: "community" }
  });
  assert.deepEqual(decideMerge(community), { auto: true, reasons: [], notes: [] });
});

test("a finding is its quote: a renamed chunk is not new, a changed binary is a note", () => {
  // Jellyfin 2026-12-09-0043 to 2026-12-12-0318: the same chunk under a new content-hashed name.
  const chunk = (file, fileHash) => ({
    rule: "obfuscation",
    file,
    fileHash,
    line: 1,
    excerpt: '"use strict";(self.webpackChunk=self.webpackChunk||[]).push([[40544],{6062:funct'
  });
  const before = {
    ...scan,
    findings: [chunk("www/user-settings.44f134673b9c168689f8.chunk.js", "c33c911622a8fd90")]
  };
  const after = {
    ...scan,
    findings: [chunk("www/user-settings.172b3e74c6af7443b00c.chunk.js", "38d5bd4567d1a08d")]
  };
  assert.equal(decideMerge(input({ previousScan: before, scan: after })).auto, true);
});

test("new or changed machine code always waits, and its reason names the files", () => {
  const binary = (rule, excerpt) => (file, fileHash) => ({ rule, file, fileHash, excerpt });
  const wasm = binary("binary-data", "WebAssembly code");
  const data = binary("binary-data", "not text and not a known media type");
  const native = binary("native-binary", "native executable code");
  const update = (before, after) =>
    input({ previousScan: { ...scan, findings: before }, scan: { ...scan, findings: after } });
  // Nuvio 1.5.6 to 1.5.7: one wasm module the same, one rebuilt.
  const same = wasm("assets/libs/quickjs-mvp.wasm", "78feb781f833aca3");
  const core = "services/tizen/runtime/dts/ffmpeg-core.wasm";
  const rebuilt = decideMerge(
    update([same, wasm(core, "a329ccec61ae77b8")], [same, wasm(core, "3b1924ddd70511e0")])
  );
  assert.deepEqual(rebuilt.reasons, [
    `It has new or changed machine code, which the owner looks at: \`${core}\`.`
  ]);
  assert.deepEqual(rebuilt.notes, []);
  assert.deepEqual(decideMerge(update([native("a.so", "1")], [native("a.so", "2")])).reasons, [
    "It has new or changed machine code, which the owner looks at: `a.so`."
  ]);
  // The first of its kind in the app has this one reason too, and a long list ends in a count.
  const many = ["a", "b", "c", "d", "e", "f", "g"].map((name) => native(`${name}.so`, name));
  assert.deepEqual(decideMerge(update([], many)).reasons, [
    "It has new or changed machine code, which the owner looks at: " +
      "`a.so`, `b.so`, `c.so`, `d.so`, `e.so` and 2 more."
  ]);
  // The same bytes under a new name are the code that the approved version had.
  assert.equal(decideMerge(update([native("a.so", "1")], [native("b.so", "1")])).auto, true);
  noted(update([data("x.mem", "1")], [data("x.mem", "2")]), /1 new finding\(s\): `binary-data`/);
});

test("a new finding waits only when its rule never fired in the approved version", () => {
  // OpenIPTV 2.1.4 to 2.2.0: a rebuilt bundle quotes the same parser anew.
  const at = (rule, excerpt) => ({
    rule,
    file: "assets/index.js",
    fileHash: "1",
    line: 14,
    excerpt
  });
  const before = { ...scan, findings: [at("obfuscation", "if(!s||typeof s!=`object`||s.forma")] };
  const rebuilt = at(
    "obfuscation",
    "`),s;try{s=JSON.parse(o[0])}catch{return null}if(!s||typeof s!=`object`||s.forma"
  );
  noted(
    input({ previousScan: before, scan: { ...scan, findings: [rebuilt] } }),
    /1 new finding\(s\): `obfuscation`, of rules the approved version had too/
  );
  one(
    input({
      previousScan: before,
      scan: { ...scan, findings: [rebuilt, at("child-process", 'require("child_process")')] }
    }),
    /1 new finding\(s\): `child-process`, of rules the approved version did not have/
  );
});

test("a quote copied to a second place is a new finding, of a rule the app had: a note", () => {
  const call = (file) => ({
    rule: "remote-script",
    file,
    fileHash: "0",
    line: 1,
    excerpt: "import(u)"
  });
  noted(
    input({
      previousScan: { ...scan, findings: [call("a.js")] },
      scan: { ...scan, findings: [call("a.js"), call("b.js")] }
    }),
    /1 new finding\(s\): `remote-script`/
  );
});

test("a new host of a known domain is a note; a new domain, even under a shared suffix, waits", () => {
  const withHosts = (hosts) => ({ ...scan, hosts });
  const same = decideMerge(input({ scan: withHosts([...scan.hosts, "cdn.example.invalid"]) }));
  assert.equal(same.auto, true);
  assert.deepEqual(same.notes, ["New hosts of domains it already used: `cdn.example.invalid`."]);
  // An update that starts to fetch from a domain of its own waits.
  one(
    input({ scan: withHosts([...scan.hosts, "collect.example.net"]) }),
    /new domains: `collect\.example\.net`/
  );
  // Anyone can register under github.io: a.github.io says nothing about b.github.io.
  one(
    input({
      previousScan: withHosts(["a.github.io"]),
      scan: withHosts(["a.github.io", "b.github.io"])
    }),
    /new domains: `b\.github\.io`/
  );
  // A host that was only a link and now is in code waits like any new domain.
  one(
    input({
      previousScan: { ...scan, linkHosts: ["policies.google.com"] },
      scan: withHosts([...scan.hosts, "policies.google.com"])
    }),
    /new domains: `policies\.google\.com`/
  );
  // OpenIPTV 2.1.2: hosts only in links of its privacy page are notes.
  const links = decideMerge(
    input({ scan: { ...scan, linkHosts: ["docs.github.com", "policies.google.com"] } })
  );
  assert.equal(links.auto, true);
  assert.match(links.notes.join(), /only in links or documents: `docs\.github\.com`/);
});

test("with every host allowed, a new host that only a link names waits like one in code", () => {
  const open = { ...previous, hosts: ["*"], observedHosts: ["api.example.invalid"] };
  const update = { ...bumped, hosts: ["*"], observedHosts: ["api.example.invalid"] };
  const linked = (...linkHosts) =>
    input({
      entry: update,
      previous: open,
      previousScan: { ...scan, linkHosts: ["docs.github.com"] },
      scan: { ...scan, linkHosts: ["docs.github.com", ...linkHosts] },
      acceptedHosts: ["i.ytimg.com"]
    });
  const waits = decideMerge(linked("shop.example.net", "help.github.com"));
  assert.deepEqual(waits.reasons, [
    "Its links or documents name new domains, and its entry lets it open every host: `shop.example.net`."
  ]);
  assert.deepEqual(waits.notes, ["New hosts named only in links or documents: `help.github.com`."]);
  // A known domain, an accepted host and a name that cannot exist stay notes, and so does all
  // that the approved version linked to.
  noted(
    linked("cdn.example.invalid", "help.github.com", "i.ytimg.com", "a.test"),
    /only in links or documents: `cdn\.example\.invalid`, `help\.github\.com`, `i\.ytimg\.com`, `a\.test`/
  );
  assert.deepEqual(decideMerge(linked()).notes, []);
});

test("a name that nobody can register is a note; example.com and look-alikes wait", () => {
  // Nuvio 1.6.2 shows indexer.example as the hint of a text field.
  const reserved = ["indexer.example", "a.b.test", "x.invalid"];
  const decision = decideMerge(input({ scan: { ...scan, hosts: [...scan.hosts, ...reserved] } }));
  assert.equal(decision.auto, true);
  assert.deepEqual(decision.notes, [
    "Names that do not exist: `indexer.example`, `a.b.test`, `x.invalid`."
  ]);
  for (const host of ["hydra.example.com", "example.org", "a.example.co", "mytest", "a.contest"]) {
    const waits = decideMerge(input({ scan: { ...scan, hosts: [...scan.hosts, host] } }));
    assert.deepEqual(waits.reasons, [`It talks to new domains: \`${host}\`.`]);
  }
});

test("a host the owner accepted for every app is a note; the names beside it wait", () => {
  const acceptedHosts = ["i.ytimg.com"];
  const withHost = (host) => ({ ...scan, hosts: [...scan.hosts, host] });
  const decision = decideMerge(input({ acceptedHosts, scan: withHost("i.ytimg.com") }));
  assert.equal(decision.auto, true);
  assert.deepEqual(decision.notes, ["Hosts accepted for every app: `i.ytimg.com`."]);
  one(input({ scan: withHost("i.ytimg.com") }), /new domains: `i\.ytimg\.com`/);
  for (const host of ["s.ytimg.com", "ytimg.com", "x.i.ytimg.com"])
    assert.deepEqual(decideMerge(input({ acceptedHosts, scan: withHost(host) })).reasons, [
      `It talks to new domains: \`${host}\`.`
    ]);
});

test("the list of accepted hosts holds exact names, each with its reason", () => {
  const item = { host: "i.ytimg.com", gives: "pictures", why: "It takes nothing." };
  const read = (...items) => readAcceptedHosts(JSON.stringify(items));
  assert.deepEqual(read(item), ["i.ytimg.com"]);
  for (const host of ["*", "*.ytimg.com", "ytimg", "https://i.ytimg.com", "I.ytimg.com", 7])
    assert.throws(() => read(item, { ...item, host }), /not one exact host name/);
  assert.throws(() => read({ ...item, why: "" }), /needs "gives" and "why"/);
  assert.throws(() => readAcceptedHosts("{}"), /not a list/);
});

test("an update that starts reaching the home network waits, unless its page says so", () => {
  // PadThru and PC Stream look for a gaming PC on 10.0.0.x; DuoBeam reached 0.0.0.0.
  const lan = clocks().map((clock) => ({ ...clock, hosts: ["10.0.0.1", "10.0.0.254", "0.0.0.0"] }));
  one(
    input({ dynamic: dynamicFor(bumped, { perClock: lan }) }),
    /starts reaching the home network \(`0\.0\.0\.0`, `10\.0\.0\.1`, `10\.0\.0\.254`\)/
  );
  one(
    input({ scan: { ...scan, homeNetwork: ["172.16.5.20"] } }),
    /starts reaching the home network/
  );
  // Nuvio shows a private server address as a hint in both versions: not a start.
  const hint = { ...scan, homeNetwork: ["172.16.0.10"] };
  assert.equal(decideMerge(input({ previousScan: hint, scan: hint })).auto, true);
  const pc = { ...bumped, requires: ["gaming-pc"], effects: ["home-network"] };
  assert.deepEqual(
    decideMerge(
      input({
        entry: pc,
        previous: { ...previous, requires: ["gaming-pc"], effects: ["home-network"] },
        dynamic: dynamicFor(pc, { perClock: lan })
      })
    ),
    { auto: true, reasons: [], notes: [] }
  );
});

test("a minifier's new short names do not make a quote new where the literal is the meaning", () => {
  const at = (rule, excerpt) => ({ rule, file: "app.js", fileHash: "1", line: 1, excerpt });
  // OpenIPTV 2.1.0 and 2.1.2: the same local stream address under renamed variables.
  const before = at(
    "loopback",
    "return dp.set(n,a),a}var Bp=()=>`http://127.0.0.1:${Qf}/live.m3u8`;async function Vp(){if(Zf!==`serving`||!$f"
  );
  const after = at(
    "loopback",
    "return op.set(n,a),a}var Fp=()=>`http://127.0.0.1:${qf}/live.m3u8`;async function Ip(){if(Kf!==`serving`||!Jf"
  );
  assert.equal(
    decideMerge(
      input({ previousScan: { ...scan, findings: [before] }, scan: { ...scan, findings: [after] } })
    ).auto,
    true
  );
  // Another address is another quote.
  noted(
    input({
      previousScan: { ...scan, findings: [before] },
      scan: { ...scan, findings: [at("loopback", after.excerpt.replace("127.0.0.1", "127.0.0.2"))] }
    }),
    /1 new finding\(s\): `loopback`/
  );
  // A short domain or path is no name: swapping one is a new quote, in a string or not.
  for (const [rule, was, now] of [
    [
      "remote-script",
      'e=document.createElement("script");e.src="//cdn.ab.io/x.js"',
      'e=document.createElement("script");e.src="//cdn.zz.io/x.js"'
    ],
    ["remote-script", "<script src=//cdn.ab.io/x.js>", "<script src=//cdn.zz.io/x.js>"],
    ["websocket", "t=new WebSocket(`wss://ab.io/${Qf}`)", "t=new WebSocket(`wss://zz.io/${qf}`)"],
    ["websocket", "t=new WebSocket('wss://ab.io/s')", "t=new WebSocket('wss://ab.io/t')"],
    // The excerpt starts inside a string: the domain after its closing quote is still text.
    ["remote-script", 'x.js";s.src=n+".ab.io/x.js";', 'x.js";s.src=n+".zz.io/x.js";']
  ]) {
    noted(
      input({
        previousScan: { ...scan, findings: [at(rule, was)] },
        scan: { ...scan, findings: [at(rule, now)] }
      }),
      new RegExp(`1 new finding\\(s\\): \`${rule}\``)
    );
  }
  // For eval the name is what runs: a new name is a new finding.
  noted(
    input({
      previousScan: { ...scan, findings: [at("eval", "x=eval(Qf)")] },
      scan: { ...scan, findings: [at("eval", "x=eval(qf)")] }
    }),
    /1 new finding\(s\): `eval`/
  );
});

test("a YARA hit on the same bytes under a new file name is not new", () => {
  const hit = (file, hash) => `crypto_miner\t${file}\t${hash}`;
  const yara = (hits, previousHits) => ({ hits, previousHits });
  assert.equal(
    decideMerge(input({ yara: yara([hit("a.1f.js", "abcd")], [hit("a.9e.js", "abcd")]) })).auto,
    true
  );
  one(
    input({ yara: yara([hit("a.1f.js", "ef01")], [hit("a.9e.js", "abcd")]) }),
    /YARA matched 1 new/
  );
});

test("without an earlier scan, the previous entry's lists are the baseline", () => {
  one(
    input({
      previousScan: undefined,
      scan: { ...scan, hosts: ["api.example.invalid", "new.example.net"] }
    }),
    /new domains: `new\.example\.net`/
  );
});

test("a finding in an unchanged file stays known; a changed file's findings are all new", () => {
  const same = { ...scan, findings: [{ ...scan.findings[0], line: 40 }] };
  assert.deepEqual(decideMerge(input({ scan: same })).reasons, []);
  const edited = scanPackage(new Map([["app.js", Buffer.from("a = eval(x);")]]));
  const base = scanPackage(new Map([["app.js", Buffer.from("a = eval(x);")]]));
  const grown = scanPackage(new Map([["app.js", Buffer.from("a = eval(x); b = eval(y);")]]));
  const known = { ...scan, findings: base.findings };
  assert.deepEqual(
    decideMerge(input({ scan: { ...scan, findings: edited.findings }, previousScan: known }))
      .reasons,
    []
  );
  noted(
    input({ scan: { ...scan, findings: grown.findings }, previousScan: known }),
    /new finding\(s\): `eval`/
  );
  const swapped = scanPackage(new Map([["lib/x.node", Buffer.from("other binary")]]));
  const original = scanPackage(new Map([["lib/x.node", Buffer.from("first binary")]]));
  one(
    input({
      scan: { ...scan, findings: swapped.findings },
      previousScan: { ...scan, findings: original.findings }
    }),
    /new or changed machine code, which the owner looks at: `lib\/x\.node`/
  );
});

test("several failed conditions each add a reason", () => {
  const decision = decideMerge(
    input({ prAuthor: "someone", external: { clamav: "infected", osv: "error" } })
  );
  assert.equal(decision.reasons.length, 3);
});

test("untrusted text in reasons is always a code span", () => {
  const evil = "`@everyone` [x](http://evil.invalid)\n# h";
  const decision = decideMerge(
    npmInput({ entry: { ...npmBumped, source: { ...npmBumped.source, package: evil } } })
  );
  const reason = decision.reasons.find((text) => /npm package/.test(text));
  assert.ok(reason);
  assert.ok(!/^[^`]*@everyone/.test(reason) && !reason.includes("\n"));
  assert.match(reason, /npm package is ` @everyone/);
});

test("the report has its sections in order and says what would happen", () => {
  const evil = {
    ...scan,
    hosts: [...scan.hosts, "evil.example.invalid"],
    findings: [
      ...scan.findings,
      {
        rule: "eval",
        file: "x`y.js",
        fileHash: "3".repeat(16),
        line: 1,
        excerpt: "@everyone [click](http://x)\n# heading `tick`"
      }
    ]
  };
  const input1 = input({ scan: evil, entry: { ...bumped, name: "@maintainers" } });
  const report = renderReport({ ...input1, decision: decideMerge(input1) });
  const headings = [...report.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
  assert.deepEqual(headings, [
    "Decision",
    "Privileges",
    "Hosts",
    "Findings",
    "Scanners",
    "Identity checks"
  ]);
  assert.match(report, /Needs a person\./);
  assert.match(report, /- Added: `evil\.example\.invalid`/);
  assert.match(
    report,
    /- `eval`: 2, \*\*1 new\*\*\n {2}- \*\*new\*\* `x y\.js:1`: `@everyone \[click\]\(http:\/\/x\) # heading {2}tick `/
  );
  assert.match(report, /- ClamAV: clean/);
  assert.ok(!/^# /m.test(report));
  const good = input();
  const text = renderReport({ ...good, decision: decideMerge(good) });
  assert.match(text, /Can merge on its own\.\*\*/);
  assert.match(text, /- YARA: clean/);
  assert.match(text, /- Dynamic run: clean/);
  assert.match(text, /- ok: owner id on GitHub/);
  const first = input({ previous: undefined, previousScan: undefined });
  assert.match(
    renderReport({ ...first, decision: decideMerge(first) }),
    /No earlier version to compare with/
  );
  const unresolved = input({ resolved: null });
  assert.match(
    renderReport({ ...unresolved, decision: decideMerge(unresolved) }),
    /could not be asked, so the source facts are unconfirmed/
  );
  const many = {
    ...scan,
    findings: Array.from({ length: 60 }, (_, i) => ({
      rule: "sdbd",
      file: "a.js",
      fileHash: "4".repeat(16),
      line: i + 1,
      excerpt: "26101"
    }))
  };
  const long = input({ scan: many });
  assert.match(
    renderReport({ ...long, decision: decideMerge(long) }),
    /- `sdbd`: 60, \*\*60 new\*\*\n(?: {2}- \*\*new\*\* `a\.js:\d+`: `26101`\n){3} {2}- and 57 more/
  );
});

test("the live resolver asks GitHub and npm read-only, with a stub standing in for the network", async () => {
  const asked = [];
  const get = async (url) => {
    asked.push(url);
    if (url === "https://api.github.com/repos/example/demo-app") return { owner: { id: 1234 } };
    if (url === "https://api.github.com/repos/example/demo-app/releases/tags/v1.1.0") {
      return {
        assets: [
          { name: "other.wgt", browser_download_url: "https://x.invalid/other" },
          {
            name: "demo-app-1.1.0.wgt",
            browser_download_url:
              "https://github.com/x/releases/download/v1.1.0/demo-app-1.1.0.wgt",
            digest: `sha256:${"b".repeat(64)}`,
            size: 2048
          }
        ]
      };
    }
    if (url === "https://registry.npmjs.org/@scope%2fdemo/1.0.1") {
      return {
        dist: {
          tarball: "https://registry.npmjs.org/@scope/demo/-/demo-1.0.1.tgz",
          integrity: "sha512-abc"
        },
        maintainers: [{ name: "a" }, { name: "b" }]
      };
    }
    throw new Error("unexpected " + url);
  };
  const resolver = liveResolver({
    get,
    lsRemote: (repo, tag) => (tag === "v2" ? "d".repeat(40) : undefined)
  });
  const release = await resolver.resolve({
    ...bumped,
    source: { ...bumped.source, asset: "demo-app-1.1.0.wgt" }
  });
  assert.deepEqual(release, {
    ownerId: 1234,
    assetUrl: "https://github.com/x/releases/download/v1.1.0/demo-app-1.1.0.wgt",
    assetSha256: "b".repeat(64),
    assetSize: 2048
  });
  const tag = { ...tagBumped, source: { ...tagBumped.source, repo: "example/demo-app" } };
  assert.deepEqual(await resolver.resolve(tag), { ownerId: 1234, commit: "d".repeat(40) });
  const npm = await resolver.resolve({
    ...npmBumped,
    source: { ...npmBumped.source, package: "@scope/demo", version: "1.0.1" }
  });
  assert.deepEqual(npm, {
    tarballUrl: "https://registry.npmjs.org/@scope/demo/-/demo-1.0.1.tgz",
    integrity: "sha512-abc",
    maintainers: ["a", "b"]
  });
  await assert.rejects(
    resolver.resolve({ ...bumped, source: { ...bumped.source, asset: "missing.wgt" } }),
    /has no file missing\.wgt/
  );
  assert.ok(asked.every((url) => url.startsWith("https://")));
});

test("the review card: icon, name, version change, a line of checks and links", () => {
  const icon = { url: "https://example.invalid/icon.png", sha256: "c".repeat(64), size: 100 };
  const given = input({
    entry: { ...bumped, icon, links: { homepage: "https://example.invalid/" } },
    yara: yaraClean,
    dynamic: dynamicFor(bumped)
  });
  const report = renderCard({ ...given, decision: decideMerge(given) });
  // On top the app, the version change and the decision; the rest under Details.
  const [, details] = report.split("<details><summary>Details</summary>");
  assert.match(
    report,
    /^\*\*`[^`]+`\*\* `demo-app` `v1\.0\.0` → `v1\.1\.0`\n\n\*\*Needs a person\.\*\*\n\n- These entry fields changed[^\n]*\n\n<details>/
  );
  assert.ok(
    details.includes(`<img src="${icon.url}" width="64" height="64" align="right" alt="">`)
  );
  assert.ok(report.trimEnd().endsWith("</details>"));
  assert.match(report, /privileges \+0 −0 · hosts \+0 −0 · findings 1 · ClamAV clean/);
  assert.match(report, /YARA no new match · dynamic clean · rebuild no recipe/);
  assert.match(
    report,
    /\[upstream diff\]\(https:\/\/github\.com\/[^)]+\/compare\/v1\.0\.0\.\.\.v1\.1\.0\)/
  );
  assert.match(report, /\[homepage\]\(https:\/\/example\.invalid\/\)/);
  // what the entry still lacks for its badge is a hint on the card, never a reason to wait
  assert.match(report, /- A reviewed app should have art\.hero/);
  assert.equal(decideMerge(given).reasons.join().includes("art"), false);
  // An address that could close the tag or the link is left out, not escaped.
  const odd = input({
    entry: { ...bumped, icon: { ...icon, url: 'https://x.invalid/a"onerror=b' } }
  });
  assert.ok(!renderCard({ ...odd, decision: decideMerge(odd) }).includes("<img"));
  const fresh = input({ previous: undefined, previousScan: undefined });
  assert.match(renderCard({ ...fresh, decision: decideMerge(fresh) }), /new app at `v1\.1\.0`/);
  // Many reasons: two on top and a count; every one is under Details.
  const reasons = ["One.", "Two.", "Three.", "Four."];
  const many = renderCard({ ...given, decision: { auto: false, reasons, notes: [] } });
  const [top, rest] = many.split("<details>");
  assert.deepEqual(top.trim().split("\n").filter(Boolean).slice(1), [
    "**Needs a person.**",
    "- One.",
    "- Two.",
    "- And 2 more reasons, under Details."
  ]);
  assert.match(rest, /- Three\.\n- Four\./);
});

test("a field added or dropped since the approved entry is a changed field", () => {
  one(
    input({ entry: { ...bumped, observedHosts: ["cdn.example.invalid"] } }),
    /entry fields changed.*`observedHosts`/
  );
  one(
    input({ previous: { ...previous, observedHosts: ["cdn.example.invalid"] } }),
    /entry fields changed.*`observedHosts`/
  );
});

test("a fact GitHub or npm leave out is shown as missing and never passes", () => {
  const reasons = (change) => decideMerge(change).reasons.join(" | ");
  const github = reasons(input({ resolved: {} }));
  assert.match(github, /owner id on GitHub is `unknown`, not `1234`/);
  assert.match(github, /owner id since the last version is `unknown`/);
  assert.match(github, /release file address on GitHub is `none`/);
  assert.match(reasons(tagInput({ resolved: {} })), /commit the tag points at now is `unknown`/);
  const npm = reasons(npmInput({ resolved: {} }));
  assert.match(npm, /npm tarball address on the registry is `none`/);
  assert.match(npm, /npm maintainers on the registry is ``, not `a, b`/);
  assert.match(npm, /npm maintainers since the last version is ``/);
});

test("the card links a tag's commits; the report reads the earlier entry when there was no earlier scan", () => {
  const tag = tagInput();
  const card = renderCard({ ...tag, decision: decideMerge(tag) });
  const c = "c".repeat(40);
  const d = "d".repeat(40);
  assert.match(
    card,
    new RegExp(`\\[commit\\]\\(https://github\\.com/example/tag-app/commit/${d}\\)`)
  );
  assert.match(
    card,
    new RegExp(
      `\\[upstream diff\\]\\(https://github\\.com/example/tag-app/compare/${c}\\.\\.\\.${d}\\)`
    )
  );
  // Without an earlier scan, the earlier entry's lists are what the new scan is compared with.
  const wider = { ...scan, hosts: [...scan.hosts, "new.example.invalid"], findings: [] };
  const unscanned = input({ scan: wider, previousScan: undefined });
  const decided = { ...unscanned, decision: decideMerge(unscanned) };
  assert.match(renderCard(decided), /privileges \+0 −0 · hosts \+1 −0/);
  assert.match(renderReport(decided), /## Hosts\n\n- Added: `new\.example\.invalid`/);
});

test("the report names a finding's file alone when it has no line, and shows what changed", () => {
  const lineless = {
    ...scan,
    findings: [{ rule: "eval", file: "app.js", fileHash: "1".repeat(16), excerpt: "eval(x)" }]
  };
  const moved = input({ scan: lineless, resolved: { ...resolvedFor(bumped), ownerId: 999 } });
  const report = renderReport({ ...moved, decision: decideMerge(moved) });
  assert.match(report, /- `eval`: 1, \*\*1 new\*\*\n {2}- \*\*new\*\* `app\.js`: `eval\(x\)`/);
  assert.match(report, /- \*\*changed\*\*: owner id on GitHub: `1234` to `999`/);
});

test("the card and report say when the dynamic run found something and whether the author confirmed", () => {
  const rebuilt = (authorConfirmed) => ({
    status: "equal",
    equal: true,
    differences: [],
    authorConfirmed
  });
  const finding = { kind: "sdbd", offsetDays: 30, detail: "127.0.0.1:26101" };
  const found = input({
    dynamic: dynamicFor(bumped, { clean: false, findings: [finding] }),
    rebuild: rebuilt(true)
  });
  const decided = { ...found, decision: decideMerge(found) };
  assert.match(renderCard(decided), /dynamic \*\*findings\*\* · rebuild equal/);
  assert.match(renderReport(decided), /- Author confirmation in the source: found/);
  const missing = input({ rebuild: rebuilt(false) });
  assert.match(
    renderReport({ ...missing, decision: decideMerge(missing) }),
    /- Author confirmation in the source: missing/
  );
});

test("the entry lists the effects the scan found, and a new effect waits for the owner", () => {
  const serving = { ...scan, effects: ["listens", "service"] };
  one(
    input({
      scan: serving,
      previousScan: serving,
      previous: { ...previous, effects: ["listens", "service"] }
    }),
    /^The entry's effects \(none\) are not what the scan found: set "effects" to \["listens","service"\]\.$/
  );
  const listed = { ...bumped, effects: ["listens", "service"] };
  assert.deepEqual(
    decideMerge(
      input({
        entry: listed,
        previous: { ...previous, effects: ["listens", "service"] },
        scan: serving,
        previousScan: serving,
        dynamic: dynamicFor(listed)
      })
    ),
    { auto: true, reasons: [], notes: [] }
  );
  const reasons = decideMerge(
    input({ entry: listed, scan: serving, dynamic: dynamicFor(listed) })
  ).reasons;
  assert.ok(
    reasons.includes("It has new effects on the TV: `listens`, `service`."),
    reasons.join("\n")
  );
  const shown = input({ entry: listed, scan: serving, dynamic: dynamicFor(listed) });
  assert.match(
    renderCard({ ...shown, decision: decideMerge(shown) }),
    /Effects on the TV: `listens`, `service` \(\*\*new: `listens`, `service`\*\*\)/
  );
});
