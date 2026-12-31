import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { elf, makeTpk } from "../../core/test/tpk-helper.mjs";
import { run, tempDir } from "./helpers.mjs";

function fileOf(data) {
  const file = path.join(tempDir(), "quiz.tpk");
  writeFileSync(file, data);
  return file;
}

test("check reads a .tpk, and says what the store refuses", async () => {
  const { text } = await run(["check", fileOf(makeTpk())]);
  assert.match(text, /It is a native app: it was not run here/);
  const intel = makeTpk({}, { "lib/libcore.so": elf({ machine: 3 }) });
  const refused = await run(["check", fileOf(intel)]);
  assert.equal(refused.code, 2);
  assert.match(refused.errors, /only for another processor: lib\/libcore\.so/);
});

test("pack has nothing to do for a .tpk", async () => {
  const out = path.join(tempDir(), "out.bin");
  const { code, errors } = await run(["pack", fileOf(makeTpk()), "--out", out]);
  assert.equal(code, 2);
  assert.match(errors, /A \.tpk is a TV app already/);
  assert.equal(existsSync(out), false);
});

test("submit takes the entry's facts from the manifest, also for an app that is listed", async () => {
  const data = makeTpk({ privileges: ["internet"], api: "8.0" }, { "lib/libcore.so": elf() });
  const source = {
    type: "github-release",
    repo: "dev/quiz",
    ownerId: 7,
    tag: "v2",
    asset: "q.tpk"
  };
  const artifactUrl = "https://github.invalid/q.tpk";
  const resolver = {
    latest: async () => ({ source, artifactUrl }),
    resolve: async () => ({ ownerId: 7, assetUrl: artifactUrl })
  };
  const digest = "sha256:" + createHash("sha256").update(data).digest("hex");
  const releaseBy = (id) => ({ status: 200, body: { assets: [{ digest, uploader: { id } }] } });
  let attested = { status: 200, body: { attestations: [] } };
  let release = releaseBy(41898282);
  const answer = (listed) => async (method, route) => {
    if (route.startsWith("/repos/dev/quiz/attestations/sha256:")) return attested;
    if (route === "/repos/dev/quiz/releases/tags/v2") return release;
    if (route.includes("/contents/apps/quiz.json") && listed)
      return {
        status: 200,
        body: { sha: "b", content: Buffer.from(JSON.stringify(listed)).toString("base64") }
      };
    if (route.includes("/contents/")) return { status: 404, body: {} };
    return { status: 200, body: { default_branch: "main" } };
  };
  const submit = (listed, ...more) =>
    run(["submit", "gh/dev/quiz", "--asset", "q.tpk", ...more], {
      resolver,
      github: answer(listed),
      fetchBytes: async () => data
    });
  const submitted = async (listed) => {
    const { code, text } = await submit(listed, "--dry-run");
    assert.equal(code, 0, text);
    assert.match(text, /minTizen 8\.0: from api-version/);
    return JSON.parse(text.slice(0, text.indexOf("\n}\n") + 2));
  };
  const first = await submitted();
  assert.equal(first.package, "org.example.quiz");
  assert.deepEqual(first.effects, ["machine-code"]);
  const listed = {
    ...first,
    source: { ...source, tag: "v1" },
    summary: "Curated.",
    privileges: [],
    hosts: [],
    minTizen: "7.0",
    effects: ["listens"]
  };
  const next = await submitted(listed);
  assert.equal(next.summary, "Curated.");
  assert.deepEqual(next.privileges, first.privileges);
  assert.deepEqual(next.hosts, ["*"]);
  assert.deepEqual(next.effects, ["listens", "machine-code"]);
  const renamed = await submit({ ...listed, package: "org.example.old" }, "--dry-run");
  assert.notEqual(renamed.code, 0);
  assert.match(renamed.errors, /the catalog lists org\.example\.old/);
  assert.doesNotMatch((await submit(undefined, "--dry-run")).text, /uploaded this file/);
  // a file that a person uploaded could not be listed: no pull request, and the author hears why
  release = releaseBy(7);
  const byHand = await submit();
  assert.notEqual(byHand.code, 0);
  assert.match(byHand.errors, /No workflow of the repository uploaded this file/);
  assert.match(byHand.errors, /gh release upload.*review\.md#native-apps/s);
  const tried = await submit(undefined, "--dry-run");
  assert.equal(tried.code, 0);
  assert.match(tried.text, /No workflow of the repository uploaded this file/);
  attested = { status: 200, body: { attestations: [{}] } };
  assert.doesNotMatch((await submit(undefined, "--dry-run")).text, /uploaded this file/);
  attested = release = { status: 403, body: { message: "rate limit" } };
  const unknown = await submit(undefined, "--dry-run");
  assert.match(unknown.text, /Not checked: whether a workflow uploaded this file.*review\.md#/);
});
