import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createRequire } from "node:module";
import { moduleDir, run, tarball } from "./helpers.mjs";

const { zip } = createRequire(import.meta.url)("@tizenshelf/core");

const CATALOG = "tizenshelf/tizenshelf-catalog";

function setup({ existing, open, listedAs } = {}) {
  const bytes = readFileSync(tarball(moduleDir({ "app.js": "console.log(1)" })));
  const source = { type: "npm", package: "demo-app", version: "1.0.0", maintainers: ["dev"] };
  const resolver = {
    latest: async () => ({
      source,
      artifactUrl: "https://registry.invalid/demo-app.tgz",
      integrity: "sha512-" + createHash("sha512").update(bytes).digest("base64")
    }),
    resolve: async () => ({
      tarballUrl: "https://registry.invalid/demo-app.tgz",
      integrity: "sha512-" + createHash("sha512").update(bytes).digest("base64"),
      maintainers: ["dev"]
    })
  };
  const calls = [];
  let forkPolls = 0;
  const github = async (method, path, body) => {
    calls.push({ method, path, body });
    const reply = (status, data) => ({ status, body: data });
    if (path === `/repos/${CATALOG}`) return reply(200, { default_branch: "main" });
    if (listedAs) {
      const at = `/repos/${CATALOG}/contents/apps`;
      if (path === `${at}?ref=main`) return reply(200, [{ name: `${listedAs.id}.json` }]);
      if (path === `${at}/${listedAs.id}.json?ref=main`)
        return reply(200, {
          sha: "blob1",
          content: Buffer.from(JSON.stringify(listedAs)).toString("base64")
        });
    }
    if (path.startsWith(`/repos/${CATALOG}/contents/`)) {
      return existing
        ? reply(200, {
            sha: "blob1",
            content: Buffer.from(JSON.stringify(existing)).toString("base64")
          })
        : reply(404, { message: "Not Found" });
    }
    if (path === `/repos/${CATALOG}/forks`) return reply(202, { full_name: "dev/fork" });
    if (path === "/repos/dev/fork") return reply((forkPolls += 1) < 2 ? 404 : 200, {});
    if (path === `/repos/${CATALOG}/git/ref/heads/main`)
      return reply(200, { object: { sha: "tip1" } });
    if (path === "/repos/dev/fork/git/refs") return reply(201, {});
    if (path.startsWith(`/repos/${CATALOG}/pulls?`)) return reply(200, open ? [open] : []);
    if (path.startsWith("/repos/dev/fork/contents/") && method === "GET")
      return open ? reply(200, { sha: "branch-blob" }) : reply(404, { message: "Not Found" });
    if (method === "PUT") return reply(201, {});
    if (method === "PATCH" && path === `/repos/${CATALOG}/pulls/7`) return reply(200, open);
    if (path === `/repos/${CATALOG}/pulls`)
      return reply(201, { html_url: "https://github.invalid/pull/7" });
    return reply(500, { message: "unexpected " + method + " " + path });
  };
  return {
    deps: { resolver, github, fetchBytes: async () => bytes, sleep: async () => {} },
    calls
  };
}

test("an update of the same app keeps its source check and passes the file's blob sha", async () => {
  const same = {
    id: "demo-app",
    name: "Demo",
    summary: "Demo",
    category: "tools",
    kind: "tizenbrew-app",
    source: { type: "npm", package: "demo-app", version: "0.9.0", maintainers: ["dev"] },
    artifact: { url: "https://registry.invalid/o.tgz", sha256: "a".repeat(64), size: 1 },
    author: { name: "dev", confirmed: true },
    badge: "reviewed",
    privileges: [],
    hosts: [],
    minTizen: "3.0",
    debugStart: false,
    rollout: { approvedBy: "human", mergedAt: "2026-12-01T00:00:00Z" }
  };
  const { deps, calls } = setup({ existing: same });
  const { code } = await run(["submit", "npm/demo-app"], deps);
  assert.equal(code, 0);
  const put = calls.find((c) => c.method === "PUT");
  assert.equal(put.body.sha, "blob1");
  assert.equal(put.body.branch, "tizenshelf/update-demo-app");
});

