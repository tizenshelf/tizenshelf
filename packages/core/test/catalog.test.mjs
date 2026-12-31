import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const {
  currentVersion,
  forTv,
  tvRefusal,
  validateEntry,
  isRolledOut,
  isRevoked,
  readRevocations,
  installedPart,
  PRESENTATION_FIELDS,
  tvYear,
  tvYears,
  versionLabel,
  versionParts
} = { ...require("../dist/index.js"), ...require("../dist/catalog.js") };

const base = {
  id: "demo-app",
  name: "Demo app",
  summary: "Shows what an entry looks like.",
  category: "tools",
  kind: "wgt",
  source: {
    type: "github-release",
    repo: "example/demo",
    ownerId: 1234,
    tag: "v1.0.0",
    asset: "demo.wgt"
  },
  artifact: {
    url: "https://example.invalid/demo.wgt",
    sha256: "a".repeat(64),
    size: 1024
  },
  author: { name: "Example", github: "example", confirmed: true },
  badge: "reviewed",
  privileges: ["http://tizen.org/privilege/internet"],
  hosts: ["example.invalid"],
  minTizen: "3.0",
  debugStart: false,
  rollout: { approvedBy: "human", mergedAt: "2026-12-01T00:00:00Z" }
};

const variants = {
  wgt: base,
  "tizenbrew-app": {
    ...base,
    kind: "tizenbrew-app",
    source: {
      type: "github-tag",
      repo: "example/demo",
      ownerId: 1234,
      tag: "v1.0.0",
      commit: "b".repeat(40)
    }
  },
  "tizenbrew-mods": {
    ...base,
    kind: "tizenbrew-mods",
    debugStart: true,
    source: { type: "npm", package: "@example/demo", version: "1.2.3", maintainers: ["example"] }
  },
  "tizenbrew-service": {
    ...base,
    kind: "tizenbrew-service",
    source: { type: "npm", package: "demo", version: "0.1.0", maintainers: ["a", "b"] }
  }
};

const clone = (value) => JSON.parse(JSON.stringify(value));

function without(entry, path) {
  const copy = clone(entry);
  const parts = path.split(".");
  let node = copy;
  for (const part of parts.slice(0, -1)) node = node[part];
  delete node[parts.at(-1)];
  return copy;
}

test("a valid entry of each kind is accepted and returned", () => {
  for (const [kind, entry] of Object.entries(variants)) {
    assert.equal(validateEntry(entry).kind, kind);
  }
  const revoked = { ...base, revoked: { versions: ["1.0.0"], reason: "bad build" } };
  assert.deepEqual(validateEntry(revoked).revoked, revoked.revoked);
  const noGithub = clone(base);
  delete noGithub.author.github;
  assert.equal(validateEntry(noGithub).author.github, undefined);
});

test("every required field is named when it is missing", () => {
  const required = [
    "id",
    "name",
    "summary",
    "category",
    "kind",
    "source",
    "source.type",
    "source.repo",
    "source.ownerId",
    "source.tag",
    "source.asset",
    "artifact",
    "artifact.url",
    "artifact.sha256",
    "artifact.size",
    "author",
    "author.name",
    "author.confirmed",
    "badge",
    "privileges",
    "hosts",
    "minTizen",
    "debugStart",
    "rollout",
    "rollout.approvedBy",
    "rollout.mergedAt"
  ];
  for (const path of required) {
    assert.throws(
      () => validateEntry(without(base, path)),
      (error) => error.code === "ENTRY_INVALID" && error.message.startsWith(path + ":"),
      path
    );
  }
  for (const path of ["source.package", "source.version", "source.maintainers"]) {
    assert.throws(
      () => validateEntry(without(variants["tizenbrew-mods"], path)),
      (error) => error.code === "ENTRY_INVALID" && error.message.startsWith(path + ":"),
      path
    );
  }
  assert.throws(() => validateEntry(without(variants["tizenbrew-app"], "source.commit")), {
    message: /^source\.commit:/
  });
});

