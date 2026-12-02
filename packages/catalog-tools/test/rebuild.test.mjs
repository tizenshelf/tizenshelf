// Rebuilding from the source tag: what counts as the same, and what does not.
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  truncateSync,
  writeFileSync
} from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { entry, githubAt, tagRepo, tempDir } from "./helpers.mjs";
import { tarGz, file as tarFile } from "../../core/test/tar-helper.mjs";

const require = createRequire(import.meta.url);
const { compareArtifacts, dockerRunner, rebuild } = require("../dist/index.js");
const { main } = require("../dist/cli.js");
const { zip } = require("@tizenshelf/core");

const FILES = { "config.xml": "<widget/>", "index.html": "<p>hi</p>", "js/app.js": "var a = 1;\n" };
const makeZip = (files) =>
  zip.writeZip(Object.entries(files).map(([name, text]) => ({ name, data: Buffer.from(text) })));

// The same files, in the other order, with other timestamps and a signature the build did not make.
function reshuffled(buffer, extra = {}) {
  const entries = zip
    .readZip(buffer)
    .reverse()
    .map((item) => ({ ...item, modTime: 1234, modDate: 21000 }));
  const signed = Object.entries(extra).map(([name, text]) => ({ name, data: Buffer.from(text) }));
  return zip.writeZip([...entries, ...signed]);
}

test("zip metadata and signature files do not matter", () => {
  const published = makeZip(FILES);
  const rebuilt = reshuffled(published);
  assert.notDeepEqual(published, rebuilt);
  const signed = reshuffled(published, {
    "author-signature.xml": "<a/>",
    "signature1.xml": "<s/>"
  });
  assert.deepEqual(compareArtifacts(signed, published, "zip"), { equal: true, differences: [] });
  assert.deepEqual(compareArtifacts(published, rebuilt, "zip"), { equal: true, differences: [] });
});

test("a one-byte difference in a file, a missing file and an extra file are all differences", () => {
  const published = makeZip(FILES);
  const flipped = makeZip({ ...FILES, "js/app.js": "var a = 2;\n" });
  assert.deepEqual(compareArtifacts(published, flipped, "zip"), {
    equal: false,
    differences: ["js/app.js: content differs"]
  });
  const fewer = { ...FILES };
  delete fewer["index.html"];
  assert.deepEqual(compareArtifacts(published, makeZip(fewer), "zip").differences, [
    "index.html: in the published file, not in the rebuild"
  ]);
  assert.deepEqual(
    compareArtifacts(published, makeZip({ ...FILES, "x.js": "" }), "zip").differences,
    ["x.js: in the rebuild, not in the published file"]
  );
  // A signature file is dropped, but any other new file in a signed package is not.
  assert.equal(
    compareArtifacts(published, makeZip({ ...FILES, "signature.xml.bak": "" }), "zip").equal,
    false
  );
});

test("npm tarballs compare by file map, whatever the packing folder or order", () => {
  const a = tarGz(tarFile("package/package.json", "{}"), tarFile("package/index.js", "x"));
  const b = tarGz(tarFile("other-dir/index.js", "x"), tarFile("other-dir/package.json", "{}"));
  assert.equal(compareArtifacts(a, b, "tar").equal, true);
  const c = tarGz(tarFile("package/package.json", "{}"), tarFile("package/index.js", "y"));
  assert.deepEqual(compareArtifacts(a, c, "tar").differences, ["index.js: content differs"]);
});

const recipe = {
  image: "docker.io/library/node:22@sha256:" + "c".repeat(64),
  steps: ["npm run build"],
  output: "out/app.wgt"
};
const verifiedEntry = entry("built-app", {
  source: {
    type: "github-tag",
    repo: "example/built",
    ownerId: 1,
    tag: "v1",
    commit: "d".repeat(40)
  },
  build: recipe
});

// A runner that builds what the test says, without Docker or the network.
function fakeRunner(output, { author = true, calls = [] } = {}) {
  return {
    fetchSource(_entry, dest) {
      calls.push("fetch");
      if (author) {
        mkdirSync(path.join(dest, ".tizenshelf"));
        writeFileSync(
          path.join(dest, ".tizenshelf", "author.json"),
          JSON.stringify({ id: "built-app" })
        );
      }
    },
    build(_entry, dest) {
      calls.push("build");
      if (output) {
        mkdirSync(path.join(dest, "out"));
        writeFileSync(path.join(dest, "out", "app.wgt"), output);
      }
    }
  };
}

test("a rebuild that matches is equal, with the author's confirmation read from the source", async () => {
  const published = makeZip(FILES);
  const calls = [];
  const result = await rebuild(
    { ...verifiedEntry, kind: "wgt" },
    published,
    fakeRunner(reshuffled(published), { calls })
  );
  assert.deepEqual(result, {
    status: "equal",
    equal: true,
    differences: [],
    authorConfirmed: true
  });
  assert.deepEqual(calls, ["fetch", "build"]);
});

