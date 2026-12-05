import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { h } = require("preact");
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
    earlyGroup: true,
    autolaunch: false,
    busyPrefixes: []
  },
  certificate: {
    validUntil: "2028-03-14T00:00:00Z",
    deviceIds: ["0123456789ABCDEF7F2A"],
    signsApps: true,
    sharedCopyPresent: true,
    present: true,
    locked: false
  },
  health: { ok: false, problems: 1 }
};

test("quiet hours step by half an hour around midnight", async () => {
  const { shiftTime } = await import("../build/page/screens/settings/updates.js");
  assert.equal(shiftTime("23:30", 30), "00:00");
  assert.equal(shiftTime("00:00", -30), "23:30");
  assert.equal(shiftTime("07:00", 30), "07:30");
});

test("the settings panes render their content from /state", async () => {
  await import("../build/page/screens/index.js");
  const { UpdatesPane } = await import("../build/page/screens/settings/updates.js");
  const { CertificatePane } = await import("../build/page/screens/settings/certificate.js");
  const { HealthPane } = await import("../build/page/screens/settings/health.js");
  const { AboutPane } = await import("../build/page/screens/settings/about.js");
  const { UnreviewedPane } = await import("../build/page/screens/settings/unreviewed.js");
  const updates = render(h(UpdatesPane, { state, api: null }));
  assert.match(updates, /23:30/);
  assert.match(updates, /07:00/);
  assert.match(updates, /Ask me/);
  const cert = render(h(CertificatePane, { state }));
  assert.match(cert, /Valid until/);
  assert.match(cert, /ID ending 7F2A/);
  assert.match(cert, /A copy is kept for other apps/);
  assert.doesNotMatch(
    render(
      h(CertificatePane, {
        state: { ...state, certificate: { ...state.certificate, sharedCopyPresent: false } }
      })
    ),
    /can read a copy/
  );
  const health = render(
    h(HealthPane, {
      api: null,
      rows: [
        { id: "free-space", ok: true, detail: "3.1 GB free" },
        { id: "shared-copy", ok: false, detail: "Readable", fix: "renew-certificate" }
      ]
    })
  );
  assert.match(health, /1 of 2 fine/);
  assert.match(health, /Renew/);
  const own = { entryId: "tizenshelf", version: "v0.5.2", widget: "0.5.2" };
  const release = render(h(AboutPane, { state: { apps: [own], release: true } }));
  assert.match(release, /<b>0\.5\.2<\/b>/);
  assert.doesNotMatch(release, /Test build/);
  // a store not built from a release tag says so, so nobody takes it for one
  const test = render(h(AboutPane, { state: { apps: [{ ...own, widget: "0.0.1" }] } }));
  assert.match(test, /<b>0\.0\.1<\/b><em class="os-about-test">Test build, not a release<\/em>/);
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
  assert.match(render(h(UnreviewedPane, { state, api: null })), /Nobody has checked these apps/);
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
    assert.equal(longDate("2028-03-14T00:00:00Z", "en"), "2028-03-14");
  } finally {
    Date.prototype.toLocaleDateString = own;
  }
});

test("panes on screen: live reload, DevTools names, a health check with no service, optional actions and their failures", async () => {
  const { createRequire } = await import("node:module");
  const require = createRequire(import.meta.url);
  const preact = require("preact");
  const { fakeDocument, until } = await import("./page-fake.mjs");
  const { focus } = require("../build/page/focus.js");
  const { extras } = require("../build/page/components/settings-extras.js");
  const { t } = require("../build/page/i18n.js");
  const { DeveloperPane } = require("../build/page/screens/settings/developer.js");
  const { HealthPane } = require("../build/page/screens/settings/health.js");
  const { LanguagePane, languageName } = require("../build/page/screens/settings/language.js");
  const { UpdatesPane } = require("../build/page/screens/settings/updates.js");
  const { CertificatePane } = require("../build/page/screens/settings/certificate.js");
  const settle = () => new Promise((r) => setTimeout(r, 60));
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
    const dev = (apps) => ({
      ...state,
      apps,
      catalog: { entries: [{ id: "listed", name: "Listed App" }] }
    });
    const app = (entryId, extra) => ({ entryId, status: "installed", ...extra });
    extras.liveReload = async () => "watching my-mod";
    box = await show(
      preact.h(DeveloperPane, {
        state: dev([app("listed"), app("named", { name: "Own Name" }), app("bare", { dev: true })]),
        api: null
      })
    );
    await sees(/watching my-mod/);
    await sees(/Listed App.*Own Name.*bare/s);
    preact.render(null, box);
    extras.liveReload = () => Promise.reject(new Error("no watcher"));
    box = await show(preact.h(DeveloperPane, { state: dev([]), api: null }));
    await sees(t("settings.dev.reloadOff"));
    preact.render(null, box);

    // no service: the checks never load and Check again does nothing; a passing check with a fix is secondary
    box = await show(preact.h(HealthPane, { api: null }));
    await press("set-health-again");
    await sees(t("settings.health.checking"));
    preact.render(null, box);
    box = await show(
      preact.h(HealthPane, {
        api: null,
        rows: [{ id: "catalog", ok: true, detail: "Fresh", fix: "refresh-catalog" }]
      })
    );
    assert.doesNotMatch(box.querySelector(".os-btn").getAttribute("class"), /pri/);
    await press("set-fix-catalog"); // no service to refresh with: nothing happens
    preact.render(null, box);

    // removing the shared copy says what it stops, and needs a second press
    let removed = 0;
    extras.removeSharedCopy = async () => {
      removed += 1;
    };
    box = await show(
      preact.h(HealthPane, {
        api: null,
        rows: [{ id: "shared-copy", ok: false, detail: "Readable", fix: "remove-shared-copy" }]
      })
    );
    assert.match(box.textContent, new RegExp(t("settings.cert.removeCopy")));
    await press("set-fix-shared-copy");
    await sees(t("settings.cert.removeWarn"));
    await sees(t("myApps.confirmRemove"));
    assert.equal(removed, 0);
    await press("set-fix-shared-copy");
    await until(() => removed === 1, "the copy was removed");
    delete extras.removeSharedCopy; // a page without the call: both presses do nothing
    await press("set-fix-shared-copy");
    await press("set-fix-shared-copy");
    assert.equal(removed, 1);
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
    assert.match(box.querySelector('[id="f-set-lang-auto"]').getAttribute("class"), /pri/);
    preact.render(null, box);

    // the saved default policy is shown; this version cannot change it
    delete extras.setDefaultPolicy;
    box = await show(
      preact.h(UpdatesPane, {
        state: { ...state, settings: { ...state.settings, defaultPolicy: "auto" } },
        api: null
      })
    );
    assert.match(box.querySelector('[id="f-set-pol-auto"]').getAttribute("class"), /\bon\b/);
    await press("set-pol-manual");
    await sees(t("settings.unavailable"));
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
    extras.backup = async () => "Download it on your phone, passphrase: correct horse";
    await press("set-cert-backup");
    await sees(/passphrase: correct horse/);
    extras.lock = () => Promise.reject(new Error("The PIN was refused"));
    await press("set-cert-lock");
    await sees(/The PIN was refused/);
    extras.renew = () => Promise.reject("offline");
    await press("set-cert-renew");
    await sees(/offline/);
    extras.lock = async () => undefined;
    await press("set-cert-lock");
    await lost(/offline|refused/);
    preact.render(null, box);
  } finally {
    for (const key of Object.keys(extras)) delete extras[key];
    Object.assign(extras, saved);
    delete globalThis.document;
    delete globalThis.getComputedStyle;
  }
});
