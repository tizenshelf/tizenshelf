import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync
} from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { entry, sigstore, tempDir, writeEntries } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const { main } = require("../dist/cli.js");
const core = require("@tizenshelf/core");
const cliPath = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "dist", "cli.js");

async function run(...args) {
  return runWith({}, ...args);
}

async function runWith(deps, ...args) {
  const lines = [];
  const original = console.error;
  const errors = [];
  console.error = (line) => errors.push(line);
  try {
    const code = await main(args, (line) => lines.push(line), deps);
    return { code, lines, errors };
  } finally {
    console.error = original;
  }
}

const NOW = "2026-12-01T12:00:00Z";

function setup() {
  const dir = tempDir();
  return { dir, site: path.join(dir, "site") };
}

test("publish and resign sign through cosign end to end", async () => {
  const { dir, site } = setup();
  const entries = writeEntries(path.join(dir, "apps"), ["alpha-app"]);
  const rollout = path.join(dir, "rollout.json");
  writeFileSync(
    rollout,
    JSON.stringify({ "alpha-app": { approvedBy: "human", mergedAt: "2026-12-01T00:00:00Z" } })
  );
  const signing = ["--trust", sigstore.trustPath, "--cosign", sigstore.cosign];
  let result = await run(
    "publish",
    "--site",
    site,
    "--entries",
    entries,
    "--rollout",
    rollout,
    "--now",
    NOW,
    ...signing
  );
  assert.equal(result.code, 0, result.errors.join());
  assert.match(result.lines[0], /targets 1, timestamp 1/);
  result = await run("resign", "--site", site, "--now", NOW, ...signing);
  assert.equal(result.code, 0, result.errors.join());
  assert.match(result.lines[0], /re-signed timestamp 2$/);
  result = await run("resign", "--site", site, "--now", "2027-02-10T12:00:00Z", ...signing);
  assert.match(result.lines[0], /timestamp 3, targets 2$/);
  // The timestamp workflow's signature is good; another workflow's is refused before anything is written.
  process.env.TIZENSHELF_LOCAL_IDENTITY = core.CATALOG_SIGNERS.identities[1];
  try {
    assert.equal((await run("resign", "--site", site, "--now", NOW, ...signing)).code, 0);
    process.env.TIZENSHELF_LOCAL_IDENTITY = core.CATALOG_SIGNERS.identities[0].replace(
      "publish.yml",
      "scan.yml"
    );
    result = await run("resign", "--site", site, "--now", NOW, ...signing);
    assert.equal(result.code, 1);
    assert.match(result.errors[0], /not by the catalog's workflow/);
  } finally {
    delete process.env.TIZENSHELF_LOCAL_IDENTITY;
  }
  // No trust, or no cosign: nothing is signed.
  assert.equal((await run("resign", "--site", site)).code, 1);
  result = await run(
    "resign",
    "--site",
    site,
    "--trust",
    sigstore.trustPath,
    "--cosign",
    "/nonexistent-cosign"
  );
  assert.equal(result.code, 1);
  assert.match(result.errors[0], /cosign failed/);
  // A cosign that succeeds without writing the bundle has signed nothing.
  const before = readFileSync(path.join(site, "timestamp.json"));
  result = await run("resign", "--site", site, "--trust", sigstore.trustPath, "--cosign", "true");
  assert.equal(result.code, 1);
  assert.match(
    result.errors[0],
    /^cosign's bundle could not be read: ENOENT.*bundle\.sigstore\.json/
  );
  assert.deepEqual(readFileSync(path.join(site, "timestamp.json")), before);
});

test("usage and mistakes give an exit code and a message", async () => {
  assert.equal((await run()).code, 0);
  assert.equal((await run("help")).code, 0);
  assert.equal((await run("frobnicate", "--site", "x")).code, 2);
  for (const args of [
    ["publish", "--site"],
    ["publish", "oops"],
    ["publish", "--site", "x"],
    ["resign", "--site", "x", "--trust", "/nonexistent.json"]
  ]) {
    const result = await run(...args);
    assert.equal(result.code, 1, args.join(" "));
    assert.ok(result.errors.length > 0);
  }
});

test("the built command runs as a program", () => {
  const output = execFileSync(process.execPath, [cliPath, "help"], { encoding: "utf8" });
  assert.match(output, /Usage: tizenshelf-catalog/);
});

test("stamp-rollout writes the stamps from git history", async () => {
  const { execFileSync } = await import("node:child_process");
  const repo = tempDir();
  writeEntries(path.join(repo, "apps"), ["alpha-app"]);
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null" };
  execFileSync("git", ["-C", repo, "init", "-q", "-b", "main"], { env });
  execFileSync("git", ["-C", repo, "add", "."], { env });
  execFileSync(
    "git",
    [
      "-C",
      repo,
      "-c",
      "user.name=Person",
      "-c",
      "user.email=p@example.invalid",
      "commit",
      "-q",
      "-m",
      "x"
    ],
    { env }
  );
  const out = path.join(repo, "rollout.json");
  const result = await run(
    "stamp-rollout",
    "--repo",
    repo,
    "--entries",
    "apps",
    "--bot",
    "catalog-bot",
    "--out",
    out
  );
  assert.equal(result.code, 0, result.errors.join());
  assert.equal(JSON.parse(readFileSync(out, "utf8"))["alpha-app"].approvedBy, "human");
  assert.equal((await run("stamp-rollout", "--repo", repo)).code, 1);
  // with the owner's approvals; a file that is not one stops the publish
  const approvals = path.join(repo, "approvals.json");
  const stamp = (value) => {
    writeFileSync(approvals, JSON.stringify(value));
    const flags = ["--repo", repo, "--entries", "apps", "--bot", "b", "--out", out];
    return run("stamp-rollout", ...flags, "--approvals", approvals);
  };
  const since = execFileSync("git", ["-C", repo, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  assert.equal((await stamp({ since, commits: [] })).code, 0);
  for (const bad of [{}, { since }, { since: "main", commits: [] }, { since, commits: ["x"] }])
    assert.equal((await stamp(bad)).code, 1, JSON.stringify(bad));
});

test("review writes the report and the rule's decision, with every check it needs", async () => {
  const dir = tempDir();
  const write = (name, data) => {
    const file = path.join(dir, name);
    writeFileSync(file, typeof data === "string" ? data : JSON.stringify(data));
    return file;
  };
  const previousEntry = {
    ...entry("demo-app"),
    badge: "reviewed",
    privileges: [],
    hosts: [],
    observedHosts: ["a.test"]
  };
  const current = {
    ...previousEntry,
    source: { ...previousEntry.source, tag: "v1.1.0" },
    artifact: {
      ...previousEntry.artifact,
      url: "https://example.invalid/new.wgt",
      sha256: "b".repeat(64)
    }
  };
  const currentFile = write("current.json", current);
  const previousFile = write("previous.json", previousEntry);
  const pkg = path.join(dir, "pkg");
  mkdirSync(pkg);
  writeFileSync(path.join(pkg, "app.js"), "var ok = 1;");
  const report = path.join(dir, "report.md");
  const decision = path.join(dir, "decision.json");
  const base = [
    "review",
    "--entry",
    currentFile,
    "--dir",
    pkg,
    "--report",
    report,
    "--decision",
    decision
  ];
  const resolver = {
    resolve: async () => ({
      ownerId: 1234,
      assetUrl: current.artifact.url,
      assetSha256: current.artifact.sha256
    })
  };
  const SHA = "c".repeat(40);
  const checks = [
    "--revocations",
    write("revocations.json", { revoked: [] }),
    "--dynamic",
    write("dynamic.json", {
      entryId: current.id,
      artifactSha256: current.artifact.sha256,
      clean: true,
      findings: [],
      perClock: [0, 30, 90, 365].map((offsetDays) => ({
        offsetDays,
        hosts: ["a.test"],
        cpuMs: 5,
        loaded: true
      }))
    }),
    "--yara",
    write("yara.txt", ""),
    "--scanned-sha",
    SHA
  ];
  const bot = [
    "--pr-author",
    "catalog-bot",
    "--bot",
    "catalog-bot",
    "--previous",
    previousFile,
    "--previous-dir",
    pkg
  ];
  let result = await runWith(
    { resolver },
    ...base,
    ...bot,
    ...checks,
    "--clamav",
    "clean",
    "--osv",
    "clean"
  );
  assert.equal(result.code, 0, result.errors.join());
  assert.deepEqual(result.lines, ["auto-merge"]);
  assert.deepEqual(JSON.parse(readFileSync(decision, "utf8")), {
    label: "auto-merge",
    wouldMerge: true,
    scannedSha: SHA
  });
  assert.match(readFileSync(report, "utf8"), /Can merge on its own/);
  // The decision on top, then the card and the report under Details.
  assert.match(
    readFileSync(report, "utf8"),
    /^\*\*`[^`]+`\*\* `[a-z0-9-]+` [^\n]+\n\n\*\*Merges on its own\.\*\*[^\n]*\n\n<details><summary>Details<\/summary>\n[\s\S]*\nprivileges [\s\S]*\n## Decision\n[\s\S]*<\/details>\n$/
  );
  assert.match(
    readFileSync(report, "utf8"),
    /- Dynamic run: clean\n {2}- \+0 days: 1 host\(s\) `a\.test`, 5 ms CPU/
  );
  // A new host merges only when the list that the caller gives has it.
  const reaching = path.join(dir, "reaching");
  mkdirSync(reaching);
  writeFileSync(path.join(reaching, "app.js"), 'var ok = "https://i.ytimg.com/vi/a.jpg";');
  const reach = base.map((value) => (value === pkg ? reaching : value));
  const scanners = ["--clamav", "clean", "--osv", "clean"];
  const accepted = { host: "i.ytimg.com", gives: "Pictures.", why: "It takes nothing." };
  const list = ["--accepted-hosts", write("accepted-hosts.json", [accepted])];
  result = await runWith({ resolver }, ...reach, ...bot, ...checks, ...scanners, ...list);
  assert.deepEqual(result.lines, ["auto-merge"]);
  result = await runWith({ resolver }, ...reach, ...bot, ...checks, ...scanners);
  assert.deepEqual(result.lines, ["needs-review"]);
  // Without the dynamic run, YARA and the scanned commit, the same change needs a person.
  await runWith({ resolver }, ...base, ...bot, "--clamav", "clean", "--osv", "clean");
  assert.deepEqual(JSON.parse(readFileSync(decision, "utf8")), {
    label: "needs-review",
    wouldMerge: false,
    scannedSha: null
  });
  assert.match(readFileSync(report, "utf8"), /- YARA: did not run\n- Dynamic run: did not happen/);
  // A match YARA made on the approved version too is not new; a new one is.
  const hit = "crypto_miner\tapp.js\t" + "1".repeat(16);
  const yaraArgs = (now, before) => [
    "--yara",
    write("yara-now.txt", now),
    "--yara-previous",
    write("yara-before.txt", before)
  ];
  const withYara = checks.slice();
  withYara.splice(4, 2, ...yaraArgs(hit + "\n", hit + "\n"));
  await runWith({ resolver }, ...base, ...bot, ...withYara, "--clamav", "clean", "--osv", "clean");
  assert.equal(JSON.parse(readFileSync(decision, "utf8")).wouldMerge, true);
  withYara.splice(4, 4, ...yaraArgs(hit + "\n", ""));
  await runWith({ resolver }, ...base, ...bot, ...withYara, "--clamav", "clean", "--osv", "clean");
  assert.equal(JSON.parse(readFileSync(decision, "utf8")).wouldMerge, false);
  assert.match(readFileSync(report, "utf8"), /- YARA: 1 match\(es\), 1 new/);
  // A pull request that is not the bot's, or a source that cannot be resolved, would not merge.
  await runWith(
    { resolver },
    ...base,
    ...bot.slice(2),
    "--pr-author",
    "someone",
    "--clamav",
    "clean",
    "--osv",
    "clean"
  );
  assert.deepEqual(JSON.parse(readFileSync(decision, "utf8")), {
    label: "needs-review",
    wouldMerge: false,
    scannedSha: null
  });
  const failing = { resolve: async () => Promise.reject(new Error("rate limited")) };
  result = await runWith(
    { resolver: failing },
    ...base,
    ...bot,
    "--clamav",
    "clean",
    "--osv",
    "clean"
  );
  assert.equal(result.code, 0);
  assert.match(result.errors.join(), /could not resolve the source: rate limited/);
  assert.deepEqual(JSON.parse(readFileSync(decision, "utf8")), {
    label: "needs-review",
    wouldMerge: false,
    scannedSha: null
  });
  // A community app is never counted as approved by a person.
  const community = write("community.json", { ...previousEntry, badge: "community" });
  await runWith(
    { resolver },
    ...base,
    ...bot.slice(0, 4),
    "--previous",
    community,
    "--previous-dir",
    pkg,
    "--clamav",
    "clean",
    "--osv",
    "clean"
  );
  assert.deepEqual(JSON.parse(readFileSync(decision, "utf8")).wouldMerge, false);
  // An urgent version is a person's word, about the version the entry lists.
  const calm = ["--clamav", "clean", "--osv", "clean"];
  const urgent = (version) =>
    base.map((arg) =>
      arg === currentFile
        ? write("urgent.json", { ...current, urgent: { version, reason: "Fixes a hole." } })
        : arg
    );
  const by = (login) => ["--pr-author", login, "--bot", "bot"];
  result = await runWith({ resolver }, ...urgent("v1.1.0"), ...calm, ...by("person"));
  assert.equal(result.code, 0);
  result = await runWith({ resolver }, ...urgent("v1.1.0"), ...calm, ...by("bot"));
  assert.deepEqual([result.code, result.errors[0]], [1, "only a person may call a version urgent"]);
  result = await runWith({ resolver }, ...urgent("v1.0.0"), ...calm, ...by("person"));
  assert.equal(result.errors[0], "urgent names v1.0.0, but the entry lists v1.1.0");
  result = await runWith({ resolver }, ...base, "--clamav", "maybe", "--osv", "clean");
  assert.equal(result.code, 1);
  assert.match(result.errors[0], /--clamav must be one of/);
  assert.equal(
    (await run("review", "--entry", write("bad.json", { id: "x" }), "--dir", pkg)).code,
    1
  );
});

test("review checks an npm download against the registry's integrity", async () => {
  const dir = tempDir();
  const npmEntry = {
    ...entry("demo-mod"),
    kind: "tizenbrew-mods",
    source: { type: "npm", package: "demo", version: "1.0.0", maintainers: ["a"] },
    artifact: {
      url: "https://registry.npmjs.org/demo/-/demo-1.0.0.tgz",
      sha256: "a".repeat(64),
      size: 7
    }
  };
  const file = path.join(dir, "e.json");
  writeFileSync(file, JSON.stringify(npmEntry));
  const tarball = path.join(dir, "demo.tgz");
  writeFileSync(tarball, "tarball");
  const pkg = path.join(dir, "pkg");
  mkdirSync(pkg);
  const { createHash } = await import("node:crypto");
  const integrity = "sha512-" + createHash("sha512").update("tarball").digest("base64");
  const resolver = (value) => ({
    resolve: async () => ({
      tarballUrl: npmEntry.artifact.url,
      integrity: value,
      maintainers: ["a"]
    })
  });
  const args = [
    "review",
    "--entry",
    file,
    "--dir",
    pkg,
    "--artifact",
    tarball,
    "--report",
    path.join(dir, "r.md"),
    "--decision",
    path.join(dir, "d.json"),
    "--clamav",
    "clean",
    "--osv",
    "clean"
  ];
  await runWith({ resolver: resolver(integrity) }, ...args);
  assert.doesNotMatch(readFileSync(path.join(dir, "r.md"), "utf8"), /\*\*changed\*\*/);
  await runWith({ resolver: resolver("sha512-AAAA") }, ...args);
  // A new app has no earlier version, so the identity section is a plain statement.
  assert.match(readFileSync(path.join(dir, "r.md"), "utf8"), /No earlier version to compare with/);
});

test("fetch-artifact refuses an entry that is not valid, and unreachable downloads fail", async () => {
  const dir = tempDir();
  const bad = path.join(dir, "bad.json");
  writeFileSync(bad, "{}");
  assert.equal((await run("fetch-artifact", "--entry", bad, "--out", path.join(dir, "o"))).code, 1);
  const good = path.join(dir, "good.json");
  writeFileSync(
    good,
    JSON.stringify({
      ...entry("demo-app"),
      artifact: { url: "https://127.0.0.1:9/x", sha256: "a".repeat(64), size: 5 }
    })
  );
  assert.equal(
    (await run("fetch-artifact", "--entry", good, "--out", path.join(dir, "o"))).code,
    1
  );
});

/** Runs `body` with `fetch` answering from `answer(url)`. */
async function withFetch(answer, body) {
  const original = globalThis.fetch;
  globalThis.fetch = async (url) => answer(String(url));
  try {
    return await body();
  } finally {
    globalThis.fetch = original;
  }
}

/** Runs `body` with `bin` first on PATH. */
async function withPath(bin, body) {
  const original = process.env.PATH;
  process.env.PATH = `${bin}:${original}`;
  try {
    return await body();
  } finally {
    process.env.PATH = original;
  }
}

const sha256 = (data) => createHash("sha256").update(data).digest("hex");

test("fetch-artifact keeps and unpacks a download that matches its pin; check-media checks the pictures", async () => {
  const dir = tempDir();
  const wgt = core.zip.writeZip([{ name: "index.html", data: Buffer.from("<p>hi</p>") }]);
  const icon = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(icon);
  icon.write("IHDR", 12, "ascii");
  icon.writeUInt32BE(512, 16);
  icon.writeUInt32BE(512, 20);
  const file = path.join(dir, "e.json");
  writeFileSync(
    file,
    JSON.stringify({
      ...entry("demo-app"),
      artifact: { url: "https://d.example/a.wgt", sha256: sha256(wgt), size: wgt.length },
      icon: { url: "https://d.example/i.png", sha256: sha256(icon), size: icon.length }
    })
  );
  const keep = path.join(dir, "a.wgt");
  const out = path.join(dir, "out");
  const results = await withFetch(
    (url) => new Response(url.endsWith(".png") ? icon : wgt),
    async () => [
      await run("fetch-artifact", "--entry", file, "--out", out, "--keep", keep),
      await run("fetch-artifact", "--entry", file, "--out", path.join(dir, "again")),
      await run("check-media", "--entry", file)
    ]
  );
  assert.deepEqual(
    results.map((result) => [result.code, result.lines]),
    [
      [0, ["unpacked demo-app"]],
      [0, ["unpacked demo-app"]],
      [0, ["icon png 512x512 https://d.example/i.png"]]
    ]
  );
  assert.deepEqual(readFileSync(keep), wgt);
  assert.equal(readFileSync(path.join(out, "index.html"), "utf8"), "<p>hi</p>");
});

test("dynamic-run --isolate runs itself again in a new network namespace, with an empty home and no secrets", async () => {
  const dir = tempDir();
  const bin = path.join(dir, "bin");
  mkdirSync(bin);
  const log = path.join(dir, "unshare.log");
  writeFileSync(
    path.join(bin, "unshare"),
    `#!/bin/sh\nprintf '%s\\n' "$@" > "${log}.args"\nenv > "${log}.env"\ntest -d "$HOME" && echo home >> "${log}.env"\n`
  );
  chmodSync(path.join(bin, "unshare"), 0o755);
  const file = path.join(dir, "e.json");
  writeFileSync(file, JSON.stringify(entry("demo-app")));
  const args = ["--entry", file, "--dir", dir, "--isolate", "1", "--out", path.join(dir, "o.json")];
  const envOf = () =>
    Object.fromEntries(
      readFileSync(`${log}.env`, "utf8")
        .split("\n")
        .filter((line) => line.includes("="))
        .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)])
    );
  const saved = { ...process.env };
  process.env.GITHUB_TOKEN = "secret";
  try {
    delete process.env.PLAYWRIGHT_BROWSERS_PATH;
    assert.equal((await withPath(bin, () => run("dynamic-run", ...args))).code, 0);
    const env = envOf();
    assert.equal(env.PLAYWRIGHT_BROWSERS_PATH, path.join(os.homedir(), ".cache", "ms-playwright"));
    assert.equal(env.GITHUB_TOKEN, undefined);
    assert.match(readFileSync(`${log}.env`, "utf8"), /^home$/m);
    assert.equal(existsSync(env.HOME), false, "the home is removed afterwards");
    assert.deepEqual(readFileSync(`${log}.args`, "utf8").split("\n").slice(0, -1), [
      "--net",
      "--map-root-user",
      "sh",
      "-c",
      'ip link set lo up; exec "$0" "$@"',
      process.execPath,
      cliPath,
      "dynamic-run",
      "--entry",
      file,
      "--dir",
      dir,
      "--out",
      path.join(dir, "o.json"),
      "--offline",
      "1"
    ]);
    process.env.PLAYWRIGHT_BROWSERS_PATH = "/browsers";
    assert.equal((await withPath(bin, () => run("dynamic-run", ...args))).code, 0);
    assert.equal(envOf().PLAYWRIGHT_BROWSERS_PATH, "/browsers");
    // Without a PATH nothing is looked up anywhere else: the run fails.
    delete process.env.PATH;
    const lost = await run("dynamic-run", ...args);
    assert.equal(lost.code, 1);
    assert.match(lost.errors[0], /ENOENT/);
  } finally {
    process.env = saved;
  }
});