test("wrong values are refused with the field's path", () => {
  const wrong = [
    ["id", "Bad_Id"],
    ["id", "ab"],
    ["id", "a".repeat(41)],
    ["category", "movies"],
    ["kind", "exe"],
    ["badge", "gold"],
    ["artifact.url", "http://example.invalid/x"],
    ["artifact.sha256", "ABC"],
    ["artifact.size", 0],
    ["artifact.size", 1.5],
    ["minTizen", "three"],
    ["debugStart", "yes"],
    ["privileges", "internet"],
    ["privileges", [1]],
    // Partner and platform privileges are never granted to a catalog app.
    ["privileges", ["http://tizen.org/privilege/appmanager.kill"]],
    ["privileges", ["http://developer.samsung.com/privilege/drminfo"]],
    ["rollout.approvedBy", "bot"],
    ["rollout.mergedAt", "yesterday"],
    ["source.ownerId", "1234"],
    ["source.repo", "no-slash"],
    ["source.type", "ftp"],
    ["author.confirmed", 1],
    ["revoked", { versions: "1.0.0", reason: "x" }],
    ["revoked", { versions: [], reason: "" }]
  ];
  for (const [path, value] of wrong) {
    const copy = clone(base);
    const parts = path.split(".");
    let node = copy;
    for (const part of parts.slice(0, -1)) node = node[part];
    node[parts.at(-1)] = value;
    assert.throws(
      () => validateEntry(copy),
      (error) => error.code === "ENTRY_INVALID" && error.message.startsWith(path.split(".")[0]),
      `${path}=${JSON.stringify(value)}`
    );
  }
  for (const junk of [null, 5, "x", [], undefined]) {
    assert.throws(() => validateEntry(junk), { code: "ENTRY_INVALID" });
  }
});

test("an npm package and version must be an npm name and version", () => {
  const npm = variants["tizenbrew-service"];
  for (const [field, value] of [
    ["package", "a/b/../../evil"],
    ["package", "@scope/../evil"],
    ["package", "Demo"],
    ["package", "demo?x=1"],
    ["version", "1.0.0/../../evil"],
    ["version", "../1.0.0"],
    ["version", "1.0.0#x"]
  ]) {
    const copy = clone(npm);
    copy.source[field] = value;
    assert.throws(
      () => validateEntry(copy),
      (error) => error.code === "ENTRY_INVALID" && error.message.startsWith("source." + field),
      `${field}=${value}`
    );
  }
  assert.equal(validateEntry(variants["tizenbrew-mods"]).source.package, "@example/demo");
});

test("a source tag must be a tag name git cannot read as an option", () => {
  for (const tag of ["--upload-pack=touch x", "-v1", "v1 x", "v1;x"]) {
    assert.throws(() => validateEntry({ ...base, source: { ...base.source, tag } }), {
      message: /^source\.tag:/
    });
  }
  for (const tag of ["v1.2.3", "2.0.0+build.1", "release/1.0", "2026-12-01-0438"]) {
    assert.equal(validateEntry({ ...base, source: { ...base.source, tag } }).source.tag, tag);
  }
});

test("an auto-merged version reaches the early group at 24 hours and everyone at 72", () => {
  const auto = { ...base, rollout: { approvedBy: "auto", mergedAt: "2026-12-01T00:00:00Z" } };
  const at = (hours) => new Date(Date.parse(auto.rollout.mergedAt) + hours * 3600000);
  assert.equal(isRolledOut(auto, at(23), true), false);
  assert.equal(isRolledOut(auto, at(24), true), true);
  assert.equal(isRolledOut(auto, at(71), false), false);
  assert.equal(isRolledOut(auto, at(72), false), true);
  assert.equal(isRolledOut(auto, at(24), false), false);
});

test("a human-approved version is offered at once, never before its merge", () => {
  const merged = Date.parse(base.rollout.mergedAt);
  assert.equal(isRolledOut(base, new Date(merged), false), true);
  assert.equal(isRolledOut(base, new Date(merged - 1000), true), false);
});

test("background lists only the start features the store can keep, each once", () => {
  assert.equal("background" in validateEntry(base), false);
  const all = ["app-control", "preview", "prelaunch", "service-start"];
  assert.deepEqual(validateEntry({ ...base, background: all }).background, all);
  assert.throws(() => validateEntry({ ...base, background: ["on-boot"] }), /background\[0\]/);
  assert.throws(() => validateEntry({ ...base, background: ["preview", "preview"] }), /background/);
  assert.throws(() => validateEntry({ ...base, background: "preview" }), /background/);
});

