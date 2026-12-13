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
    "BAD_METADATA",
    "BAD_PASSWORD",
    "BAD_REQUEST",
    "CANONICAL_UNSUPPORTED",
    "CA_MISSING",
    "CERT_REQUEST_FAILED",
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
    "PULL_NOT_ENTRY",
    "PULL_NOT_SCANNED",
    "REVOCATIONS_INVALID",
    "ROLLBACK",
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
    "JOB_RUNNING",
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

test("an install that ends shows the ready note; the store's own removal does not", async () => {
  const { createRequire } = await import("node:module");
  const { fakeDocument } = await import("./page-fake.mjs");
  const require = createRequire(import.meta.url);
  globalThis.document = fakeDocument();
  const { h, render } = require("preact");
  const { act } = require("preact/test-utils");
  const { useJustDone } = await import("../build/page/app-progress.js");
  const noteAfter = (kind) => {
    let note = null;
    const Probe = (p) => {
      note = useJustDone(p.busy ? { kind, step: "install" } : undefined, p.busy, true);
      return null;
    };
    const root = globalThis.document.createElement("div");
    act(() => render(h(Probe, { busy: true }), root));
    act(() => render(h(Probe, { busy: false }), root));
    act(() => render(h(Probe, { busy: false }), root));
    return note;
  };
  assert.equal(noteAfter("install"), true);
  // the store's removal ends with the store still listed: it was read as an install
  assert.equal(noteAfter("remove"), false);
});