test("review asks GitHub itself; when it cannot, the change goes to a person", async () => {
  const dir = tempDir();
  const write = (name, data) => {
    const file = path.join(dir, name);
    writeFileSync(file, typeof data === "string" ? data : JSON.stringify(data));
    return file;
  };
  const pkg = path.join(dir, "pkg");
  mkdirSync(pkg);
  writeFileSync(path.join(pkg, "app.js"), "var ok = 1;");
  const report = path.join(dir, "report.md");
  const decision = path.join(dir, "decision.json");
  const result = await withFetch(
    () => new Response("down", { status: 503 }),
    () =>
      run(
        "review",
        "--entry",
        write("e.json", entry("demo-app")),
        "--dir",
        pkg,
        "--clamav",
        "clean",
        "--osv",
        "clean",
        "--report",
        report,
        "--decision",
        decision,
        "--dynamic",
        write("dynamic.json", { clean: true }),
        "--rebuild",
        write("rebuild.json", {
          status: "different",
          equal: false,
          differences: ["x: content differs"],
          authorConfirmed: false
        })
      )
  );
  assert.equal(result.code, 0);
  assert.deepEqual(result.lines, ["needs-review"]);
  assert.match(result.errors[0], /^could not resolve the source: .*answered 503$/);
  // A dynamic result that is not valid is as if the run never happened.
  assert.match(result.errors[1], /The dynamic result is not valid: unexpected fields/);
  const text = readFileSync(report, "utf8");
  assert.match(text, /dynamic did not run/);
  assert.match(text, /rebuild different/);
  assert.deepEqual(JSON.parse(readFileSync(decision, "utf8")), {
    label: "needs-review",
    wouldMerge: false,
    scannedSha: null
  });
});

