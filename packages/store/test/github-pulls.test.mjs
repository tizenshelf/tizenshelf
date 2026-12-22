import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { createGithubPulls } = require("../build/service/github-pulls.js");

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
  const names = createGithubPulls({ fetch: gh.fetch, now: () => new Date(now) });
  await names.refresh();
  assert.deepEqual(names.pulls()[2], {
    number: 142,
    title: "build(catalog): add lumen",
    user: "tizenshelf-bot[bot]"
  });
  now = 59000;
  await names.refresh();
  assert.equal(gh.asked.length, 1);
});

test("a pull request that is not one entry, or has no review card, shows nothing", async () => {
  const twoFiles = github({ [API + "/pulls/142/files"]: fixture("files-156.json") });
  await assert.rejects(
    createGithubPulls({ fetch: twoFiles.fetch, now: () => new Date(0) }).entryOf(142),
    {
      code: "PULL_NOT_ENTRY"
    }
  );
  const noCard = github({
    [API + "/commits/" + LUMEN_HEAD + "/status"]: fixture("status-none.json")
  });
  await assert.rejects(
    createGithubPulls({ fetch: noCard.fetch, now: () => new Date(0) }).entryOf(142),
    {
      code: "PULL_NOT_SCANNED"
    }
  );
  const offline = { fetch: () => Promise.reject(new Error("offline")), now: () => new Date(0) };
  await assert.rejects(createGithubPulls(offline).entryOf(142), { code: "GITHUB_UNREACHABLE" });
});

test("a pull request that is open has no answer yet, a merged one was approved", async () => {
  const at = "2026-12-20T10:00:00.000Z";
  const answer = (body) =>
    createGithubPulls({
      fetch: async () => Buffer.from(JSON.stringify(body)),
      now: () => new Date(0)
    }).answerTo(142);
  assert.equal(await answer({ state: "open" }), null);
  assert.deepEqual(await answer({ state: "closed", merged_at: at, closed_at: at }), {
    what: "approved",
    at
  });
});
