import assert from "node:assert/strict";
import test from "node:test";
import { failureReportUrl } from "../build/page/report-failure.js";
import { qrModules } from "../build/service/qr.js";

const FORM = "https://github.com/tizenshelf/tizenshelf/issues/new?template=tv.yml";

test("a failure report address holds each fact bounded, plain, and fits a readable code", () => {
  assert.equal(
    failureReportUrl({
      model: "QE55QN90CATXXU",
      software: "T-PTMAKUC-2140.3",
      store: "0.9.0",
      code: "INSTALL_REFUSED_CERT",
      kind: "install",
      app: "nuvio",
      version: "1.5.6"
    }),
    FORM +
      "&m=QE55QN90CATXXU&f=T-PTMAKUC-2140.3&v=0.9.0&e=INSTALL_REFUSED_CERT&s=install&a=nuvio&w=1.5.6"
  );
  // the TV's software keeps its end, where the firmware is named, and starts at a whole word
  assert.match(
    failureReportUrl({
      software: "TIZEN-TRUNK2025-PontusM-OSU-2023-HOTFIX-RELEASE_20260319.1",
      code: "E",
      kind: "install",
      app: "a"
    }),
    /&f=RELEASE_20260319\.1&/
  );
  // a fact the TV did not give is left out: the form asks for it
  assert.equal(
    failureReportUrl({ code: "SDB_TIMEOUT", kind: "update", app: "jellyfin" }),
    FORM + "&e=SDB_TIMEOUT&s=update&a=jellyfin"
  );
  // anything else is dropped, never encoded into the address, and each value is cut to its bound
  const long = "x".repeat(100);
  const odd = "<a&b=c d/%>";
  const url = failureReportUrl({
    model: long + odd,
    software: long,
    store: long,
    code: long,
    kind: odd + long,
    app: long,
    version: long
  });
  assert.equal(url.length, 242);
  assert.doesNotMatch(url.slice(FORM.length), /[^A-Za-z0-9._=&-]/);
  const values = Object.fromEntries(
    url
      .slice(FORM.length + 1)
      .split("&")
      .map((p) => p.split("="))
  );
  assert.deepEqual(
    Object.keys(values).map((k) => values[k].length),
    [16, 24, 16, 32, 10, 40, 16]
  );
  assert.equal(values.s, "abcdxxxxxx");
  // the longest address is a code of version 11 at most
  assert.ok((qrModules(url).length - 17) / 4 <= 11);
});

test("while a failure shows, the app page's report button reports the failure", async () => {
  const { createRequire } = await import("node:module");
  const require = createRequire(import.meta.url);
  const { h } = require("preact");
  const { render } = require("preact-render-to-string");
  const { AppParts } = await import("../build/page/app-view.js");
  const entry = {
    id: "nuvio",
    name: "Nuvio",
    summary: "s",
    category: "video",
    kind: "tizenbrew-app",
    source: { type: "github-release", repo: "a/nuvio", ownerId: 1, tag: "1.5.6", asset: "x" },
    artifact: { url: "u", sha256: "s", size: 1 },
    author: { name: "Ann", confirmed: true },
    badge: "reviewed",
    privileges: [],
    hosts: [],
    minTizen: "3.0",
    debugStart: false,
    rollout: { approvedBy: "human", mergedAt: "2026-11-28T10:00:00Z" }
  };
  const state = { apps: [], queue: [], catalog: { entries: [entry] }, settings: {} };
  const page = (failed) =>
    render(
      h(AppParts, { entry, state, store: { status: "ready", state, jobs: {}, failed, api: null } })
    );
  assert.doesNotMatch(page({}), /Report this failure/);
  assert.match(
    page({ nuvio: { kind: "install", code: "INSTALL_REFUSED_CERT" } }),
    /Report this failure/
  );
});

test("the report names a dated build as the app page does", async () => {
  const { createRequire } = await import("node:module");
  const require = createRequire(import.meta.url);
  const { h } = require("preact");
  const { render } = require("preact-render-to-string");
  const { FailureReport } = await import("../build/page/report-failure.js");
  const html = render(
    h(FailureReport, {
      entry: { id: "jellyfin", name: "Jellyfin" },
      state: { apps: [] },
      failed: { kind: "install", code: "FETCH_FAILED" },
      version: "2026-12-09-0043",
      onClose: () => undefined
    })
  );
  assert.match(html, /Install of Jellyfin Build of Dec 9/);
});
