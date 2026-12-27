import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { entry, tempDir, writeEntries } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const { bumpEntry, liveResolver, plainChanges } = require("../dist/index.js");
const { main } = require("../dist/cli.js");
const core = require("@tizenshelf/core");

const sha = (data) => createHash("sha256").update(data).digest("hex");
const NEW_FILE = Buffer.from("the new release file");

const current = core.validateEntry(entry("demo-app"));
const next = {
  source: { ...current.source, tag: "v1.1.0", asset: "demo-app-1.1.0.wgt" },
  artifactUrl: "https://example.invalid/v1.1.0/demo-app-1.1.0.wgt"
};
const resolverFor = (latest) => ({ resolve: async () => ({}), latest: async () => latest });
const download = async () => NEW_FILE;

test("the bot writes the entry for the newest version, measuring size and hash on the download", async () => {
  const bumped = await bumpEntry(
    current,
    resolverFor({ ...next, sha256: sha(NEW_FILE) }),
    download
  );
  assert.equal(bumped.source.tag, "v1.1.0");
  assert.equal(bumped.source.asset, "demo-app-1.1.0.wgt");
  assert.deepEqual(bumped.artifact, {
    url: next.artifactUrl,
    sha256: sha(NEW_FILE),
    size: NEW_FILE.length
  });
  // Nothing but the pins moved.
  assert.deepEqual(
    { ...bumped, source: null, artifact: null },
    { ...current, source: null, artifact: null }
  );
});

test("the new release's day and notes replace the old ones", async () => {
  const old = {
    ...current,
    released: "2026-01-01",
    changes: "Old notes.",
    urgent: { version: "v1.0.0", reason: "Fixes a hole." }
  };
  const notes = "## What's new\r\n\n* **Faster** start ([#12](https://x.invalid/12))\n<!-- x -->";
  const bumped = await bumpEntry(
    old,
    resolverFor({ ...next, released: "2026-12-04", notes }),
    download
  );
  assert.equal(bumped.released, "2026-12-04");
  assert.equal(bumped.changes, "What's new\n\n- Faster start (#12)");
  const bare = await bumpEntry(old, resolverFor({ ...next, notes: " " }), download);
  assert.equal("released" in bare || "changes" in bare || "urgent" in bare, false);
  const long = plainChanges("word ".repeat(200));
  assert.ok(long.length <= 600 && long.endsWith("word…"), long);
});

test("a version on revocations.json is never proposed, by the entry's id and tag", async () => {
  const list = core.readRevocations(
    Buffer.from(
      JSON.stringify({ revoked: [{ id: "demo-app", versions: ["v1.1.0"], reason: "bad" }] })
    )
  );
  const resolver = resolverFor({ ...next, sha256: sha(NEW_FILE) });
  assert.equal(await bumpEntry(current, resolver, download, list), null);
  const other = core.readRevocations(
    Buffer.from(
      JSON.stringify({ revoked: [{ id: "other-app", versions: ["v1.1.0"], reason: "bad" }] })
    )
  );
  assert.equal((await bumpEntry(current, resolver, download, other)).source.tag, "v1.1.0");
});

test("a release older than the listed one is refused and named", async () => {
  const listed = { ...current, released: "2026-11-20" };
  const bump = (released) => bumpEntry(listed, resolverFor({ ...next, released }), download);
  await assert.rejects(bump("2026-11-19"), /demo-app: .* is older than the listed/);
  assert.equal((await bump("2026-11-20")).released, "2026-11-20");
});

test("an entry that is already on the newest version is left alone", async () => {
  assert.equal(
    await bumpEntry(
      current,
      resolverFor({ source: current.source, artifactUrl: current.artifact.url }),
      download
    ),
    null
  );
});

