import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { h, render: preactRender } = require("preact");
const { render } = require("preact-render-to-string");

const state = {
  apps: [],
  queue: [],
  catalog: null,
  settings: {
    quietStart: "23:30",
    quietEnd: "07:00",
    unreviewed: false,
    language: "en",
    earlyGroup: true
  },
  certificate: {
    validUntil: "2028-03-14T00:00:00Z",
    deviceIds: ["0123456789ABCDEF7F2A"],
    signsApps: true,
    sharedCopyPresent: true,
    present: true
  },
  health: { ok: false, problems: 1 }
};

test("quiet hours step by the hour, around midnight, from a half hour to the next full one", async () => {
  const { nextHour } = await import("../build/page/screens/settings/updates.js");
  assert.equal(nextHour("23:00", 1), "00:00");
  assert.equal(nextHour("00:00", -1), "23:00");
  assert.equal(nextHour("23:30", 1), "00:00");
  assert.equal(nextHour("23:30", -1), "23:00");
});

test("the certificate's answer says when it ends, and warns two weeks before", async () => {
  const { certificateAnswer } = await import("../build/page/screens/settings/certificate.js");
  const inDays = (n) => ({
    ...state.certificate,
    validUntil: new Date(Date.now() + n * 86400000).toISOString()
  });
  const read = (c) => {
    const { title, warn } = certificateAnswer(c);
    return [title.split(" ")[0], warn];
  };
  assert.deepEqual(read(inDays(200)), ["Valid", false]);
  assert.deepEqual(read(inDays(10)), ["Ends", true]);
  assert.deepEqual(read(inDays(-10)), ["Ended", true]);
  assert.deepEqual(read({ present: false, deviceIds: [], signsApps: false }), ["No", true]);
});

test("a TV that cannot wake the store by itself says so, and a newer one does not", async (t) => {
  const { RestartLimit } = await import("../build/page/limit.js");
  const said = (version) => {
    globalThis.window = { tizen: { systeminfo: { getCapability: () => version } } };
    return render(h(RestartLimit, {}));
  };
  const before = globalThis.window;
  t.after(() => (globalThis.window = before));
  assert.match(said("6.5"), /After the TV restarts.*Open TizenShelf once/);
  assert.equal(said("7.0"), "");
  assert.equal(said("10.0"), "");
});

test("the certificate page promises kept apps only where the TV renews a certificate", async (t) => {
  const { CertificatePane } = await import("../build/page/screens/settings/certificate.js");
  const said = (version) => {
    globalThis.window = { tizen: { systeminfo: { getCapability: () => version } } };
    return render(h(CertificatePane, { state }));
  };
  const before = globalThis.window;
  t.after(() => (globalThis.window = before));
  assert.match(said("9.0"), /Scan the code and run the installer\. Your apps stay\./);
  assert.match(said("3.0"), /Scan the code and run the installer\./);
  assert.doesNotMatch(said("3.0"), /Your apps stay/);
  assert.doesNotMatch(said(undefined), /Your apps stay/, "a TV that does not say its version");
});

