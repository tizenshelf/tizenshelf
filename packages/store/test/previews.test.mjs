import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { createPreviews } = require("../build/service/previews.js");

// GitHub's answers for catalog pull requests, cut down to the fields the store reads: #142 adds
// one app and has its review card, #156 changes workflows, and status-none is a commit without one.
const fixture = (name) => readFileSync(new URL("fixtures/github/" + name, import.meta.url));
const API = "https://api.github.com/repos/tizenshelf/tizenshelf-catalog";
const LUMEN_HEAD = "6f3618f62cbd18952c499cfbed8a61a15a507505";

function github(overrides = {}) {
  const answers = {
    [API + "/pulls/142"]: fixture("pull-142.json"),
    [API + "/pulls/142/files"]: fixture("files-142.json"),
    [API + "/commits/" + LUMEN_HEAD + "/status"]: fixture("status-142.json"),
    ["https://raw.githubusercontent.com/tizenshelf/tizenshelf-catalog/" +
    LUMEN_HEAD +
    "/apps/lumen.json"]: fixture("lumen.json"),
    ...overrides
  };
  const asked = [];
  const fetch = async (url) => {
    asked.push(url);
    if (url.startsWith("https://api.github.com/search/issues?")) return fixture("search.json");
    return answers[url] ?? null;
  };
  return { fetch, asked };
}

test("the waiting pull requests are listed as plain rows, fetched at most once a minute", async () => {
  const gh = github();
  let now = 0;
  const previews = createPreviews({ fetch: gh.fetch, now: () => new Date(now) });
  await previews.refreshPulls();
  assert.deepEqual(previews.pulls()[2], {
    number: 142,
    title: "build(catalog): add lumen",
    user: "tizenshelf-bot[bot]"
  });
  now = 59000;
  await previews.refreshPulls();
  assert.equal(gh.asked.length, 1);
});

test("a pull request shows the entry its review card reported on, as an unreviewed preview", async () => {
  const previews = createPreviews({ fetch: github().fetch, now: () => new Date(0) });
  const entry = await previews.fromPull(142);
  assert.equal(entry.id, "preview-lumen");
  assert.equal(entry.pull, 142);
  assert.equal(entry.badge, "community");
  assert.equal(entry.artifact.sha256.length, 64);
  assert.deepEqual(previews.list(), [entry]);
});

test("a pull request that is not one entry, or has no review card, shows nothing", async () => {
  const twoFiles = github({ [API + "/pulls/142/files"]: fixture("files-156.json") });
  await assert.rejects(
    createPreviews({ fetch: twoFiles.fetch, now: () => new Date(0) }).fromPull(142),
    {
      code: "PULL_NOT_ENTRY"
    }
  );
  const noCard = github({
    [API + "/commits/" + LUMEN_HEAD + "/status"]: fixture("status-none.json")
  });
  await assert.rejects(
    createPreviews({ fetch: noCard.fetch, now: () => new Date(0) }).fromPull(142),
    {
      code: "PULL_NOT_SCANNED"
    }
  );
  const offline = { fetch: () => Promise.reject(new Error("offline")), now: () => new Date(0) };
  await assert.rejects(createPreviews(offline).fromPull(142), { code: "GITHUB_UNREACHABLE" });
});

test("an entry file is checked as the catalog checks it, and only the last three are kept", () => {
  const previews = createPreviews({ fetch: github().fetch, now: () => new Date(0) });
  const fake = JSON.parse(fixture("fake-08.json"));
  assert.throws(
    () => previews.fromEntry({ ...fake, artifact: { ...fake.artifact, sha256: "x" } }),
    {
      code: "PREVIEW_INVALID",
      message: /artifact.sha256/
    }
  );
  for (const id of ["a-one", "a-two", "a-three", "a-four"]) previews.fromEntry({ ...fake, id });
  assert.deepEqual(
    previews.list().map((entry) => entry.id),
    ["preview-a-four", "preview-a-three", "preview-a-two"]
  );
  previews.clear();
  assert.deepEqual(previews.list(), []);
});