test("a download that does not match the digest or integrity upstream lists is refused", async () => {
  await assert.rejects(
    bumpEntry(current, resolverFor({ ...next, sha256: "0".repeat(64) }), download),
    /does not match the digest/
  );
  const npm = core.validateEntry({
    ...entry("demo-mod"),
    kind: "tizenbrew-mods",
    source: { type: "npm", package: "demo", version: "1.0.0", maintainers: ["a"] }
  });
  const latest = {
    source: { ...npm.source, version: "1.0.1" },
    artifactUrl: "https://registry.npmjs.org/demo/-/demo-1.0.1.tgz",
    integrity: "sha512-" + createHash("sha512").update(NEW_FILE).digest("base64")
  };
  assert.equal((await bumpEntry(npm, resolverFor(latest), download)).source.version, "1.0.1");
  await assert.rejects(
    bumpEntry(npm, resolverFor({ ...latest, integrity: "sha512-AAAA" }), download),
    /integrity/
  );
});

test("the live resolver finds the newest npm version, release file and tag", async () => {
  const get = async (url) => {
    if (url === "https://registry.npmjs.org/@scope%2fdemo/latest") {
      return {
        version: "2.0.0",
        dist: {
          tarball: "https://registry.npmjs.org/@scope/demo/-/demo-2.0.0.tgz",
          integrity: "sha512-x"
        },
        maintainers: [{ name: "a" }]
      };
    }
    if (url === "https://api.github.com/repos/example/demo-app") return { owner: { id: 1234 } };
    if (url === "https://api.github.com/repos/example/demo-app/releases/latest") {
      return {
        tag_name: "v1.1.0",
        assets: [
          { name: "notes.txt", browser_download_url: "https://x.invalid/notes" },
          {
            name: "demo-app.wgt",
            browser_download_url: "https://x.invalid/demo-app.wgt",
            digest: `sha256:${"c".repeat(64)}`
          }
        ]
      };
    }
    if (url === "https://api.github.com/repos/example/tag-app") return { owner: { id: 7 } };
    if (url === "https://api.github.com/repos/example/tag-app/tags?per_page=1")
      return [{ name: "v9", commit: { sha: "d".repeat(40) } }];
    throw new Error("unexpected " + url);
  };
  const resolver = liveResolver({ get });
  const npm = await resolver.latest({
    ...current,
    source: { type: "npm", package: "@scope/demo", version: "1.0.0", maintainers: ["a"] }
  });
  assert.deepEqual(npm.source, {
    type: "npm",
    package: "@scope/demo",
    version: "2.0.0",
    maintainers: ["a"]
  });
  assert.equal(npm.integrity, "sha512-x");
  const release = await resolver.latest(current);
  assert.deepEqual(
    [release.source.tag, release.source.asset, release.sha256],
    ["v1.1.0", "demo-app.wgt", "c".repeat(64)]
  );
  const tag = await resolver.latest({
    ...current,
    source: {
      type: "github-tag",
      repo: "example/tag-app",
      ownerId: 7,
      tag: "v8",
      commit: "e".repeat(40)
    }
  });
  assert.deepEqual(tag.source, {
    type: "github-tag",
    repo: "example/tag-app",
    ownerId: 7,
    tag: "v9",
    commit: "d".repeat(40)
  });
  assert.equal(tag.artifactUrl, "https://github.com/example/tag-app/archive/refs/tags/v9.tar.gz");
  const none = {
    get: async (url) =>
      url.endsWith("/releases/latest") ? { tag_name: "v2", assets: [] } : { owner: { id: 1234 } }
  };
  await assert.rejects(liveResolver(none).latest(current), /no file like/);
});