test("rebuild of an entry without a recipe needs neither Docker nor git", async () => {
  const dir = tempDir();
  const file = path.join(dir, "e.json");
  writeFileSync(file, JSON.stringify(entry("demo-app")));
  writeFileSync(path.join(dir, "a.wgt"), "x");
  const out = path.join(dir, "r.json");
  const result = await run(
    "rebuild",
    "--entry",
    file,
    "--artifact",
    path.join(dir, "a.wgt"),
    "--out",
    out
  );
  assert.deepEqual([result.code, result.lines], [0, ["rebuild none"]]);
  assert.equal(JSON.parse(readFileSync(out, "utf8")).status, "none");
});

test("watch asks GitHub and npm itself; an outage is unreachable", async () => {
  const dir = tempDir();
  const entries = writeEntries(path.join(dir, "apps"), ["alpha-app"]);
  const out = path.join(dir, "w.json");
  const result = await withFetch(
    () => new Response("", { status: 500 }),
    () => run("watch", "--entries", entries, "--out", out)
  );
  assert.deepEqual([result.code, result.lines], [0, ["0 changed, 1 unreachable"]]);
  assert.deepEqual(JSON.parse(readFileSync(out, "utf8")).unreachable, ["alpha-app"]);
});

test("bump: an npm entry moves by version, a current one stays, and every failure is reported", async () => {
  const dir = tempDir();
  const entries = writeEntries(path.join(dir, "apps"), ["alpha-app", "gamma-app"]);
  const tarball = Buffer.from("the new tarball");
  const mod = entry("mod-app", {
    kind: "tizenbrew-mods",
    source: { type: "npm", package: "mod-app", version: "1.0.0", maintainers: ["a"] },
    artifact: {
      url: "https://registry.npmjs.org/mod-app/-/mod-app-1.0.0.tgz",
      sha256: "a".repeat(64),
      size: 3
    }
  });
  writeFileSync(path.join(entries, "mod-app.json"), JSON.stringify(mod));
  const revocations = path.join(dir, "revocations.json");
  writeFileSync(revocations, '{"revoked":[]}');
  const resolver = {
    resolve: async () => ({}),
    latest: async (item) => {
      if (item.id === "gamma-app") throw "rate limited";
      if (item.id === "alpha-app") return { source: item.source, artifactUrl: item.artifact.url };
      return {
        source: { ...item.source, version: "2.0.0" },
        artifactUrl: "https://registry.npmjs.org/mod-app/-/mod-app-2.0.0.tgz",
        integrity: "sha512-" + createHash("sha512").update(tarball).digest("base64")
      };
    }
  };
  const result = await withFetch(
    () => new Response(tarball),
    () =>
      runWith(
        { resolver, roster: { unpack: async () => new Map() } },
        "bump",
        "--entries",
        entries,
        "--revocations",
        revocations
      )
  );
  assert.equal(result.code, 1);
  assert.deepEqual(result.lines, ["bumped mod-app 1.0.0 2.0.0"]);
  assert.deepEqual(result.errors, ["gamma-app.json: rate limited"]);
  assert.deepEqual(JSON.parse(readFileSync(path.join(entries, "mod-app.json"), "utf8")).artifact, {
    url: "https://registry.npmjs.org/mod-app/-/mod-app-2.0.0.tgz",
    sha256: sha256(tarball),
    size: tarball.length
  });
  // Nothing to do is a success, and the live resolver is only asked when there is an entry.
  const empty = path.join(dir, "empty");
  mkdirSync(empty);
  assert.equal((await run("bump", "--entries", empty)).code, 0);
});

test("publish signs with the cosign on PATH, with the verification results and revocations", async () => {
  const { dir, site } = setup();
  const bin = path.join(dir, "bin");
  mkdirSync(bin);
  symlinkSync(sigstore.cosign, path.join(bin, "cosign"));
  const entries = writeEntries(path.join(dir, "apps"), ["alpha-app"]);
  const write = (name, data) => {
    writeFileSync(path.join(dir, name), JSON.stringify(data));
    return path.join(dir, name);
  };
  const result = await withPath(bin, () =>
    run(
      "publish",
      "--site",
      site,
      "--entries",
      entries,
      "--rollout",
      write("rollout.json", {
        "alpha-app": { approvedBy: "human", mergedAt: "2026-12-01T00:00:00Z" }
      }),
      "--trust",
      sigstore.trustPath,
      "--verification",
      write("verification.json", {}),
      "--revocations",
      write("revocations.json", { revoked: [] })
    )
  );
  assert.equal(result.code, 0, result.errors.join());
  const targets = JSON.parse(readFileSync(path.join(site, "1.targets.json"), "utf8")).signed
    .targets;
  assert.deepEqual(Object.keys(targets).sort(), ["alpha-app.json", "revocations.json"]);
});