test("a different build, no output, a failing runner and no recipe are told apart", async () => {
  const published = makeZip(FILES);
  const wgt = { ...verifiedEntry, kind: "wgt" };
  const different = await rebuild(
    wgt,
    published,
    fakeRunner(makeZip({ ...FILES, "js/app.js": "evil" }), { author: false })
  );
  assert.equal(different.status, "different");
  assert.equal(different.authorConfirmed, false);
  const empty = await rebuild(wgt, published, fakeRunner(null));
  assert.equal(empty.status, "error");
  assert.match(empty.differences[0], /produced no out\/app\.wgt/);
  const broken = await rebuild(wgt, published, {
    fetchSource() {
      throw new Error("no network");
    },
    build() {}
  });
  assert.deepEqual([broken.status, broken.differences], ["error", ["no network"]]);
  assert.equal((await rebuild(entry("plain-app"), published, fakeRunner(null))).status, "none");
});

test("the rebuild command writes its result for the review", async () => {
  const dir = tempDir();
  const published = makeZip(FILES);
  writeFileSync(path.join(dir, "e.json"), JSON.stringify({ ...verifiedEntry, kind: "wgt" }));
  writeFileSync(path.join(dir, "a.bin"), published);
  const lines = [];
  const code = await main(
    [
      "rebuild",
      "--entry",
      path.join(dir, "e.json"),
      "--artifact",
      path.join(dir, "a.bin"),
      "--out",
      path.join(dir, "r.json")
    ],
    (line) => lines.push(line),
    { runner: fakeRunner(published) }
  );
  assert.equal(code, 0);
  assert.deepEqual(lines, ["rebuild equal"]);
  assert.equal(JSON.parse(readFileSync(path.join(dir, "r.json"), "utf8")).status, "equal");
});

test("the real runner refuses an npm source and a bad repository name before running anything", async () => {
  const runner = dockerRunner();
  const npm = entry("npm-app", {
    source: { type: "npm", package: "x", version: "1.0.0", maintainers: ["a"] },
    build: recipe
  });
  assert.throws(() => runner.fetchSource(npm, "/nonexistent"), /npm package/);
  const bad = entry("bad-app", {
    source: {
      type: "github-tag",
      repo: "a/b;rm -rf",
      ownerId: 1,
      tag: "v1",
      commit: "d".repeat(40)
    }
  });
  assert.throws(() => runner.fetchSource(bad, "/nonexistent"), /repository name/);
  assert.equal(runner.build(entry("none-app"), "/nonexistent"), undefined);
});

test("a build that points its output at another file, by symbolic or hard link, is an error", async () => {
  const published = makeZip(FILES);
  const outside = path.join(tempDir(), "published.wgt");
  writeFileSync(outside, published);
  const wgt = { ...verifiedEntry, kind: "wgt" };
  const linking = (make) => ({
    fetchSource() {},
    build(_entry, dest) {
      mkdirSync(path.join(dest, "out"));
      make(path.join(dest, "out", "app.wgt"));
    }
  });
  const symbolic = await rebuild(
    wgt,
    published,
    linking((to) => symlinkSync(outside, to))
  );
  assert.equal(symbolic.status, "error");
  assert.match(symbolic.differences[0], /symbolic link/);
  const hard = await rebuild(
    wgt,
    published,
    linking((to) => linkSync(outside, to))
  );
  assert.equal(hard.status, "error");
  assert.match(hard.differences[0], /hard link/);
  // A linked folder in the path counts too, and a link for the author file is no confirmation.
  const folder = await rebuild(wgt, published, {
    fetchSource(_entry, dest) {
      mkdirSync(path.join(dest, ".tizenshelf"));
      symlinkSync(outside, path.join(dest, ".tizenshelf", "author.json"));
    },
    build(_entry, dest) {
      symlinkSync(path.dirname(outside), path.join(dest, "out"));
    }
  });
  assert.equal(folder.status, "error");
  assert.equal(folder.authorConfirmed, false);
});

test("a module is rebuilt and compared as a tarball", async () => {
  const published = tarGz(tarFile("package/index.js", "x"));
  const mod = { ...verifiedEntry, kind: "tizenbrew-mods", build: { ...recipe, output: "m.tgz" } };
  const runner = (data) => ({
    fetchSource() {},
    build(_entry, dest) {
      writeFileSync(path.join(dest, "m.tgz"), data);
    }
  });
  assert.equal((await rebuild(mod, published, runner(published))).status, "equal");
  const other = tarGz(tarFile("package/index.js", "y"));
  assert.deepEqual((await rebuild(mod, published, runner(other))).differences, [
    "index.js: content differs"
  ]);
});