test("effects list only the effects the store can tell, each once", () => {
  assert.equal("effects" in validateEntry(base), false);
  const all = ["listens", "home-network", "comes-forward", "service"];
  assert.deepEqual(validateEntry({ ...base, effects: all }).effects, all);
  assert.throws(() => validateEntry({ ...base, effects: ["reboots"] }), /effects\[0\]/);
  assert.throws(() => validateEntry({ ...base, effects: ["listens", "listens"] }), /effects/);
});

test("siteHosts belong to site modifications only", () => {
  const mods = { ...base, kind: "tizenbrew-mods", siteHosts: ["googlevideo.com"] };
  assert.deepEqual(validateEntry(mods).siteHosts, ["googlevideo.com"]);
  assert.equal(validateEntry({ ...base, kind: "tizenbrew-mods" }).siteHosts, undefined);
  assert.throws(() => validateEntry({ ...base, siteHosts: ["a.test"] }), /siteHosts/);
  assert.throws(() => validateEntry({ ...mods, siteHosts: "a.test" }), /siteHosts/);
});

test("a build recipe is optional, digest-pinned and stays inside the build folder", () => {
  const build = {
    image: "docker.io/library/node:22@sha256:" + "b".repeat(64),
    steps: ["npm ci", "npm run build"],
    output: "dist/app.tgz"
  };
  assert.equal(validateEntry(base).build, undefined);
  assert.deepEqual(validateEntry({ ...base, build }).build, build);
  const bad = [
    ["build", "x"],
    ["build.image", { ...build, image: "node:22" }],
    ["build.image", { ...build, image: "node@sha256:abc" }],
    ["build.steps", { ...build, steps: [] }],
    ["build.steps", { ...build, steps: "npm ci" }],
    ["build.output", { ...build, output: "../x" }],
    ["build.output", { ...build, output: "/etc/passwd" }],
    ["build.output", { ...build, output: "a/../../x" }]
  ];
  for (const [field, value] of bad) {
    assert.throws(
      () => validateEntry({ ...base, build: value }),
      (error) => {
        assert.equal(error.code, "ENTRY_INVALID");
        assert.match(error.message, new RegExp(field.replace(".", "\\.")));
        return true;
      }
    );
  }
});

test("a revoked version is recognised, others are not", () => {
  const entry = { ...base, revoked: { versions: ["1.0.0", "1.0.1"], reason: "bad" } };
  assert.equal(isRevoked(entry, "1.0.1"), true);
  assert.equal(isRevoked(entry, "1.0.2"), false);
  assert.equal(isRevoked(base, "1.0.0"), false);
});

test("revocations.json is read and its versions count as revoked for the entry it names", () => {
  const list = readRevocations(
    Buffer.from(
      JSON.stringify({ revoked: [{ id: "demo-app", versions: ["2.0.0"], reason: "stole data" }] })
    )
  );
  assert.equal(isRevoked(base, "2.0.0", list), true);
  assert.equal(isRevoked(base, "2.0.1", list), false);
  assert.equal(isRevoked({ ...base, id: "other-app" }, "2.0.0", list), false);
  assert.equal(isRevoked(base, "2.0.0"), false);
  assert.equal(readRevocations(Buffer.from('{"revoked":[]}')).revoked.length, 0);
  for (const junk of [
    "",
    "[]",
    "{}",
    '{"revoked":{}}',
    '{"revoked":[{"id":"x"}]}',
    '{"revoked":[{"id":"x","versions":"1","reason":"r"}]}'
  ]) {
    assert.throws(
      () => readRevocations(Buffer.from(junk)),
      (error) => /REVOCATIONS_INVALID|ENTRY_INVALID/.test(error.code),
      junk
    );
  }
});

test("a revocation covers a version whether or not it is written with a leading v", () => {
  const entry = base;
  const list = { revoked: [{ id: entry.id, versions: ["1.2.0"], reason: "withdrawn" }] };
  assert.equal(isRevoked(entry, "v1.2.0", list), true);
  assert.equal(isRevoked(entry, "1.2.0", list), true);
  assert.equal(isRevoked(entry, "v1.2.1", list), false);
  const tagged = { revoked: [{ id: entry.id, versions: ["v2.0.0"], reason: "withdrawn" }] };
  assert.equal(isRevoked(entry, "2.0.0", tagged), true);
  const own = { ...entry, revoked: { versions: ["v3.0.0"], reason: "pulled" } };
  assert.equal(isRevoked(own, "3.0.0"), true);
});

