// SPDX-License-Identifier: GPL-3.0-only
// Install progress: which job a screen shows, and the button's words for it.
import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { jobOf, jobPercent, jobRoom, stepWords, useLanded } from "../build/page/app-progress.js";
import { liveJob } from "../build/page/state.js";
import { fakeDocument } from "./page-fake.mjs";

const preact = createRequire(import.meta.url)("preact");
const doc = fakeDocument();

test("the live step wins over the last state, a queued job waits in line", () => {
  const queue = [
    { entryId: "a", kind: "install", reason: "user", state: "running", step: "sign" },
    { entryId: "b", kind: "update", reason: "user", state: "queued" },
    { entryId: "d", kind: "install", reason: "user", state: "running" }
  ];
  const view = {
    status: "ready",
    api: null,
    state: { queue, apps: [] },
    jobs: { a: { kind: "install", step: "install" } }
  };
  assert.equal(jobOf(view, "a").step, "install");
  assert.equal(jobOf(view, "b").step, "queued");
  assert.equal(jobOf(view, "c"), undefined);
  // running, its step not known yet: no step is claimed, also when the last event said queued
  assert.equal(jobOf(view, "d").step, "ready");
  view.jobs.d = { kind: "install", step: "queued" };
  assert.equal(jobOf(view, "d").step, "ready");
  // the TV took it before the service started anew
  view.state.apps = [{ entryId: "e", status: "installing", version: "1.0" }];
  assert.equal(jobOf(view, "e").kind, "update");
  assert.equal(jobOf(view, "e").step, "install");
});

test("the line names the step, with the percent once the job has begun", () => {
  const says = (kind, step, percent) => {
    const job = liveJob("a", { kind, step, percent });
    return [stepWords(job), jobPercent(job)].join(" ").trim();
  };
  assert.equal(says("install", "queued"), "Waiting in line");
  assert.equal(says("install", "ready"), "Getting ready");
  assert.equal(says("install", "download", 50), "Downloading 30 %");
  assert.equal(says("install", "sign"), "Signing for this TV 60 %");
  assert.equal(says("install", "install", 40), "Installing 76 %");
  assert.equal(says("install", "something-new"), "Installing 60 %");
  assert.equal(stepWords(undefined), "Waiting in line");
  // a removal is never called an install, whatever step it reports, and nobody knows its share
  assert.equal(says("remove", "install"), "Removing");
});

test("one share for the whole job: it only rises, and is whole only with the app", () => {
  const play = (id, kind, steps) => {
    let job;
    return steps.map(([step, percent]) => {
      job = liveJob(id, { kind, step, percent }, job);
      return job;
    });
  };
  const rises = (jobs) => {
    jobs.forEach((job, i) => {
      assert.ok(job.share >= (jobs[i - 1]?.share ?? 0), job.step + " " + String(job.share));
      assert.ok(job.share < 1);
      assert.notEqual(jobPercent(job), "100 %");
      // the large picture shows the same share
      assert.equal(jobRoom(job, false, 200).cover, job.share);
    });
    return jobs.map((job) => Math.round(job.share * 100));
  };
  const tv = [0, 10, 51, 100].map((n) => ["install", n]);
  const got = [["queued"], ["download", 0], ["download", 50], ["download", 100], ["verify"]];
  assert.deepEqual(
    rises(play("a", "install", got.concat([["pack"], ["sign"]], tv))),
    [0, 0, 30, 60, 60, 60, 60, 60, 64, 80, 99]
  );
  // the TV refused it for the app that is there, which goes first; then it installs again
  rises(play("a", "update", got.concat(tv.slice(0, 3), [["remove"]], tv)));
  // tried again after a failure, it begins anew
  assert.equal(play("a", "install", got.concat([["queued"]])).pop().share, 0);
  // nothing to download: a build from a computer, and an undo
  assert.deepEqual(rises(play("dev-a", "update", [["sign"]].concat(tv))), [0, 0, 10, 51, 99]);
  assert.deepEqual(rises(play("a", "undo", [["sign"]].concat(tv))), [0, 0, 10, 51, 99]);
  assert.equal(jobRoom(undefined, false, 200).light, 1);
  assert.equal(jobRoom(undefined, true, 200).cover, 0);
});

test("a full disk, a failed staging and too little room all say to free some space", async () => {
  const { failText } = await import("../build/page/install-problem.js");
  const { t } = await import("../build/page/i18n.js");
  for (const code of ["ENOSPC", "STAGE_FAILED", "INSTALL_STAGING_FAILED"]) {
    assert.equal(failText(code), t("fail.INSTALL_STAGING_FAILED"), code);
  }
});