test("an update keeps every curated field and changes only the version", async () => {
  const curated = {
    id: "demo-app",
    name: "Demo Player",
    summary: "Plays demos",
    category: "video",
    kind: "tizenbrew-mods",
    source: { type: "npm", package: "demo-app", version: "0.9.0", maintainers: ["dev"] },
    artifact: { url: "https://registry.invalid/o.tgz", sha256: "a".repeat(64), size: 1 },
    author: { name: "Demo Team", github: "demo", confirmed: true, url: "https://demo.invalid" },
    badge: "reviewed",
    privileges: [],
    hosts: ["api.demo.invalid"],
    siteHosts: ["www.demo.invalid"],
    minTizen: "5.5",
    debugStart: true,
    rollout: { approvedBy: "human", mergedAt: "2026-12-01T00:00:00Z" },
    icon: { url: "https://demo.invalid/icon.png", sha256: "b".repeat(64), size: 10 },
    description: "A longer text.",
    license: "MIT",
    links: { homepage: "https://demo.invalid" },
    tags: ["demo"],
    listed: "2026-01-02",
    released: "2026-11-01",
    changes: "Old notes.",
    urgent: { version: "0.9.0", reason: "Old fix" },
    requires: ["account"],
    languages: ["en"]
  };
  const { deps, calls } = setup({ existing: curated });
  const { code } = await run(["submit", "npm/demo-app"], deps);
  assert.equal(code, 0);
  const put = calls.find((c) => c.method === "PUT");
  const entry = JSON.parse(Buffer.from(put.body.content, "base64").toString("utf8"));
  const kept = { ...curated };
  // What describes the old version goes; the rest stays as the catalog has it.
  delete kept.released;
  delete kept.changes;
  delete kept.urgent;
  assert.deepEqual(
    { ...entry, source: undefined, artifact: undefined },
    { ...kept, source: undefined, artifact: undefined }
  );
  assert.equal(entry.source.version, "1.0.0");
  assert.equal(entry.artifact.url, "https://registry.invalid/demo-app.tgz");
  assert.equal(put.body.branch, "tizenshelf/update-demo-app");

  const listed = { ...curated, source: { ...curated.source, version: "1.0.0" } };
  const again = await run(["submit", "npm/demo-app"], setup({ existing: listed }).deps);
  assert.match(again.errors, /already lists version 1\.0\.0/);
});

const writes = (calls) => calls.filter((c) => c.method !== "GET");