test("the facts that describe an app to people are read and checked", () => {
  const described = {
    ...base,
    icon: { url: "https://example.invalid/icon.png", sha256: "c".repeat(64), size: 4096 },
    screenshots: [
      { url: "https://example.invalid/1.jpg", sha256: "d".repeat(64), size: 90000 },
      { url: "https://example.invalid/2.jpg", sha256: "e".repeat(64), size: 9, by: "tizenshelf" }
    ],
    description: "A longer text.\n\nIn two paragraphs.",
    localized: { it: { summary: "Mostra una voce." }, "pt-BR": { description: "Texto." } },
    license: "GPL-3.0-only OR MIT",
    links: { homepage: "https://example.invalid/", source: "https://example.invalid/src" },
    observedHosts: ["api.example.invalid", "localhost"]
  };
  const read = validateEntry(described);
  for (const field of Object.keys(described)) assert.deepEqual(read[field], described[field]);
  assert.equal(validateEntry(base).icon, undefined);
  const wrong = [
    ["icon", { ...described.icon, url: "http://example.invalid/icon.png" }, /^icon\.url:/],
    ["icon", { ...described.icon, size: 256 * 1024 + 1 }, /^icon\.size:/],
    ["icon", { ...described.icon, sha256: "x" }, /^icon\.sha256:/],
    ["screenshots", described.screenshots[0], /^screenshots: must be a list/],
    ["screenshots", Array(9).fill(described.screenshots[0]), /^screenshots:/],
    ["screenshots", [{ ...described.screenshots[0], size: 2e6 }], /^screenshots\[0\]\.size:/],
    ["screenshots", [{ ...described.screenshots[0], by: "someone" }], /^screenshots\[0\]\.by:/],
    ["description", "x".repeat(4001), /^description:/],
    ["localized", { "not a tag": { summary: "x" } }, /^localized\.not a tag:/],
    ["localized", { it: { summary: "" } }, /^localized\.it\.summary:/],
    ["license", "GPL 3 <script>", /^license:/],
    ["links", { homepage: "javascript:alert(1)" }, /^links\.homepage:/],
    ["observedHosts", ["https://x.example"], /^observedHosts\[0\]:/]
  ];
  for (const [field, value, message] of wrong) {
    assert.throws(() => validateEntry({ ...base, [field]: value }), { message }, field);
  }
});

test("a staged version is a whole entry of the same id; the tv takes it once it has reached it", () => {
  const merged = "2026-12-01T00:00:00Z";
  const next = {
    ...base,
    source: { ...base.source, tag: "v2.0.0" },
    rollout: { approvedBy: "auto", mergedAt: merged }
  };
  const entry = validateEntry({ ...base, staged: next });
  assert.equal(entry.staged.source.tag, "v2.0.0");
  assert.throws(
    () => validateEntry({ ...base, staged: { ...next, id: "other-app" } }),
    /staged.id/
  );
  assert.throws(
    () => validateEntry({ ...base, staged: { ...next, staged: next } }),
    /staged.staged/
  );
  assert.throws(() => validateEntry({ ...base, staged: { ...next, name: 5 } }), /name/);
  const at = (hours) => new Date(Date.parse(merged) + hours * 3600 * 1000);
  const tag = (e) => e.source.tag;
  assert.equal(tag(currentVersion(entry, at(23), true)), "v1.0.0");
  assert.equal(currentVersion(entry, at(23), true).staged, undefined);
  assert.equal(tag(currentVersion(entry, at(24), true)), "v2.0.0");
  assert.equal(tag(currentVersion(entry, at(71), false)), "v1.0.0");
  assert.equal(tag(currentVersion(entry, at(72), false)), "v2.0.0");
  // a staged version revoked since stays out: the listed one is offered
  const revoked = (e, version) => version === "v2.0.0";
  assert.equal(tag(currentVersion(entry, at(72), false, revoked)), "v1.0.0");
  assert.equal(tag(currentVersion(validateEntry(base), at(72), false)), "v1.0.0");
});