test("the settings panes render their content from /state", async () => {
  await import("../build/page/screens/index.js");
  const { UpdatesPane } = await import("../build/page/screens/settings/updates.js");
  const { CertificatePane } = await import("../build/page/screens/settings/certificate.js");
  const { HealthPane } = await import("../build/page/screens/settings/health.js");
  const { AboutPane } = await import("../build/page/screens/settings/about.js");
  const { UnreviewedPane } = await import("../build/page/screens/settings/unreviewed.js");
  const updates = render(h(UpdatesPane, { state, api: null }));
  const said = updates.replace(/<[^>]*>/g, "");
  assert.match(said, /23:30/);
  assert.match(said, /07:00/);
  assert.match(updates, /Ask me/);
  const cert = render(h(CertificatePane, { state }));
  assert.match(cert, /Valid until/);
  assert.match(cert, /ID ending 7F2A/);
  assert.match(cert, /A copy is kept for other apps/);
  assert.match(cert, /<b>Renew it from your phone<\/b>/);
  assert.doesNotMatch(
    render(
      h(CertificatePane, {
        state: { ...state, certificate: { ...state.certificate, sharedCopyPresent: false } }
      })
    ),
    /A copy is kept/
  );
  const health = render(
    h(HealthPane, {
      api: null,
      rows: [
        { id: "free-space", ok: true, code: "space-ok", args: { mb: "3174" } },
        {
          id: "certificate",
          ok: false,
          code: "cert-ends",
          args: { date: "2028-03-14" },
          fix: "renew-certificate"
        },
        {
          id: "self-update",
          ok: false,
          code: "self-update",
          args: { version: "1.4.0", why: "SDB_TIMEOUT" },
          fix: "update-store"
        },
        {
          id: "handoff",
          ok: false,
          code: "handoff",
          args: { why: "The installer did not answer in time" }
        },
        { id: "brand-new", ok: false, code: "brand-new" }
      ]
    })
  );
  assert.match(health, /4 things to fix/);
  // what is fine takes one line, by its names
  assert.match(health, /<b>Fine<\/b><span class="d">Free space<\/span>/);
  // the page words the row; a certificate is renewed by the installer, so there is no button
  assert.match(health, /The certificate ends on March 14, 2028\. To renew, run the installer/);
  assert.doesNotMatch(health, /set-fix-certificate/);
  assert.match(
    health,
    /The update of TizenShelf to 1\.4\.0 did not install\..*set-fix-self-update.*Update/
  );
  // a failed handoff keeps the service's reason under the sentence
  assert.match(
    health,
    /Run the installer again if the store has none\.\nThe installer did not answer in time/
  );
  // a row this page has no words for keeps its name and no sentence
  assert.match(health, /<b>brand-new<\/b><span class="d"><\/span>/);
  const own = { entryId: "tizenshelf", version: "v0.5.2", widget: "0.5.2" };
  const release = render(h(AboutPane, { state: { apps: [own], release: true } }));
  assert.match(release, /TizenShelf 0\.5\.2</);
  assert.doesNotMatch(release, /Test build/);
  // a store not built from a release tag says so, so nobody takes it for one
  const test = render(h(AboutPane, { state: { apps: [{ ...own, widget: "0.0.1" }] } }));
  assert.match(test, /TizenShelf 0\.0\.1<.*Test build, not a release/);
  // the catalog's signed version and time, where to read more and where to report, each with its QR
  const day = new Date();
  day.setHours(18, 50);
  const fetched = render(
    h(AboutPane, { state: { apps: [own], catalog: { fetchedAt: day.toISOString(), version: 37 } } })
  );
  assert.match(fetched, /Version 37\. Updated today at 18:50/);
  assert.match(
    fetched,
    /tizenshelf\.github\.io\/\u200btizenshelf<.*github\.com\/\u200btizenshelf\/\u200btizenshelf\/\u200bissues</
  );
  assert.equal((fetched.match(/<svg/g) ?? []).length, 2);
  assert.match(fetched, /GPL-3\.0, free software/);
  const about = render(h(AboutPane, { state: null }));
  for (const credit of [
    "TizenBrew Installer",
    "TizenTube",
    "NuvioTVSmart",
    "reisxd",
    "NuvioMedia"
  ]) {
    assert.match(about, new RegExp(credit));
  }
  assert.match(render(h(UnreviewedPane, { state, api: null })), /Nobody has reviewed these apps/);
});

test("the certificate's date is in the page's language, also while the setting is the TV's", async () => {
  const { CertificatePane, longDate } =
    await import("../build/page/screens/settings/certificate.js");
  const auto = { ...state, settings: { ...state.settings, language: "auto" } };
  assert.match(render(h(CertificatePane, { state: auto })), /Valid until March 14, 2028/);
  // a browser that cannot format dates in that language shows the plain date
  const own = Date.prototype.toLocaleDateString;
  Date.prototype.toLocaleDateString = () => {
    throw new RangeError("Incorrect locale information provided");
  };
  try {
    assert.equal(longDate("2028-03-15T00:00:00Z", "en"), "2028-03-15");
  } finally {
    Date.prototype.toLocaleDateString = own;
  }
});

