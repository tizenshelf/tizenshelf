import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { fakeDocument, until } from "./page-fake.mjs";

const require = createRequire(import.meta.url);
const preact = require("preact");
const { h } = preact;
const { render } = require("preact-render-to-string");

globalThis.document = fakeDocument();
globalThis.getComputedStyle = () => ({ paddingTop: "0", paddingBottom: "0" });
const loading = require("../build/page/loading.js");
const { Bone, Loading, RunLine, SLOW_MS, loadingCss } = loading;
const { focus } = require("../build/page/focus.js");
const { t } = require("../build/page/i18n.js");

/** A promise with its resolve and reject at hand. */
function deferred() {
  const d = {};
  d.promise = new Promise((resolve, reject) => {
    d.resolve = resolve;
    d.reject = reject;
  });
  return d;
}
const classes = (box) =>
  box.querySelectorAll(".os-ld-x")[0]
    ? box
        .querySelectorAll(".os-ld-x")[0]
        .childNodes.map((n) => n.getAttribute("class") ?? "")
        .join(" | ")
    : "";
const hasSkeleton = (box) => box.querySelectorAll(".os-ld").length > 0;
const content = (box) => box.textContent.includes("CONTENT");

test("the bones, the run line and their CSS", () => {
  assert.equal(
    render(h(Bone, { w: 36, h: 36, round: true, on: "raised", class: "x" })),
    '<i class="os-bone o r x" style="width:36px;height:36px;"></i>'
  );
  assert.equal(
    render(h(Bone, { w: "50%", h: 8 })),
    '<i class="os-bone" style="width:50%;height:8px;"></i>'
  );
  assert.equal(
    render(h(RunLine, { width: 120 })),
    '<span class="os-run" style="width:120px;"><i></i></span>'
  );
  assert.match(render(h(RunLine, { width: "100%", class: "pr" })), /class="os-run pr"/);
  // only opacity and transform move, and reduced motion stops the car
  assert.doesNotMatch(loadingCss, /@keyframes[^}]*\{[^}]*(width|left|top|height)/);
  assert.match(loadingCss, /prefers-reduced-motion/);
});

test("a fast answer never shows the skeleton; a slow one shows it, holds it, then crossfades", async () => {
  const box = globalThis.document.createElement("div");
  const draw = (busy) =>
    preact.render(
      h(Loading, { busy, skeleton: h("b", null, "BONES") }, h("p", null, "CONTENT")),
      box
    );
  // fast: the skeleton holds the room unseen, and the content takes it at once
  draw(true);
  assert.equal(classes(box), "os-ld wait");
  draw(false);
  await until(() => content(box), "the content");
  assert.equal(hasSkeleton(box), false, "never shown");

  // slow: shown after the wait, kept while the minimum runs, then faded out over the content
  draw(true);
  await until(() => classes(box) === "os-ld", "the skeleton shows");
  draw(false);
  assert.equal(content(box), false, "held for its minimum time");
  await until(() => classes(box) === "os-ld-in | os-ld out", "the crossfade");
  await until(() => !hasSkeleton(box), "the skeleton gone");
  assert.equal(classes(box), "");
  assert.ok(content(box));

  // busy again while it fades out: shown again at once
  draw(true);
  await until(() => classes(box) === "os-ld", "shown again");
  draw(false);
  await until(() => classes(box) === "os-ld-in | os-ld out", "fading out");
  draw(true);
  await until(() => classes(box) === "os-ld", "shown again while fading");
  preact.render(null, box);
});

test("an answer just before the skeleton is due leaves the content alone", async (t) => {
  const box = globalThis.document.createElement("div");
  const draw = (busy) =>
    preact.render(
      h(Loading, { busy, skeleton: h("b", null, "BONES") }, h("p", null, "CONTENT")),
      box
    );
  // the wait for the skeleton, held here: it ends when the test says so
  const real = globalThis.setTimeout;
  let due = null;
  globalThis.setTimeout = (fn, ms, ...rest) => {
    if (ms !== loading.WAIT_MS) return real(fn, ms, ...rest);
    due = fn;
    return real(() => undefined, 0);
  };
  t.after(() => {
    globalThis.setTimeout = real;
  });
  draw(true);
  await until(() => due !== null, "the wait for the skeleton started");
  // the answer is drawn, and the wait ends before that drawing's effects have stopped it
  draw(false);
  assert.equal(content(box), true);
  due();
  await new Promise((resolve) => real(resolve, 150));
  assert.equal(hasSkeleton(box), false, "no skeleton after the content");
  assert.equal(content(box), true);
});