test("an entry's installed part leaves out how it is shown and the catalog's bookkeeping", () => {
  const shown = {
    ...base,
    description: "Words.",
    screenshots: [],
    rollout: base.rollout,
    revoked: { versions: [], reason: "" },
    staged: base
  };
  const part = installedPart(shown);
  for (const key of [
    "name",
    "summary",
    "category",
    "description",
    "screenshots",
    "rollout",
    "revoked",
    "staged"
  ])
    assert.equal(key in part, false, key);
  for (const key of ["id", "source", "artifact", "privileges", "hosts", "badge", "author"])
    assert.ok(key in part, key);
});

test("the facts a store page shows are read and checked", () => {
  const art = { url: "https://example.invalid/hero.jpg", sha256: "e".repeat(64), size: 300000 };
  const page = {
    ...base,
    author: { ...base.author, url: "https://example.invalid/me" },
    links: { support: "https://example.invalid/help", privacy: "https://example.invalid/p" },
    art: { hero: art, card: { ...art, size: 90000 } },
    tags: ["iptv", "live-tv"],
    released: "2026-12-04",
    listed: "2026-11-20",
    changes: "Fixes the guide on 2019 TVs.",
    requires: ["own-server", "account"],
    languages: ["en", "pt-BR"]
  };
  const read = validateEntry(page);
  for (const field of Object.keys(page)) assert.deepEqual(read[field], page[field], field);
  const wrong = [
    ["art", { hero: { ...art, size: 400 * 1024 + 1 } }, /^art\.hero\.size:/],
    ["art", { card: { ...art, url: "http://x.invalid/c.jpg" } }, /^art\.card\.url:/],
    ["tags", ["IPTV"], /^tags\[0\]:/],
    ["tags", ["two words"], /^tags\[0\]:/],
    ["tags", ["a", "a"], /^tags: lists a twice/],
    ["tags", "abcdefghi".split(""), /^tags: has more than 8/],
    ["released", "4 Dec 2026", /^released:/],
    ["listed", "2026-12-04T10:00:00Z", /^listed:/],
    ["changes", "x".repeat(601), /^changes:/],
    ["requires", ["a server"], /^requires\[0\]:/],
    ["languages", ["English"], /^languages\[0\]:/],
    ["links", { privacy: "javascript:alert(1)" }, /^links\.privacy:/],
    ["author", { ...base.author, url: "ftp://x.invalid" }, /^author\.url:/]
  ];
  for (const [field, value, message] of wrong) {
    assert.throws(() => validateEntry({ ...base, [field]: value }), { message }, field);
  }
});

test("an urgent version says why in one plain line; marking it is an approval of its own", () => {
  const urgent = { version: "v1.0.0", reason: "Fixes a hole: update today." };
  assert.deepEqual(validateEntry({ ...base, urgent }).urgent, urgent);
  assert.equal(validateEntry(base).urgent, undefined);
  for (const [value, message] of [
    ["yes", /^urgent:/],
    [{ reason: "x" }, /^urgent\.version:/],
    [{ version: "v1" }, /^urgent\.reason:/],
    [{ version: "v1", reason: "x".repeat(121) }, /^urgent\.reason: is longer/],
    [{ version: "v1", reason: "two\nlines" }, /^urgent\.reason:/],
    [{ version: "v1", reason: "<b>x</b>" }, /^urgent\.reason:/]
  ])
    assert.throws(() => validateEntry({ ...base, urgent: value }), { message });
  assert.notDeepEqual(installedPart({ ...base, urgent }), installedPart(base));
});

test("a store page's new facts are presentation only", () => {
  for (const key of ["art", "tags", "released", "listed", "changes", "requires", "languages"])
    assert.ok(PRESENTATION_FIELDS.includes(key), key);
  const before = { ...base, author: { ...base.author } };
  const after = {
    ...base,
    author: { ...base.author, url: "https://example.invalid/me" },
    art: {},
    tags: ["x"],
    released: "2026-12-04",
    listed: "2026-12-04",
    changes: "x",
    requires: ["gamepad"],
    languages: ["en"]
  };
  assert.deepEqual(installedPart(after), installedPart(before));
  // whether the author confirmed the listing is still the review's
  const confirmed = { ...after, author: { ...after.author, confirmed: false } };
  assert.notDeepEqual(installedPart(confirmed), installedPart(before));
  assert.equal(base.author.url, undefined);
});