test("panes on screen: a health check with no service, actions and their failures", async () => {
  const { createRequire } = await import("node:module");
  const require = createRequire(import.meta.url);
  const preact = require("preact");
  const { fakeDocument, settle, until } = await import("./page-fake.mjs");
  const { focus } = require("../build/page/focus.js");
  const { extras } = require("../build/page/components/settings-extras.js");
  const { t } = require("../build/page/i18n.js");
  const { HealthPane } = require("../build/page/screens/settings/health.js");
  const { LanguagePane, languageName } = require("../build/page/screens/settings/language.js");
  const { UpdatesPane } = require("../build/page/screens/settings/updates.js");
  const { CertificatePane } = require("../build/page/screens/settings/certificate.js");
  globalThis.document = fakeDocument();
  globalThis.getComputedStyle = () => ({ paddingTop: "0", paddingBottom: "0" });
  const saved = { ...extras };
  const show = async (vnode) => {
    const box = globalThis.document.createElement("div");
    preact.render(vnode, box);
    await settle();
    return box;
  };
  const press = async (id) => {
    await until(() => focus.set(id), id + " is on screen");
    focus.select();
    await settle();
  };
  let box;
  // The pane gets there in its own time: wait for the words (or for them to go), not for a clock.
  const seen = (words) =>
    typeof words === "string" ? box.textContent.includes(words) : words.test(box.textContent);
  const sees = (words) => until(() => seen(words), words + " is on screen");
  const lost = (words) => until(() => !seen(words), words + " is gone");
  try {
    // no service: the checks never load and Check again does nothing
    box = await show(preact.h(HealthPane, { api: null }));
    await press("set-health-again");
    await sees(t("settings.health.checking"));
    preact.render(null, box);
    box = await show(
      preact.h(HealthPane, {
        api: null,
        rows: [{ id: "catalog", ok: false, code: "catalog-none", fix: "refresh-catalog" }]
      })
    );
    await press("set-fix-catalog"); // no service to refresh with: nothing happens
    preact.render(null, box);

    // entered while it loads, at the only button there is: the answer moves the focus to the
    // pane's first one that removes nothing, or, with none above, brings the focused one back in view
    for (const [rows, at, lands] of [
      [[{ id: "shared-copy", ok: true, code: "shared" }], "", "set-health-again"],
      [
        [{ id: "catalog", ok: false, code: "catalog-none", fix: "refresh-catalog" }],
        "",
        "set-fix-catalog"
      ],
      [
        [{ id: "certificate", ok: false, code: "cert-none", fix: "renew-certificate" }],
        "",
        "set-health-again"
      ],
      [
        [{ id: "catalog", ok: false, code: "catalog-none", fix: "refresh-catalog" }],
        "set-li-health",
        "set-li-health"
      ]
    ]) {
      let answer;
      const api = { health: () => new Promise((resolve) => (answer = resolve)) };
      focus.register("set-li-health", { x: 0, y: 0, w: 1, h: 1 });
      box = await show(preact.h(HealthPane, { api }));
      await until(() => focus.set(at || "set-health-again"), "the pane is on screen");
      const told = [];
      const stop = focus.onChange((id) => told.push(id));
      // the pane asks for the checks in an effect after it is drawn: wait for the request itself
      await until(() => answer !== undefined, "the checks were asked for");
      answer(rows);
      await sees(/Checked at/);
      await settle();
      assert.equal(focus.current(), lands);
      assert.equal(told.includes(lands), !at, "the page scrolls to it");
      stop();
      preact.render(null, box);
      focus.unregister("set-li-health");
    }

    // Refresh on the catalog row downloads the catalog, then checks again and says how it went,
    // also when the download failed
    const staleRow = {
      id: "catalog",
      ok: false,
      code: "catalog-stale",
      args: { date: "2026-12-11" },
      fix: "refresh-catalog"
    };
    const asked = [];
    const failing = {
      health: async () => (asked.push("health"), [staleRow]),
      refreshCatalog: () => (asked.push("refresh"), new Promise((done) => setTimeout(done, 100)))
    };
    box = await show(preact.h(HealthPane, { api: failing }));
    await sees(/Checked at/);
    await press("set-fix-catalog");
    await sees(t("home.refreshing"));
    await sees(/could not be refreshed/);
    assert.deepEqual(asked, ["health", "refresh", "health"]);
    assert.equal(focus.current(), "set-fix-catalog", "the focus stayed on the button");
    preact.render(null, box);

    // the network and the space come back by themselves: the page asks on, without a press
    const timer = globalThis.setInterval;
    let tick;
    globalThis.setInterval = (run) => ((tick = run), 0);
    const low = { id: "free-space", ok: false, code: "space-low", args: { mb: "12" } };
    const ends = { id: "certificate", ok: false, code: "cert-ends", args: { date: "2026-12-31" } };
    let rows = [low, staleRow, ends];
    let downloads = 0;
    const healing = {
      health: async () => rows,
      retryCatalog: async () => {
        downloads += 1;
        if (downloads === 2) rows = [{ id: "free-space", ok: true, code: "space-ok" }, ends];
      }
    };
    focus.register("set-li-health", { x: 0, y: 0, w: 1, h: 1 });
    box = await show(preact.h(HealthPane, { api: healing }));
    await sees(/3 things to fix/);
    await until(() => focus.set("set-fix-catalog"), "Refresh is on screen");
    tick();
    await settle();
    assert.ok(seen(/3 things to fix/), "nothing says that it asks");
    assert.ok(!seen(t("settings.health.checking")));
    tick();
    await settle();
    tick();
    await sees(/1 thing to fix/);
    assert.equal(downloads, 2);
    assert.equal(focus.current(), "set-health-again", "the button under the focus went");
    // (only the certificate is left, which the installer renews)
    tick = undefined;
    preact.render(null, box);
    box = await show(preact.h(HealthPane, { api: healing }));
    await sees(/1 thing to fix/);
    assert.equal(tick, undefined, "nothing to wait for");
    preact.render(null, box);
    focus.unregister("set-li-health");
    globalThis.setInterval = timer;

    // removing the shared copy says what it stops, and needs a second press
    let removed = 0;
    extras.removeSharedCopy = async () => {
      removed += 1;
    };
    box = await show(preact.h(CertificatePane, { state }));
    const label = () => box.querySelector('[id="f-set-cert-remove"]').textContent;
    await press("set-cert-remove");
    await sees(t("settings.cert.removeWarn"));
    await until(() => label() === "Remove", "the second press removes");
    assert.equal(removed, 0);
    // the focus leaves: disarmed, so the next OK only arms it again
    focus.register("away", { x: 0, y: 0, w: 1, h: 1 });
    focus.set("away");
    await until(() => label() === t("settings.cert.removeCopy"), "disarmed once the focus left");
    await press("set-cert-remove");
    assert.equal(removed, 0);
    await press("set-cert-remove");
    await until(() => removed === 1, "the copy was removed");
    delete extras.removeSharedCopy; // a page without the call: both presses do nothing
    await press("set-cert-remove");
    await press("set-cert-remove");
    assert.equal(removed, 1);
    focus.unregister("away");
    preact.render(null, box);

    // no language saved at all: the TV's language, as "auto"
    assert.equal(languageName(""), t("settings.language.tv"));
    assert.equal(languageName("sv_SE"), "English", "a language the page lacks is shown in English");
    box = await show(
      preact.h(LanguagePane, {
        state: { ...state, settings: { ...state.settings, language: "" } },
        api: null
      })
    );
    // the current one has the tick and is where the pane is entered; drawing the pane does not
    // take focus from the list
    await until(() => focus.restore("set-pane") === "set-lang-auto", "Automatic is entered");
    preact.render(null, box);

    // the saved default policy is shown
    box = await show(
      preact.h(UpdatesPane, {
        state: { ...state, settings: { ...state.settings, defaultPolicy: "auto" } },
        api: null
      })
    );
    assert.match(box.querySelector('[id="f-set-pol-auto"]').getAttribute("class"), /\bon\b/);
    const picked = [];
    extras.setDefaultPolicy = async (policy) => {
      picked.push(policy);
    };
    await press("set-pol-ask");
    await until(() => picked.length === 1, "the policy was saved");
    assert.deepEqual(picked, ["ask"]);
    preact.render(null, box);

    // an action that fails says why; one that ends with nothing to say clears the line
    box = await show(preact.h(CertificatePane, { state }));
    extras.removeSharedCopy = () => Promise.reject("offline");
    await press("set-cert-remove");
    await press("set-cert-remove");
    await sees(/offline/);
    extras.removeSharedCopy = async () => undefined;
    await press("set-cert-remove");
    await press("set-cert-remove");
    await lost(/offline/);
    preact.render(null, box);
  } finally {
    // (a drawn QR code is kept in the page's one store, which it starts)
    require("../build/page/state.js").sharedStore().stop();
    for (const key of Object.keys(extras)) delete extras[key];
    Object.assign(extras, saved);
    delete globalThis.document;
    delete globalThis.getComputedStyle;
  }
});

