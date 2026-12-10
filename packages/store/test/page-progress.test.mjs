// SPDX-License-Identifier: GPL-3.0-only
// Install progress: which job a screen shows, and the button's words for it.
import assert from "node:assert/strict";
import test from "node:test";
import { jobOf, stepLabel } from "../build/page/app-progress.js";

test("the live step wins over the last state, a queued job waits in line", () => {
  const queue = [
    { entryId: "a", kind: "install", reason: "user", state: "running", step: "sign" },
    { entryId: "b", kind: "update", reason: "user", state: "queued" },
    { entryId: "d", kind: "install", reason: "user", state: "running" }
  ];
  const view = {
    status: "ready",
    api: null,
    state: { queue },
    jobs: { a: { kind: "install", step: "install" } }
  };
  assert.equal(jobOf(view, "a").step, "install");
  assert.equal(jobOf(view, "b").step, "queued");
  assert.equal(jobOf(view, "c"), undefined);
  assert.equal(jobOf(view, "d").step, "install"); // running, its step not known yet
});

test("the button names the step, with the percent while it downloads", () => {
  assert.equal(stepLabel({ kind: "install", step: "download", percent: 41.6 }), "Downloading 42 %");
  assert.equal(stepLabel({ kind: "install", step: "sign" }), "Signing for this TV");
  assert.equal(stepLabel({ kind: "install", step: "something-new" }), "Installing");
  assert.equal(stepLabel(undefined), "Waiting in line");
  // a removal is never called an install, whatever step it reports
  assert.equal(stepLabel({ kind: "remove", step: "install" }), "Removing");
});

test("the bar fills with the download, then each step", async () => {
  const { jobShare } = await import("../build/page/app-progress.js");
  assert.equal(jobShare(undefined), 0);
  assert.equal(jobShare({ kind: "install", step: "download", percent: 50 }), 0.3);
  assert.ok(
    jobShare({ kind: "install", step: "sign" }) < jobShare({ kind: "install", step: "install" })
  );
});

test("a full disk, a failed staging and too little room all say to free some space", async () => {
  const { failText } = await import("../build/page/install-problem.js");
  const { t } = await import("../build/page/i18n.js");
  for (const code of ["ENOSPC", "STAGE_FAILED", "INSTALL_STAGING_FAILED"]) {
    assert.equal(failText(code), t("fail.INSTALL_STAGING_FAILED"), code);
  }
});