test("an output under a file, a folder as output and an output too large are errors", async () => {
  const published = makeZip(FILES);
  const wgt = { ...verifiedEntry, kind: "wgt" };
  const building = (make) => ({
    fetchSource(_entry, dest) {
      // An author file that is not JSON confirms nothing.
      mkdirSync(path.join(dest, ".tizenshelf"));
      writeFileSync(path.join(dest, ".tizenshelf", "author.json"), "{built-app");
    },
    build(_entry, dest) {
      make(dest);
    }
  });
  const underFile = await rebuild(
    wgt,
    published,
    building((dest) => writeFileSync(path.join(dest, "out"), ""))
  );
  assert.deepEqual(underFile.differences, [
    "out/app.wgt goes through something that is not a folder"
  ]);
  assert.equal(underFile.authorConfirmed, false);
  const folder = await rebuild(
    wgt,
    published,
    building((dest) => mkdirSync(path.join(dest, "out", "app.wgt"), { recursive: true }))
  );
  assert.deepEqual(folder.differences, ["out/app.wgt is not a plain file"]);
  const huge = await rebuild(
    wgt,
    published,
    building((dest) => {
      mkdirSync(path.join(dest, "out"));
      writeFileSync(path.join(dest, "out", "app.wgt"), "");
      truncateSync(path.join(dest, "out", "app.wgt"), 200 * 1024 * 1024 + 1);
    })
  );
  assert.deepEqual(huge.differences, ["out/app.wgt is too large"]);
  // Whatever a runner throws is reported, cut to 300 characters.
  const thrown = await rebuild(wgt, published, {
    fetchSource() {
      throw "x".repeat(400);
    },
    build() {}
  });
  assert.deepEqual([thrown.status, thrown.differences], ["error", ["x".repeat(300)]]);
});

test("the real runner clones the pinned tag and builds in a locked-down container, offline", async () => {
  const base = tempDir();
  const repo = tagRepo(base, { "package.json": "{}" });
  githubAt(base);
  const bin = tempDir();
  const log = path.join(bin, "docker.log");
  writeFileSync(path.join(bin, "docker"), `#!/bin/sh\nprintf '%s\\n' "$@" --- >> "${log}"\n`);
  chmodSync(path.join(bin, "docker"), 0o755);
  const runner = dockerRunner();
  const source = {
    type: "github-tag",
    repo: "owner/name",
    ownerId: 1,
    tag: "v2",
    commit: repo.head
  };
  const tagged = entry("built-app", { source, build: recipe });

  const dest = path.join(tempDir(), "src");
  runner.fetchSource(tagged, dest);
  assert.ok(existsSync(path.join(dest, "package.json")));
  const moved = { ...tagged, source: { ...source, commit: "d".repeat(40) } };
  assert.throws(
    () => runner.fetchSource(moved, path.join(tempDir(), "src")),
    /no longer points at the pinned commit/
  );
  const release = {
    ...tagged,
    source: { ...source, type: "github-release", tag: "v1", asset: "a.wgt" }
  };
  runner.fetchSource(release, path.join(tempDir(), "src"));

  const path0 = process.env.PATH;
  process.env.PATH = `${bin}:${path0}`;
  const { getuid, getgid } = process;
  try {
    runner.build(tagged, dest);
    // Where there are no user ids (Windows), the build runs as 1000:1000.
    process.getuid = undefined;
    process.getgid = undefined;
    runner.build(tagged, dest);
  } finally {
    process.env.PATH = path0;
    Object.assign(process, { getuid, getgid });
  }
  const runs = readFileSync(log, "utf8")
    .split("---\n")
    .slice(0, -1)
    .map((run) => run.split("\n").slice(0, -1));
  assert.equal(runs.length, 4);
  const user = `${process.getuid()}:${process.getgid()}`;
  for (const [index, args] of runs.entries()) {
    const network = index % 2 === 0 ? "bridge" : "none";
    assert.deepEqual(args.slice(0, 18), [
      "run",
      "--rm",
      "--network",
      network,
      "--user",
      index < 2 ? user : "1000:1000",
      "-e",
      "HOME=/tmp",
      "--entrypoint",
      "sh",
      "--cap-drop",
      "ALL",
      "--security-opt",
      "no-new-privileges",
      "-v",
      `${dest}:/src`,
      "-w",
      "/src"
    ]);
    assert.equal(args[18], recipe.image);
    assert.equal(args[19], "-ec");
  }
  // Dependencies come with install scripts off; the author's steps run with no network.
  assert.match(runs[0][20], /npm ci --ignore-scripts/);
  assert.equal(runs[1][20], "npm run build");
});