test("the certificate row asks to renew only a certificate there is", () => {
  const { healthText } = require("../build/page/screens/settings/health.js");
  const { t } = require("../build/page/i18n.js");
  const row = (code) => ({ id: "certificate", ok: false, code, fix: "renew-certificate" });
  assert.ok(healthText(row("cert-none")).endsWith(t("settings.cert.getHow")));
  assert.ok(!healthText(row("cert-none")).includes(t("settings.cert.renewHow")));
  assert.ok(healthText(row("cert-expired")).endsWith(t("settings.cert.renewHow")));
  assert.equal(
    healthText({ id: "catalog", ok: false, code: "clock-wrong" }),
    t("fail.CLOCK_WRONG")
  );
});

/** A choice of three options, each 100 px wide, side by side, on a page of its own. */
async function choice(t) {
  const { fakeDocument, until } = await import("./page-fake.mjs");
  const doc = fakeDocument((el) => {
    Object.defineProperties(el, {
      offsetLeft: { get: () => 100 * ["f-p-a", "f-p-b", "f-p-c"].indexOf(el.id) },
      offsetWidth: { value: 100 },
      offsetHeight: { value: 48 }
    });
  });
  globalThis.document = doc;
  const root = doc.createElement("div");
  const { Segmented } = await import("../build/page/components/settings-parts.js");
  const options = ["a", "b", "c"].map((value) => ({ value, label: value }));
  t.after(() => preactRender(null, root));
  const draw = (value) =>
    preactRender(h(Segmented, { idPrefix: "p-", options, value, onPick: () => undefined }), root);
  return { root, draw, until };
}