test("versions read the same everywhere", () => {
  assert.equal(versionLabel("v1.0.1"), "1.0.1");
  assert.equal(versionLabel("1.5.5"), "1.5.5");
  assert.equal(versionLabel("2026-12-04-1941"), "Build of 4 Dec 2026");
  assert.equal(versionLabel("2026-13-04"), "2026-13-04");
  assert.equal(versionLabel("vnext"), "vnext");
  // each surface words the parts in its own language
  assert.deepEqual(versionParts("2026-12-04-1941"), { kind: "build", date: "2026-12-04" });
  assert.deepEqual(versionParts("v1.0.1"), { kind: "version", value: "1.0.1" });
});

test("a minimum Tizen version reads as a TV model year", () => {
  assert.equal(tvYear("5.5"), 2020);
  assert.equal(tvYear("3.0"), 2017);
  assert.equal(tvYear("2.3"), 2017);
  assert.equal(tvYear("6.1"), 2022);
  assert.equal(tvYear("9.0"), 2025);
  assert.equal(tvYear("10.0"), null);
});

test("an app whose files are all for older TVs names the last model year too", () => {
  const years = (minTizen, maxTizen, files) => tvYears({ minTizen, maxTizen, files });
  assert.deepEqual(years("4.0"), { from: 2018, to: null });
  assert.deepEqual(years("4.0", "5.5"), { from: 2018, to: 2020 });
  assert.deepEqual(years("5.5", "5.5"), { from: 2020, to: 2020 });
  // (the TVs of Tizen 6.0 are the last ones below 6.4)
  assert.deepEqual(years("6.0", "6.4"), { from: 2021, to: 2021 });
  assert.deepEqual(years("4.0", "10.0"), { from: 2018, to: null });
  assert.equal(years("10.0", "10.0"), null);
  // the whole app, on the website
  const newer = (maxTizen) => [{ minTizen: "6.0", maxTizen }];
  assert.deepEqual(years("4.0", "5.5", newer()), { from: 2018, to: null });
  assert.deepEqual(years("4.0", "5.5", newer("8.0")), { from: 2018, to: 2024 });
});

test("the public-level privileges beyond the first list pass", () => {
  const privileges = [
    "http://tizen.org/privilege/internet",
    "http://tizen.org/privilege/bluetooth",
    "http://tizen.org/privilege/volume.set",
    "http://tizen.org/privilege/websetting",
    "http://tizen.org/privilege/mediacapture",
    "http://tizen.org/privilege/recorder"
  ];
  assert.deepEqual(validateEntry({ ...base, privileges }).privileges, privileges);
});

const native = {
  ...base,
  kind: "tpk",
  package: "org.example.quiz",
  minTizen: "4.0",
  source: { ...base.source, asset: "quiz.tpk" },
  privileges: [
    ...base.privileges,
    "http://tizen.org/privilege/appmanager.launch",
    "http://tizen.org/privilege/systeminfo"
  ],
  hosts: ["*"],
  effects: ["machine-code"]
};

test("a native app names its own package, and only such an app does", () => {
  assert.equal(validateEntry(native).package, "org.example.quiz");
  for (const [entry, field] of [
    [{ ...native, package: undefined }, /^package/],
    [{ ...native, package: "org.example-" }, /^package/],
    [{ ...base, package: "org.example.quiz" }, /^package/],
    [{ ...base, effects: ["machine-code"] }, /^effects/],
    [{ ...base, privileges: native.privileges }, /^privileges/],
    // (the TVs of 2017 take no .tpk)
    [{ ...native, minTizen: "3.0" }, /^minTizen/],
    [{ ...native, debugStart: true }, /^debugStart/],
    [{ ...native, background: ["service-start"] }, /^background/],
    [{ ...native, source: variants["tizenbrew-app"].source }, /^source\.type/],
    [{ ...native, staged: { ...native, package: "org.example.b" } }, /^staged\.package/]
  ]) {
    assert.throws(() => validateEntry(entry), { code: "ENTRY_INVALID", message: field });
  }
});