test("Settings > Health check: named rows while it runs, then the rows; errors and slowness are said", async () => {
  const { HealthPane } = require("../build/page/screens/settings/health.js");
  const realTimeout = globalThis.setTimeout;
  // "slow" comes after SLOW_MS: here at once, so the test does not wait for it
  globalThis.setTimeout = (fn, ms, ...rest) => realTimeout(fn, ms === SLOW_MS ? 1 : ms, ...rest);
  const box = globalThis.document.createElement("div");
  const seen = (words) => box.textContent.includes(words);
  const sees = (words) => until(() => seen(words), words + " is on screen");
  try {
    let reply = deferred();
    let calls = 0;
    const refreshed = [];
    const api = {
      health: () => {
        calls += 1;
        return reply.promise;
      },
      refreshCatalog: async () => {
        refreshed.push(1);
      }
    };
    preact.render(h(HealthPane, { api }), box);
    // the skeleton names every check; slow, it says so
    await until(
      () => box.querySelectorAll(".os-ld")[0]?.getAttribute("class") === "os-ld",
      "shown"
    );
    for (const name of ["Developer Mode", "Free space", "Shared certificate copy"])
      assert.ok(seen(name));
    await sees(t("settings.health.slow"));
    globalThis.setTimeout = realTimeout;
    assert.equal(
      box.querySelectorAll(".os-btn").length,
      1,
      "only Check again: nothing to focus inside"
    );
    // pressed while it runs: that check's answer is the one wanted
    await until(() => focus.set("set-health-again"), "Check again is on screen");
    focus.select();
    assert.equal(calls, 1);
    reply.resolve([
      { id: "free-space", ok: true, code: "space-ok", args: { mb: "3174" } },
      { id: "catalog", ok: false, code: "catalog-none", fix: "refresh-catalog" }
    ]);
    await sees("1 thing to fix");
    await until(() => !box.querySelectorAll(".os-ld").length, "the skeleton gone");

    // checked again: the rows stay, the summary line runs; a failure keeps them, dated
    reply = deferred();
    assert.equal(focus.current(), "set-fix-catalog", "the rows took the focus up");
    assert.ok(focus.set("set-health-again"));
    focus.select();
    await sees(t("settings.health.checking"));
    assert.ok(seen(t("health.catalog-none")), "the last rows stay");
    reply.reject(new Error("down"));
    await sees("The check did not finish. These results are from");
    assert.ok(seen(t("health.catalog-none")));

    // the catalog's fix refreshes it, then checks again
    reply = deferred();
    await until(() => focus.set("set-fix-catalog"), "Refresh is on screen");
    focus.select();
    await until(() => refreshed.length === 1 && calls === 3, "refreshed, then checked");
    reply.resolve([{ id: "catalog", ok: true, code: "catalog-ok", args: { date: "2026-12-05" } }]);
    await sees(t("settings.health.fine"));
    preact.render(null, box);

    // the first check fails: no rows, the error says what to do
    reply = deferred();
    preact.render(h(HealthPane, { api }), box);
    await until(() => calls === 4, "the pane asked");
    reply.reject(new Error("down"));
    await sees(t("settings.health.failed"));
    await sees(t("settings.health.failedLead"));
    preact.render(null, box);

    // a newer service's answer wins over an older one's, whichever way the older one ends
    for (const end of ["resolve", "reject"]) {
      const old = deferred();
      const fresh = deferred();
      let asked = 0;
      const first = {
        health: () => {
          asked += 1;
          return old.promise;
        }
      };
      preact.render(h(HealthPane, { api: first }), box);
      await until(() => asked === 1, "the first service asked");
      preact.render(h(HealthPane, { api: { health: () => fresh.promise } }), box);
      fresh.resolve([
        { id: "certificate", ok: true, code: "cert-valid", args: { date: "2031-01-01" } }
      ]);
      await sees("2031");
      if (end === "resolve")
        old.resolve([
          { id: "certificate", ok: true, code: "cert-valid", args: { date: "2029-01-01" } }
        ]);
      else old.reject(new Error("late"));
      // the pane's own handlers ran before this one (they were added first)
      await old.promise.then(
        () => undefined,
        () => undefined
      );
      await sees("2031");
      assert.equal(seen("2029") || seen(t("settings.health.failed")), false);
      preact.render(null, box);
    }
  } finally {
    globalThis.setTimeout = realTimeout;
    preact.render(null, box);
  }
});

test("the phone page: bones like its list while the TV answers, the run line while pairing", async () => {
  const { ListBones, PairView } = require("../build/phone/views.js");
  const bones = render(h(ListBones));
  assert.equal((bones.match(/class="sk-row"/g) ?? []).length, 6);
  assert.match(bones, /class="os-bone sk-in"/);
  const box = globalThis.document.createElement("div");
  const draw = (busy) => preact.render(h(PairView, { error: null, busy, onPair() {} }), box);
  draw(true);
  assert.equal(box.querySelectorAll(".os-run").length, 0, "not in the first moment");
  await until(() => box.querySelectorAll(".os-run").length === 1, "the run line");
  draw(false);
  await until(() => box.querySelectorAll(".os-run").length === 0, "gone once paired");
  preact.render(null, box);
});