test("the plate of a choice comes in its place, and glides only from one option to another", async (t) => {
  const { root, draw, until } = await choice(t);
  const plate = () => root.querySelector(".pl-s").children[0].style;
  draw("b");
  assert.equal(plate().transform, "translateX(100px)");
  assert.equal(plate().transition, "none");
  draw("b");
  assert.equal(plate().transition, "none");
  draw("c");
  await until(() => plate().transform === "translateX(200px)", "the plate moves");
  assert.equal(plate().transition, "");
});

test("the dark words inside the plate stand still while it glides over the light ones", async (t) => {
  const { focus } = await import("../build/page/focus.js");
  const { focusComing } = await import("../build/page/focusable.js");
  const { root, draw, until } = await choice(t);
  draw("b");
  const row = root.children[0];
  const clip = root.querySelector(".pl-w");
  const boxes = [clip, clip.children[0], clip.children[0].children[0]];
  const by = () => boxes.map((el) => Number(/\((-?\d+)/.exec(el.style.transform)[1]));
  assert.equal(clip.getAttribute("aria-hidden"), "true");
  assert.equal(clip.textContent, "abc");
  await until(() => focus.set("p-a"), "the options are on screen");
  assert.equal(clip.style.transition, "none");
  assert.equal(row.getAttribute("data-in"), "1");
  const right = boxes[1].style.transform;
  focus.set("p-c");
  assert.equal(by()[0], 200);
  assert.equal(by()[0] + by()[1] + by()[2], 0);
  // (as wide as the one before: its box still starts anew, in step with the others)
  assert.notEqual(boxes[1].style.transform, right);
  // the screen changes under the glide, which ends at the same option: it goes on
  focusComing("p-c");
  const middle = root.querySelector(".pl-f").children[2].style;
  middle.transform = "scaleX(0.52)";
  focus.clear();
  assert.equal(middle.transform, "scaleX(0.52)");
  assert.equal(middle.transition, "");
  // the focus leaves the row: no plate, and the row can show its line again
  focusComing(null);
  focus.repeat();
  assert.equal(clip.style.opacity, "0");
  assert.equal(row.getAttribute("data-in"), "0");
});