test("every code a failed job can carry has words, or is named here as one with none", async () => {
  const { readdirSync, readFileSync } = await import("node:fs");
  const path = await import("node:path");
  const { SAME } = await import("../build/page/fail-codes.js");
  const en = JSON.parse(readFileSync(new URL("../src/page/lang/en.json", import.meta.url), "utf8"));
  // the TV's sdbd refused the store's connection: the page's TV block and the update screen's
  // title say what to do
  const tv = ["SDB_UNREACHABLE", "SDB_CLOSED"];
  // codes no job ends with: requests, the installer's pairing, the catalog's checks, dev tools
  const notJobs = [
    "BAD_CERTIFICATE",
    // a computer that asks: the command line has the words
    "BAD_CODE",
    "BAD_METADATA",
    "BAD_PASSWORD",
    "BAD_REQUEST",
    // a cancelled job ends with no failure: the page never shows its code
    "CANCELLED",
    "CANONICAL_UNSUPPORTED",
    "CA_MISSING",
    "CERT_REQUEST_FAILED",
    "COMPUTER_BUSY",
    "COMPUTER_CLOSED",
    "COMPUTER_GONE",
    "DEV_URL_OTHER",
    "EADDRINUSE",
    "ECONNREFUSED",
    "EHOSTUNREACH",
    "ENTRY_INVALID",
    "ERR_BUFFER_TOO_LARGE",
    "EXPIRED",
    "GITHUB_UNREACHABLE",
    "GUARD_REFUSED",
    "HANDOFF_FAILED",
    "HANDOFF_INVALID",
    "IDENTITY_EXISTS",
    "IDENTITY_NOT_OURS",
    "IMPLAUSIBLE",
    "INTERNAL",
    "KEYS_NEEDED",
    // a file that did not change since the last fetch
    "NOT_MODIFIED",
    // a phone's request, which starts no job
    "NOT_AGREED",
    "NOT_PAIRED",
    "NOT_STOPPED",
    "PULL_NOT_ENTRY",
    "PULL_NOT_SCANNED",
    // the installer's key presses on the TV: its own lines say what happened
    "REMOTE_ADDRESS",
    "REMOTE_CLOSED",
    "REMOTE_DENIED",
    // a repack is the store's own upkeep: its jobs and failures never reach the page
    "REPACK_STALE",
    "REVOCATIONS_INVALID",
    "ROLLBACK",
    "TOO_FAST",
    "TOO_MANY",
    "UNSUPPORTED_IDENTITY_FORMAT",
    "WS_CONNECT",
    "WS_HANDSHAKE",
    "WS_PROTOCOL",
    "WS_TIMEOUT",
    "WS_TOO_LARGE"
  ];
  // a job can end with these, but there is nothing to do except try again: the generic notice
  const nothingToDo = [
    "CONFIG_INVALID",
    "IMAGE_INVALID",
    "INSTALL_FAILED",
    "LAUNCH_FAILED",
    "MODULE_INVALID",
    "MODULE_SPEC_INVALID",
    "NOT_INSTALLED",
    "PACK_INVALID",
    "SDB_BAD_ARGUMENT",
    "SDB_PULL_FAILED",
    "SDB_PULL_TOO_BIG",
    "SELF_UPDATE_INVALID",
    "SELF_UPDATE_NOT_NEWER",
    "TAR_INVALID",
    "TAR_TOO_LARGE",
    "UNDO_EXPIRED",
    "UNINSTALL_FAILED",
    "UNKNOWN_ENTRY",
    "UNSUPPORTED",
    "UNSUPPORTED_ZIP",
    "VERSION_INVALID"
  ];
  // every code on a line of the service's code that makes a coded error or sets a code
  const codes = new Set();
  const read = (dir) => {
    for (const name of readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, name.name);
      if (name.isDirectory()) read(file);
      else if (file.endsWith(".ts") && !file.endsWith(".d.ts"))
        for (const line of readFileSync(file, "utf8").split("\n"))
          if (/codedError|\bcode\b/.test(line))
            for (const m of line.matchAll(/"([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*)"/g)) codes.add(m[1]);
    }
  };
  for (const dir of ["../../core/src", "../src/service"])
    read(path.join(path.dirname(new URL(import.meta.url).pathname), dir));
  assert.ok(codes.has("VERSION_EXHAUSTED") && codes.has("SDB_PUSH_FAILED"), "the codes were read");
  for (const code of [...codes].sort()) {
    if (tv.includes(code)) continue;
    const words = en["fail." + (SAME[code] ?? code)] !== undefined;
    const named = notJobs.includes(code) || nothingToDo.includes(code);
    assert.ok(
      words !== named,
      code + (words ? " has words, and is named as one with none" : " has no words")
    );
  }
});

test("an app has landed when the TV has another copy than before the job", () => {
  globalThis.document = doc;
  const root = doc.createElement("div");
  let landed;
  const One = (p) => {
    landed = useLanded("a", p.busy, p.counter === undefined ? null : p);
    return null;
  };
  const after = (...steps) => {
    preact.render(null, root);
    for (const [busy, counter] of steps) preact.render(preact.h(One, { busy, counter }), root);
    return landed;
  };
  assert.equal(after([false, undefined], [true, undefined], [true, 0], [false, 1]), true);
  assert.equal(after([false, 3], [true, 3], [false, 4]), true);
  // its page opened while the job ran
  assert.equal(after([true, 3], [false, 4]), true);
  // refused, stopped, or a removal that the TV did not do
  assert.equal(after([false, 3], [true, 3], [false, 3]), false);
  assert.equal(after([false, 3], [true, 3], [false, undefined]), false);
});