test("the bump command rewrites the entries that moved and reports each", async () => {
  const dir = writeEntries(path.join(tempDir(), "apps"), ["alpha-app", "beta-app"]);
  writeFileSync(path.join(dir, "readme.txt"), "ignored");
  const lines = [];
  const errors = [];
  const original = console.error;
  console.error = (line) => errors.push(line);
  try {
    const resolver = {
      resolve: async () => ({}),
      latest: async (item) =>
        item.id === "alpha-app"
          ? { ...next, source: { ...item.source, tag: "v1.1.0" } }
          : Promise.reject(new Error("GitHub said no"))
    };
    const code = await main(["bump", "--entries", dir], (line) => lines.push(line), {
      resolver,
      download,
      roster: {
        get: async () => ({}),
        unpack: async () => new Map([["package.json", Buffer.from('{"packageType":"service"}')]])
      }
    });
    assert.equal(code, 1);
  } finally {
    console.error = original;
  }
  assert.deepEqual(lines, ["bumped alpha-app v1.0.0 v1.1.0"]);
  assert.match(errors[0], /beta-app\.json: GitHub said no/);
  const alpha = JSON.parse(readFileSync(path.join(dir, "alpha-app.json"), "utf8"));
  assert.equal(alpha.source.tag, "v1.1.0");
  // The new version's entry says what its own package does.
  assert.deepEqual(alpha.effects, ["service"]);
  assert.equal(
    JSON.parse(readFileSync(path.join(dir, "beta-app.json"), "utf8")).source.tag,
    "v1.0.0"
  );
  assert.equal(await main(["bump"], () => undefined), 1);
});

test("a widget's bump lists the privileges its own config.xml asks for", async () => {
  const config =
    '<widget xmlns:tizen="http://tizen.org/ns/widgets">' +
    '<tizen:privilege name="http://tizen.org/privilege/internet"/>' +
    '<tizen:privilege name="http://tizen.org/privilege/filesystem.read"/></widget>';
  const bumped = await bumpEntry(
    { ...current, privileges: ["http://tizen.org/privilege/tv.inputdevice"] },
    resolverFor(next),
    download,
    undefined,
    { get: async () => ({}), unpack: async () => new Map([["config.xml", Buffer.from(config)]]) }
  );
  assert.deepEqual(bumped.privileges, [
    "http://tizen.org/privilege/filesystem.read",
    "http://tizen.org/privilege/internet"
  ]);
});

test("only the store's bump may ask for the TV's certificate check, and does not list it", async () => {
  const bump = (id, ...names) => {
    const asked = names.map(
      (name) => `<tizen:privilege name="http://tizen.org/privilege/${name}"/>`
    );
    const config = `<widget xmlns:tizen="http://tizen.org/ns/widgets">${asked.join("")}</widget>`;
    return bumpEntry({ ...current, id }, resolverFor(next), download, undefined, {
      get: async () => ({}),
      unpack: async () => new Map([["config.xml", Buffer.from(config)]])
    });
  };
  const store = await bump("tizenshelf", "internet", "appmanager.certificate");
  assert.deepEqual(store.privileges, ["http://tizen.org/privilege/internet"]);
  const refused = /is not a public-level privilege/;
  await assert.rejects(bump("demo-app", "internet", "appmanager.certificate"), refused);
  await assert.rejects(bump("tizenshelf", "internet", "appmanager.kill"), refused);
});

test("release notes keep no markup, whatever the project wrote", () => {
  const notes = "a <!-- x --> b <scr<script>ipt>alert(1)</script> c <!-- open";
  assert.equal(plainChanges(notes), "a  b alert(1) c");
  assert.ok(!/[<>]/.test(plainChanges("<".repeat(5000) + "!--".repeat(5000) + ">ok")));
});

test("the changes of notes with a Highlights section are its list", () => {
  // The store's v0.9.0 notes: a download table, the highlights, then the full log.
  const notes = readFileSync(
    path.join(import.meta.dirname, "fixtures", "store-v0.9.0", "notes.md"),
    "utf8"
  );
  const changes = plainChanges(notes);
  assert.ok(changes.startsWith("- The Install button shows how much of the download is done."));
  assert.ok(!/Download|System|SHA256SUMS/.test(changes), changes);
});