test("forks, branches, commits the entry and opens a pull request with the report", async () => {
  const { deps, calls } = setup();
  const { code, text } = await run(["submit", "npm/demo-app"], deps);
  assert.equal(code, 0);
  assert.match(text, /^https:\/\/github\.invalid\/pull\/7\nNext: /);
  const put = calls.find((c) => c.method === "PUT");
  assert.equal(put.path, "/repos/dev/fork/contents/apps/demo-app.json");
  assert.equal(put.body.branch, "tizenshelf/add-demo-app");
  const entry = JSON.parse(Buffer.from(put.body.content, "base64").toString("utf8"));
  assert.equal(entry.id, "demo-app");
  assert.equal(entry.kind, "tizenbrew-app");
  assert.equal(entry.source.version, "1.0.0");
  assert.equal(entry.badge, "community");
  assert.equal(entry.artifact.url, "https://registry.invalid/demo-app.tgz");
  const pull = calls.find((c) => c.path === `/repos/${CATALOG}/pulls`);
  assert.equal(pull.body.head, "dev:tizenshelf/add-demo-app");
  assert.equal(pull.body.base, "main");
  assert.match(pull.body.body, /^## Decision/);
  // The fork was polled until it existed.
  assert.equal(calls.filter((c) => c.path === "/repos/dev/fork").length, 2);
});

test("an id that exists under another source is refused before any fork", async () => {
  const other = {
    id: "demo-app",
    name: "Other",
    summary: "Other",
    category: "tools",
    kind: "tizenbrew-app",
    source: { type: "npm", package: "someone-elses", version: "1.0.0", maintainers: ["x"] },
    artifact: { url: "https://registry.invalid/o.tgz", sha256: "a".repeat(64), size: 1 },
    author: { name: "x", confirmed: true },
    badge: "reviewed",
    privileges: [],
    hosts: [],
    minTizen: "3.0",
    debugStart: false,
    rollout: { approvedBy: "human", mergedAt: "2026-12-01T00:00:00Z" }
  };
  const { deps, calls } = setup({ existing: other });
  const { code, errors } = await run(["submit", "npm/demo-app"], deps);
  assert.equal(code, 2);
  assert.match(errors, /already belongs to another app/);
  assert.deepEqual(writes(calls), []);
});

test("--dry-run prints the entry and the report and writes nothing", async () => {
  const { deps, calls } = setup();
  const { code, text } = await run(
    ["submit", "npm/demo-app", "--dry-run", "--id", "my-demo"],
    deps
  );
  assert.equal(code, 0);
  assert.match(text, /"id": "my-demo"/);
  assert.match(text, /## Decision/);
  assert.deepEqual(writes(calls), []);
});

test("a pinned version, a url module and a missing token are refused", async () => {
  const { deps } = setup();
  assert.match((await run(["submit", "npm/demo-app@0.9.0"], deps)).errors, /newest version/);
  assert.match((await run(["submit", "url/https://x.invalid/m"], deps)).errors, /url\/ modules/);
  const saved = { ...process.env };
  delete process.env.GITHUB_TOKEN;
  delete process.env.GH_TOKEN;
  try {
    const none = await run(["submit", "npm/demo-app"], { ...deps, github: undefined });
    assert.match(none.errors, /GITHUB_TOKEN/);
  } finally {
    Object.assign(process.env, saved);
  }
});

function png(side) {
  const data = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(data);
  data.writeUInt32BE(13, 8);
  data.write("IHDR", 12, "ascii");
  data.writeUInt32BE(side, 16);
  data.writeUInt32BE(side, 20);
  return data;
}

const entryOf = (text) => JSON.parse(text.slice(0, text.indexOf("\n}\n") + 2));

test("--description, --host and --icon fill a new entry, checked as the catalog checks them", async () => {
  const { deps } = setup();
  const icon = png(512);
  const package_ = await deps.fetchBytes();
  const asked = [];
  const fetchBytes = async (url, max) => {
    asked.push(max);
    return url.endsWith(".png") ? icon : package_;
  };
  const args = ["submit", "npm/demo-app", "--dry-run", "--description", "What it does."];
  const hosts = ["--host", "api.demo.invalid", "--host", "cdn.demo.invalid"];
  const { code, text } = await run([...args, ...hosts, "--icon", "https://demo.invalid/i.png"], {
    ...deps,
    fetchBytes
  });
  assert.equal(code, 0);
  const entry = entryOf(text);
  assert.equal(entry.description, "What it does.");
  assert.deepEqual(entry.hosts, ["api.demo.invalid", "cdn.demo.invalid"]);
  assert.deepEqual(entry.icon, {
    url: "https://demo.invalid/i.png",
    sha256: createHash("sha256").update(icon).digest("hex"),
    size: icon.length
  });
  assert.match(text, /\nNext: run it again without --dry-run/);
  assert.equal(asked.at(-1), 256 * 1024 + 1);

  const refused = async (extra, pattern, bytes = icon) => {
    const get = async (url) => (url.endsWith(".png") ? bytes : package_);
    const result = await run([...args, ...extra], { ...deps, fetchBytes: get });
    assert.equal(result.code, 2);
    assert.match(result.errors, pattern);
  };
  await refused(["--description", "x".repeat(4001)], /longer than 4000/);
  await refused(["--host", "<b>.invalid"], /is not a host name/);
  await refused(["--host", "a".repeat(250) + ".com"], /is not a host name/);
  await refused(["--icon", "http://demo.invalid/i.png"], /https address/);
  await refused(["--icon", "https://demo.invalid/" + "i".repeat(2048) + ".png"], /https address/);
  await refused(["--icon", "https://demo.invalid/i.png"], /at least 512/, png(117));
});

test("--dry-run needs no token and says what it could not check", async () => {
  const { deps } = setup();
  const saved = { ...process.env };
  const originalFetch = globalThis.fetch;
  delete process.env.GITHUB_TOKEN;
  delete process.env.GH_TOKEN;
  const seen = [];
  globalThis.fetch = async (url, init) => {
    seen.push({ url, authorization: init.headers.authorization });
    return new Response(JSON.stringify({ message: "API rate limit exceeded" }), { status: 403 });
  };
  try {
    const { code, text } = await run(["submit", "npm/demo-app", "--dry-run"], {
      ...deps,
      github: undefined
    });
    assert.equal(code, 0);
    assert.equal(entryOf(text).id, "demo-app");
    assert.match(text, /Not checked: whether the catalog lists demo-app already\. .*403/);
    assert.equal(seen[0].url, `https://api.github.com/repos/${CATALOG}`);
    assert.equal(seen[0].authorization, undefined);
  } finally {
    globalThis.fetch = originalFetch;
    Object.assign(process.env, saved);
  }
});

/** A widget released on GitHub whose config.xml says `required` when it is given. */
function widget(required) {
  const config =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<widget xmlns="http://www.w3.org/ns/widgets" xmlns:tizen="http://tizen.org/ns/widgets"' +
    ' id="https://demo.invalid/w" version="1.0.0">\n' +
    '  <tizen:application id="Abc123defg.Demo" package="Abc123defg"' +
    (required ? ` required_version="${required}"` : "") +
    "/>\n" +
    "  <name>Demo Widget</name>\n</widget>\n";
  const bytes = zip.writeZip([
    { name: "config.xml", data: Buffer.from(config) },
    { name: "index.html", data: Buffer.from("<p>hi</p>") }
  ]);
  const source = {
    type: "github-release",
    repo: "dev/demo-widget",
    ownerId: 7,
    tag: "v1.0.0",
    asset: "demo.wgt"
  };
  const url = "https://github.invalid/dev/demo-widget/releases/download/v1.0.0/demo.wgt";
  const resolver = {
    latest: async () => ({ source, artifactUrl: url }),
    resolve: async () => ({ ownerId: 7, assetUrl: url, assetSize: bytes.length })
  };
  return { ...setup().deps, resolver, fetchBytes: async () => bytes };
}

test("a widget's minTizen comes from its config.xml, and --min-tizen still wins", async () => {
  const args = ["submit", "gh/dev/demo-widget", "--asset", "demo.wgt", "--dry-run"];
  const stated = await run(args, widget("6.0"));
  assert.equal(stated.code, 0, stated.errors);
  assert.equal(entryOf(stated.text).minTizen, "6.0");
  assert.match(stated.text, /minTizen 6\.0: from required_version in the package's config\.xml/);

  const given = await run([...args, "--min-tizen", "5.5"], widget("6.0"));
  assert.equal(entryOf(given.text).minTizen, "5.5");
  assert.match(given.text, /minTizen 5\.5: from --min-tizen/);

  const silent = await run(args, widget());
  assert.equal(entryOf(silent.text).minTizen, "3.0");
  assert.match(silent.text, /minTizen 3\.0: not stated by the package/);
});

test("a mistyped option is named, and GitHub is asked nothing", async () => {
  for (const [wrong, message] of [
    [["--sumary", "Plays demos"], /unknown option --sumary\. Did you mean --summary\?/],
    [["--min-tizn", "5.5"], /unknown option --min-tizn\. Did you mean --min-tizen\?/],
    [["--dryrun", "yes"], /unknown option --dryrun\. Did you mean --dry-run\?/],
    [["--json"], /unknown option --json\./],
    [["--summary", "--dry-run"], /--summary needs a value/]
  ]) {
    const { deps, calls } = setup();
    const { code, errors } = await run(["submit", "npm/demo-app", ...wrong], deps);
    assert.equal(code, 2, errors);
    assert.match(errors, message);
    assert.deepEqual(calls, []);
  }
});

test("a second submit renews the open pull request and prints its address", async () => {
  const open = { number: 7, html_url: "https://github.invalid/pull/7" };
  const { deps, calls } = setup({ open });
  const { code, text, errors } = await run(["submit", "npm/demo-app"], deps);
  assert.equal(code, 0, errors);
  assert.match(text, /^https:\/\/github\.invalid\/pull\/7\nNext: /);
  const asked = calls.find((c) => c.path.startsWith(`/repos/${CATALOG}/pulls?`));
  assert.match(asked.path, /state=open&head=dev%3Atizenshelf%2Fadd-demo-app$/);
  // No reset of the branch and no second pull request: only the entry and the text are written.
  assert.deepEqual(
    writes(calls).map((c) => `${c.method} ${c.path}`),
    [
      `POST /repos/${CATALOG}/forks`,
      "PUT /repos/dev/fork/contents/apps/demo-app.json",
      `PATCH /repos/${CATALOG}/pulls/7`
    ]
  );
  const renewed = calls.find((c) => c.method === "PATCH").body;
  assert.equal(renewed.title, "Add demo-app");
  assert.match(renewed.body, /^## Decision/);
  assert.equal(calls.find((c) => c.method === "PUT").body.sha, "branch-blob");
});

test("a refusal says GitHub's reason, bounded and as plain text", async () => {
  const { deps } = setup();
  const github = async (method, path, body) =>
    method === "POST" && path.endsWith("/pulls")
      ? {
          status: 422,
          body: {
            message: "Validation Failed",
            errors: [{ message: "No commits\u001b[31m\nbetween " + "x".repeat(900) }]
          }
        }
      : deps.github(method, path, body);
  const { errors } = await run(["submit", "npm/demo-app"], { ...deps, github });
  assert.match(errors, /\(422\): Validation Failed: No commits \[31m between x+\.$/);
  assert.ok(errors.length < 400, String(errors.length));
});

test("a source that is listed under another id is not proposed as a new app", async () => {
  const listedAs = {
    id: "demo-player",
    source: { type: "npm", package: "demo-app", version: "0.9.0", maintainers: ["dev"] }
  };
  for (const extra of [[], ["--dry-run"]]) {
    const { deps, calls } = setup({ listedAs });
    const { code, errors, text } = await run(["submit", "npm/demo-app", ...extra], deps);
    assert.equal(code, 2, text);
    assert.match(errors, /lists this source as "demo-player"/);
    assert.match(errors, /--id demo-player/);
    assert.deepEqual(writes(calls), []);
  }
  // Another app of the same source is still possible, when the person names it.
  const { deps } = setup({ listedAs });
  const { code, errors } = await run(["submit", "npm/demo-app", "--id", "demo-two"], deps);
  assert.equal(code, 0, errors);
});