test("the entry of a native app does not promise a list of hosts that no TV holds it to", () => {
  assert.throws(() => validateEntry({ ...native, hosts: ["example.invalid"] }), /^Error: hosts/);
  const offline = { ...native, privileges: [] };
  assert.throws(() => validateEntry(offline), /^Error: hosts/);
  validateEntry({ ...offline, hosts: [] });
});

const file = (minTizen, extra = {}) => ({
  asset: "quiz-" + minTizen + ".tpk",
  artifact: { url: "https://example.invalid/" + minTizen, sha256: "b".repeat(64), size: 9 },
  minTizen,
  privileges: [],
  ...extra
});
const many = {
  ...native,
  minTizen: "6.0",
  maxTizen: "6.5",
  files: [file("10.0"), file("8.0", { maxTizen: "9.0", effects: ["machine-code"] })]
};

test("a TV gets the file for its Tizen version, with what that file asks for", () => {
  const entry = validateEntry(many);
  const assetFor = (tizen) => forTv(entry, tizen).source.asset;
  for (const [tizen, asset] of [
    ["6.0", "quiz.tpk"],
    ["6.5", "quiz.tpk"],
    ["8.0", "quiz-8.0.tpk"],
    ["9.0", "quiz-8.0.tpk"],
    ["10.0", "quiz-10.0.tpk"],
    ["11.0", "quiz-10.0.tpk"],
    [null, "quiz.tpk"]
  ]) {
    assert.equal(assetFor(tizen), asset, String(tizen));
  }
  const newest = forTv(entry, "10.0");
  assert.equal(newest.artifact.url, "https://example.invalid/10.0");
  assert.deepEqual([newest.privileges, newest.hosts], [[], []]);
  assert.deepEqual(
    [newest.minTizen, newest.maxTizen, newest.effects],
    ["10.0", undefined, undefined]
  );
  assert.equal(newest.files, undefined);
  assert.equal(newest.package, entry.package);
  assert.equal(tvRefusal(newest, "10.0"), null);
});

test("a TV without a file is told the Tizen it needs, or that there is none for it", () => {
  const entry = validateEntry(many);
  assert.deepEqual(tvRefusal(entry, "5.5"), { tizen: "6.0" });
  assert.deepEqual(tvRefusal(entry, "7.0"), { tizen: "8.0" });
  assert.equal(tvRefusal(entry, "9.0"), null);
  assert.deepEqual(tvRefusal(validateEntry({ ...native, maxTizen: "8.0" }), "9.0"), {
    tizen: null
  });
});

test("files for the same TV, too many of them or outside a native app are refused", () => {
  for (const [entry, message] of [
    [{ ...many, files: [file("6.5")] }, /two files for Tizen 6\.5/],
    [{ ...many, files: [file("8.0"), file("9.0")] }, /two files for Tizen 9\.0/],
    [{ ...many, maxTizen: undefined }, /two files/],
    [{ ...many, files: [file("4.0", { maxTizen: "5.5" })] }, /older TVs than the entry's own/],
    [{ ...many, maxTizen: "5.5" }, /^maxTizen/],
    [{ ...many, maxTizen: "ten" }, /^maxTizen/],
    [{ ...many, files: [file("8.0", { maxTizen: "7.0" })] }, /^maxTizen/],
    [{ ...many, files: [] }, /^files/],
    [{ ...many, files: Array.from({ length: 9 }, (_, n) => file(n + 10 + ".0")) }, /^files/],
    [{ ...many, files: [file("8.0", { asset: undefined })] }, /^files\[0\]\.asset/],
    [{ ...many, files: [file("8.0", { artifact: { url: "http://x" } })] }, /^files\[0\]\.artifact/],
    [
      { ...many, files: [file("8.0", { privileges: ["http://tizen.org/privilege/reboot"] })] },
      /^privileges/
    ],
    [{ ...many, files: [file("8.0", { effects: ["other"] })] }, /^files\[0\]\.effects/],
    [{ ...base, files: many.files }, /^files/],
    [{ ...base, maxTizen: "9.0" }, /^maxTizen/]
  ]) {
    assert.throws(() => validateEntry(entry), { code: "ENTRY_INVALID", message });
  }
});
