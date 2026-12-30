import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import test from "node:test";
import { fakeDeps, tempDir, TV } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const { createEngine } = require("../build/engine/index.js");
const { initialState } = require("../build/engine/types.js");
const { renderPage, renderView, escapeHtml } = require("../build/ui/page.js");
const { stylesheet } = require("../build/ui/style.js");
const { parseAction, startUiServer, watchSignIn, whenFinished } = require("../build/ui/server.js");
const { privateTempDir, hostIpFor, findRunning, markRunning } = require("../build/wire.js");

const here = path.dirname(fileURLToPath(import.meta.url));
const NO_UPDATE = { update: null, lang: "en" };

/** What stands on the header's line: one thing, or two where the step opens on "Your TV trusts". */
const things = (html) =>
  [...html.matchAll(/data-line="([^"]*)"/g)].map((found) =>
    JSON.parse(found[1].replace(/&quot;/g, '"'))
  );
const near = (html) => {
  const [{ on, title, parts, bar }] = things(html);
  assert.equal(on, "near");
  return [title, parts.map((part) => part.text).join("."), bar];
};

const at = (step, patch = {}) => ({
  ...initialState(),
  step,
  tv: TV,
  hostIp: "192.0.2.18",
  ...patch
});

test("Done closes the app's own window; in a browser the page says the installer has finished", () => {
  const app = renderView(at("done", { restartSeen: true }), { ...NO_UPDATE, quits: true });
  assert.match(app, /<button type="button" class="btn pri" data-quit>Done<\/button>/);
  assert.doesNotMatch(app, /close this window/);
  const browser = renderView(at("done", { restartSeen: true }), NO_UPDATE);
  assert.doesNotMatch(browser, /data-quit/);
  assert.match(browser, /You can close this window\./);
});

test("every step renders its words and what stands on the line", () => {
  const find = renderView(initialState(), NO_UPDATE);
  assert.match(find, /<h1 class="hl" tabindex="-1">Looking for your TV<\/h1>/);
  assert.deepEqual(things(find), [{ on: "search" }]);
  // Nothing found yet and nothing running: the page starts the search by itself.
  assert.match(find, /data-autoscan/);

  const developer = renderView(at("developer-mode"), NO_UPDATE);
  assert.match(developer, /Turn on Developer mode/);
  assert.match(developer, /open <b>Apps<\/b>[^]*>Open Developer mode<\/button>/);
  // Before the typing the line shows where to go on the TV; never this computer's address.
  assert.deepEqual(near(developer), [null, "Apps", null]);
  // No back button: the bar says a step back exists, and Alt+Left takes it (client.ts).
  assert.match(developer, /<header class="bar" lang="en" data-can-back>/);
  assert.doesNotMatch(developer, /data-back/);

  // The TV answered: the sign-in opens on the tick, and the page shows the rest after Continue.
  const signIn = renderView(
    at("sign-in", { signInUrl: "https://account.example/start?a=1&b=2" }),
    NO_UPDATE
  );
  assert.match(signIn, /Your TV trusts this computer/);
  assert.match(signIn, /class="words sign-in on-ready"/);
  assert.match(signIn, /class="words sign-in on-work"/);
  assert.deepEqual(things(signIn), [{ on: "trusted" }, { on: "signature" }]);
  assert.match(signIn, /href="https:\/\/account\.example\/start\?a=1&amp;b=2"/);
  assert.match(signIn, /<textarea id="answer"/);
  const blocked = renderView(at("sign-in", { signInUrl: null }), NO_UPDATE);
  assert.doesNotMatch(blocked, /data-signin/);
  assert.match(blocked, /data-act="\{&quot;type&quot;:&quot;check&quot;\}">Try again/);

  const install = renderView(
    at("install", { identity: { validUntil: "2027-03-01T00:00:00Z" } }),
    NO_UPDATE
  );
  assert.match(install, /valid until <span class="nw">2027-03-01/);
  assert.match(install, /data-ack data-act="\{&quot;type&quot;:&quot;install&quot;\}">Continue/);
});

test("the last screen says what was seen, and leads back to a restart that was not", () => {
  const done = renderView(at("done", { restartSeen: true }), NO_UPDATE);
  assert.match(
    done,
    /TizenShelf is on your TV<\/h1><p class="body">Open it from <b>Apps<\/b> on the TV\./
  );
  assert.deepEqual(things(done), [{ on: "app", full: true }]);
  assert.doesNotMatch(done, /<button|Not confirmed by the TV/);
  const unseen = renderView(at("done"), { ...NO_UPDATE, quits: true });
  assert.match(unseen, /<h1[^>]*>Check one thing on the TV/);
  assert.match(unseen, /<li class="miss">[^]*Not confirmed by the TV/);
  assert.doesNotMatch(unseen, /TizenShelf is on your TV/);
  assert.match(unseen, /&quot;back&quot;\}">Back to the restart<[^]*data-quit>Done</);
});

test("a TV that has TizenShelf opens it there, and the press answers on the page", () => {
  const store = { version: "0.10.1", before: "0.10.1", old: true };
  const there = (patch = {}, extras = {}) =>
    renderView(at("there", { store, ...patch }), { ...NO_UPDATE, ...extras });
  const first = there();
  assert.match(first, /<h1[^>]*>TizenShelf is already on the TV</);
  assert.match(first, /Version 0\.10\.1\. It updates itself on the TV/);
  assert.match(
    first,
    /&quot;open-store&quot;\}">Open on the TV<[^]*set-up-again[^]*>It does not work</
  );
  // A TV that has TizenShelf is no step of the set-up.
  assert.doesNotMatch(first, /Step 1 of 5/);
  // A store built without a release says no version.
  const unreleased = there({ store: { version: "0.0.1", before: "0.0.1", old: false } });
  assert.match(unreleased, /<p class="body">Nothing has to be installed\.<\/p>/);
  assert.doesNotMatch(there({ opening: "opening" }), />Open on the TV</, "no state in a button");
  assert.match(there({ opening: "opening" }), /Opening TizenShelf on the TV/);
  const failed = there({ opening: "failed" });
  assert.match(
    failed,
    /role="status"><p class="said bad">[^]*did not open it[^]*&quot;open-store&quot;\}">Open on the TV/
  );
  const update = there({ opening: "open" }, { quits: true });
  assert.match(update, /<h1[^>]*>Update TizenShelf on the TV</);
  assert.match(update, /Open <b>My apps<\/b>, then <b>Updates<\/b>/);
  assert.match(update, /in the next days\.[^]*data-quit>Done<[^]*>It does not work</);
  assert.doesNotMatch(update, /0\.11/, "no promise of a version");
  // Nothing to install: no words about an update.
  const current = { store: { ...store, old: false } };
  assert.match(there(current), /Nothing has to be installed/);
  const open = there({ ...current, opening: "open" }, { quits: true });
  assert.match(open, /TizenShelf is open on the TV\.[^]*data-quit>Done</);
  assert.doesNotMatch(open, /Update TizenShelf/);
  assert.deepEqual(parseAction('{"type":"open-store"}'), { type: "open-store" });
  assert.deepEqual(parseAction('{"type":"set-up-again"}'), { type: "set-up-again" });
});

test("the page of a repair offers first what deletes nothing, and says what a new key costs", () => {
  const repair = (patch = {}) => renderView(at("repair", patch), NO_UPDATE);
  const acts = (html) =>
    [...html.matchAll(/class="btn (pri|sec)" data-act="\{&quot;type&quot;:&quot;([\w-]+)/g)].map(
      (found) => found[1] + " " + found[2]
    );
  const gone = repair({ renews: true });
  assert.match(gone, /<h1[^>]*>Repair TizenShelf</);
  assert.match(gone, /asks you before it removes[^]*<b>Removing it deletes<\/b> TizenShelf/);
  assert.match(gone, /Renew the certificate first: nothing is deleted/);
  assert.deepEqual(acts(gone), ["pri renew", "sec set-up-again"]);
  // A TV that compares the certificate, not its key: Tizen 3.0.
  assert.deepEqual(acts(repair()), ["pri set-up-again"]);
  assert.doesNotMatch(repair(), /Renew/);
  // The same order where the TV wants the old copy removed.
  const other = { problem: { code: "INSTALL_REFUSED_AUTHOR", words: null } };
  const asks = (patch) => renderView(at("install", { ...other, ...patch }), NO_UPDATE);
  assert.deepEqual(acts(asks({ renews: true })), ["pri renew", "sec replace", "sec back"]);
  assert.deepEqual(acts(asks({ renews: false })), ["pri replace", "sec back"]);
  // An older installer has nothing to try again: another one has to run.
  const said = { key: "fail_newer_body", values: ["0.12.0"] };
  const newer = asks({ problem: { code: "STORE_NEWER", words: said } });
  assert.match(newer, /The TV has a newer TizenShelf[^]*Version 0\.12\.0[^]*Update the installer/);
  assert.deepEqual(acts(newer), ["pri back"]);
  assert.match(gone, />Install again</);
  // The certificate that installed it is here: nothing is lost, and there is nothing to renew.
  const kept = repair({ keeps: true });
  assert.match(kept, /settings and apps stay/);
  assert.doesNotMatch(kept, /deletes|Renew/);
  assert.deepEqual(acts(kept), ["pri set-up-again"]);
  const refused = repair({ refused: true, renews: true });
  assert.match(refused, /cannot install or update apps yet/);
  assert.deepEqual(acts(refused), ["pri point-back", "sec set-up-again"]);
  assert.doesNotMatch(gone, /Step \d of 5/);
});

test("what a new certificate deletes is said before the sign-in, and Back is the main button", () => {
  const warning = renderView(at("warning"), NO_UPDATE);
  assert.match(warning, /<h1[^>]*>Setting it up again deletes its data</);
  assert.equal(warning.match(/<li class="miss">/g).length, 2);
  assert.match(warning, /class="btn pri" data-act="\{&quot;type&quot;:&quot;back&quot;\}">Back</);
  assert.match(
    warning,
    /class="btn sec" data-ack data-act="[^"]*set-up-again[^"]*">Set it up again</
  );
  assert.match(warning, /Step 3 of 5/);
});

test("the last screen says the version the TV has, and is not ready after a renewal alone", () => {
  const done = (patch) => renderView(at("done", patch), { ...NO_UPDATE, quits: true });
  const store = { version: "0.11.0", before: "0.10.1", old: true };
  const updated = done({ store });
  assert.match(updated, /<h1[^>]*>TizenShelf is updated<[^]*Version 0\.11\.0 is on the TV/);
  assert.doesNotMatch(updated, /Restart|restarted/);
  const same = { version: "0.11.0", before: "0.11.0", old: false };
  const installed = done({ restartSeen: true, store: same });
  assert.match(installed, /<h1[^>]*>TizenShelf is on your TV</);
  const renewed = done({ restartSeen: true, identity: { validUntil: null, renewal: true } });
  assert.match(renewed, /<h1[^>]*>The certificate is renewed</);
  assert.doesNotMatch(renewed, /is on your TV/);
});

test("Developer Mode back to the TV is drawn like the Developer Mode step, with the TV's own address", () => {
  const lock = renderView(at("lock"), NO_UPDATE);
  assert.match(lock, /Point Developer mode back at the TV/);
  // Before any key, the TV's Apps, where the person goes; once the dialog's keys went, the dialog
  // as the TV reported it, the focus on the switch; the typed address once it is typed.
  const reported = (more) =>
    renderView(at("lock", { tv: { ...TV, developerIp: "192.0.2.18" }, ...more }), NO_UPDATE);
  assert.deepEqual(near(reported()), [null, "Apps", null]);
  assert.deepEqual(near(reported({ remote: "on", remoteFor: "set-up" })), [
    "Developer mode",
    "On",
    0
  ]);
  // Where to go on the TV, then the press that opens the dialog.
  assert.match(lock, /open <b>Apps<\/b>[^]*>Open Developer mode<\/button>/);
  assert.doesNotMatch(lock, /I restarted the TV|data-can-back/);
  // Typed: the address to check, the restart, and the wait for the TV.
  const typed = renderView(at("lock", { remote: "sent", remoteFor: "type" }), NO_UPDATE);
  assert.match(typed, /aria-label="127\.0\.0\.1"[^]*Restart the TV: hold the power button/);
  assert.deepEqual(near(typed), ["Host PC IP", "127.0.0.1", null]);
  assert.match(typed, /class="waiting" role="status">Waiting for the TV to have 127/);
  const notSet = (value, lockLate = null) =>
    renderView(
      at("lock", {
        problem: { code: "LOCK_NOT_SET", words: { key: "lock_hint_not_set", values: [value] } },
        lockLate
      }),
      NO_UPDATE
    );
  // What the TV started with after a restart is said; the restart stays the last act.
  const after = notSet("192.0.2.50");
  assert.match(after, /class="body" role="status">The TV has 192\.0\.2\.50 as Host/);
  assert.doesNotMatch(after, /I restarted the TV/);
});

test("a restart not seen, or a TV silent for long, is the person's to say", () => {
  const at_ = (code, lockLate) =>
    renderView(
      at("lock", {
        problem: code && { code, words: { key: "dev_waiting_restart", values: [] } },
        lockLate
      }),
      {
        ...NO_UPDATE
      }
    );
  const missed = at_(null, "restart");
  assert.match(missed, /did not see it[^]*&quot;locked&quot;\}">I restarted the TV/);
  assert.doesNotMatch(missed, /class="working"/);
  assert.match(at_("LOCK_SILENT", "unseen"), /3 minutes[^]*I restarted the TV/);
  assert.deepEqual(parseAction('{"type":"locked"}'), { type: "locked" });
});

test("after the restart only what TizenShelf on the TV says is shown", () => {
  const after = (code, lockLate = null) =>
    renderView(
      at("lock", {
        remote: "sent",
        remoteFor: "type",
        problem: code && { code, words: { key: "lock_asking", values: [] } },
        lockLate
      }),
      NO_UPDATE
    );
  const asking = after("LOCK_ASKING");
  assert.match(asking, /class="waiting"[^]*Asking TizenShelf on the TV/);
  assert.doesNotMatch(asking, /<button[^>]*data-act|a restart|Restart the TV/);
  // Only in standby: the one act left, and nothing to press.
  const standby = after("LOCK_STANDBY");
  assert.match(standby, /The TV still needs a restart<[^]*Restart the TV: hold the power button/);
  assert.equal(near(standby)[1], "127.0.0.1", "never drawn as restarted");
  assert.doesNotMatch(standby, /<button[^>]*data-act/);
  const unsaid = after("LOCK_ASKING", "unsaid");
  assert.match(unsaid, /still ask for Developer mode\?/);
  assert.match(unsaid, /locked&quot;\}">No<[^]*still-asks&quot;\}">Yes</);
  assert.deepEqual(parseAction('{"type":"still-asks"}'), { type: "still-asks" });
});

test("a TizenShelf the TV does not let install says so, with the way to the last step", () => {
  const store = { version: "0.10.1", before: "0.10.1", old: true };
  const page = renderView(at("there", { store, refused: true, opening: "open" }), NO_UPDATE);
  assert.match(page, /cannot install or update apps yet/);
  assert.match(page, /point-back&quot;\}">Finish the set-up/);
  assert.doesNotMatch(page, /My apps/);
  assert.match(renderView(at("lock", { store }), NO_UPDATE), /data-can-back/);
  assert.deepEqual(parseAction('{"type":"point-back"}'), { type: "point-back" });
});

test("the install stops while nothing is on the TV, and says so", () => {
  const sending = renderView(
    at("install", {
      busy: { key: "install_phase_send", values: [] },
      progress: { sent: 1, total: 4, share: 0.05 }
    }),
    NO_UPDATE
  );
  assert.match(sending, /&quot;cancel&quot;\}">Stop/);
  const installing = renderView(
    at("install", { busy: { key: "install_phase_install", values: [] } }),
    NO_UPDATE
  );
  assert.doesNotMatch(installing, /&quot;cancel&quot;/, "the TV does not stop once it installs");
  const stopped = renderView(
    at("install", { problem: { code: "INSTALL_CANCELLED", words: { key: "done", values: [] } } }),
    NO_UPDATE
  );
  assert.match(
    stopped,
    /<h1 class="hl" tabindex="-1">Stopped<\/h1><p class="body">Nothing was installed\. The TV is as it was\./
  );
  assert.doesNotMatch(stopped, /role="alert"/, "the person's choice, not a failure");
  assert.deepEqual(things(stopped), [{ on: "trusted" }]);
  assert.match(stopped, /&quot;install&quot;\}">Install again/);
  assert.deepEqual(parseAction('{"type":"cancel"}'), { type: "cancel" });
});

test("a step change moves the words only where motion is welcome; nothing loops", () => {
  const css = stylesheet();
  assert.match(css, /\.in \.words>\*,\.in \.content>\*\{animation:fadein [^}]*,rise /);
  const reduced = css.slice(css.indexOf("@media (prefers-reduced-motion:reduce)"));
  assert.doesNotMatch(reduced.match(/\.in \.words>\*[^{]*\{[^}]*\}/)[0], /rise/, "opacity only");
  assert.match(reduced, /\.out \.words\{transform:none;/);
  assert.doesNotMatch(css, /infinite/);
});

test("work is a line under the words, with a share only while bytes are counted", () => {
  const searching = renderView(
    { ...initialState(), busy: { key: "find_looking", values: [] } },
    NO_UPDATE
  );
  assert.match(searching, /<main lang="en" class="stage" data-step="find">/);
  assert.deepEqual(things(searching), [{ on: "search" }]);
  assert.doesNotMatch(searching, /held/, "no state inside a button");
  assert.doesNotMatch(searching, /role="progressbar"/);
  assert.doesNotMatch(searching, />Next</, "no Next before there is a TV");
  // The address can be typed while the search runs.
  assert.match(searching, /class="btn sec" data-open="address">Enter address/);

  const signing = renderView(
    at("install", { busy: { key: "install_phase_signing", values: [] } }),
    NO_UPDATE
  );
  assert.doesNotMatch(signing, /role="progressbar"/);
  assert.match(signing, /<p class="waiting" role="status">Signing<\/p>/);
  assert.deepEqual(things(signing), [{ on: "install", share: null, whole: false, failed: false }]);
  assert.doesNotMatch(signing, /on-ready/, "work under way is not interrupted by the tick");

  const sending = renderView(
    at("install", {
      busy: { key: "install_phase_send", values: [] },
      progress: { sent: 5e6, total: 1e7, share: 0.1 }
    }),
    NO_UPDATE
  );
  assert.match(
    sending,
    /aria-label="Sending to the TV, 5\.0 MB of 10\.0 MB"[^>]*aria-valuenow="10"/
  );
  assert.match(sending, /<p class="waiting" role="status">Sending to the TV<\/p>/);
  assert.equal(things(sending)[0].share, 0.1);

  // the TV installs: the number goes on, the line is not whole before the end
  const installing = renderView(
    at("install", {
      busy: { key: "install_phase_install", values: [] },
      progress: { sent: 1e7, total: 1e7, share: 0.6 }
    }),
    NO_UPDATE
  );
  assert.match(installing, /aria-label="Installing on the TV"[^>]*aria-valuenow="60"/);
  assert.deepEqual(things(installing), [
    { on: "install", share: 0.6, whole: false, failed: false }
  ]);
  assert.doesNotMatch(sending, /data-act="\{&quot;type&quot;:&quot;install/);

  const phone = renderView(
    at("developer-mode", {
      device: "phone",
      problem: { code: "HOST_IP_OTHER", words: { key: "problem_address_has", values: ["x"] } }
    }),
    NO_UPDATE
  );
  assert.match(phone, /Change it to this phone&#39;s address/);
  assert.doesNotMatch(phone, /computer/);
  assert.match(renderPage(initialState(), NO_UPDATE), /<div id="app" data-step="find">/);
});

test("a failure is stated once, then what to do, with the action that does it", () => {
  const timeout = renderView(
    at("install", { problem: { code: "SDB_TIMEOUT", words: { key: "done", values: [] } } }),
    NO_UPDATE
  );
  assert.match(timeout, /<h1 class="hl" tabindex="-1">The TV took too long to answer<\/h1>/);
  assert.match(timeout, /role="alert"[^]*bring this computer closer to the Wi-Fi router/);
  assert.equal(things(timeout)[0].failed, true);
  assert.match(timeout, /&quot;install&quot;\}">Try again/);
  assert.match(timeout, /data-can-back/, "a failed install may go back to Developer Mode");
  const unreachable = renderView(
    at("install", { problem: { code: "SDB_UNREACHABLE", words: { key: "done", values: [] } } }),
    NO_UPDATE
  );
  assert.match(unreachable, />The TV stopped answering</);
  for (const [code, title] of [
    ["HANDOFF_CONTESTED", "Someone else may have the certificate"],
    ["RENEWAL_REFUSED", "TizenShelf on the TV did not take the renewed certificate"]
  ]) {
    const lost = renderView(
      at("sign-in", {
        signInUrl: "https://account.example/start",
        problem: { code, words: { key: "done", values: [] } }
      }),
      NO_UPDATE
    );
    assert.ok(lost.includes(title), code);
    assert.match(
      lost,
      /class="btn pri" href="https:\/\/account\.example\/start"[^>]*>Sign in again/
    );
    // Samsung refused nothing.
    assert.doesNotMatch(lost, /Samsung did not give|progress is kept/);
  }
  // A code the page does not know keeps the engine's own words.
  const other = renderView(
    at("install", {
      problem: { code: "INSTALL_FAILED", words: { key: "fail_install", values: [] } }
    }),
    NO_UPDATE
  );
  assert.match(other, /TizenShelf is not on the TV yet[^]*The TV could not install TizenShelf\./);
  const wrong = renderView(
    at("developer-mode", {
      problem: {
        code: "HOST_IP_OTHER",
        words: { key: "problem_address_has", values: ["192.0.2.50"] }
      }
    }),
    NO_UPDATE
  );
  assert.match(wrong, /The TV has 192\.0\.2\.50 as Host PC IP/);
  assert.deepEqual(near(wrong), ["Host PC IP", "192.0.2.50", "wrong"]);
  // The TV can be fixed from here too: the same press as the step.
  assert.match(wrong, /data-act="[^"]*tv-set-up[^"]*"[^>]*>Open Developer mode<\/button>/);
  const restart = renderView(
    at("developer-mode", {
      remote: "sent",
      remoteFor: "type",
      problem: { code: "TV_NOT_RESTARTED", words: { key: "done", values: [] } }
    }),
    NO_UPDATE
  );
  // Nothing claims the TV has the right address: its REST answer is the one it started with.
  assert.doesNotMatch(restart, /right address/);
  assert.deepEqual(near(restart), ["Host PC IP", "192.0.2.18", null]);
});

test("a TV the search does not reach can be typed in by its address", () => {
  const none = renderView(
    {
      ...initialState(),
      hostIp: "192.0.2.18",
      problem: { code: "NO_TV", words: { key: "done", values: [] } }
    },
    NO_UPDATE
  );
  assert.match(none, /No TV found/);
  assert.match(none, /Turn the TV on, and put it on the same network as this computer\./);
  assert.match(none, /data-open="address">Enter address/);
  assert.match(none, /<form class="sheet" data-form="address"/);
  const wrong = renderView(
    {
      ...initialState(),
      problem: { code: "NO_TV_AT_ADDRESS", words: { key: "address_none", values: ["192.0.2.77"] } }
    },
    NO_UPDATE
  );
  assert.match(
    wrong,
    /aria-invalid="true"[^]*help bad"><svg[^]*<\/svg>No Samsung TV answers at 192\.0\.2\.77\./
  );
  assert.deepEqual(parseAction('{"type":"address","ip":"192.0.2.77"}'), {
    type: "address",
    ip: "192.0.2.77"
  });
  assert.deepEqual(parseAction('{"type":"back"}'), { type: "back" });
  const many = renderView(
    { ...initialState(), tvs: [TV, { ...TV, ip: "192.0.2.31", name: "Bedroom" }] },
    NO_UPDATE
  );
  assert.match(many, /Which TV\?/);
  assert.match(many, /<input type="radio" name="tv" value="192\.0\.2\.31">/);
  assert.match(many, /data-choose>Next/);
});

test("what comes from the TV or the network is escaped", () => {
  const evil = { ...TV, name: '<img src=x onerror="alert(1)">', model: "<b>" };
  const view = renderView(
    {
      ...initialState(),
      tvs: [evil],
      problem: { code: "X", words: { key: "fail_unforeseen", values: ["<script>1</script>"] } }
    },
    { update: { version: "v9<", url: "https://github.com/a/b?x=1&y=2" } }
  );
  assert.doesNotMatch(view, /<img|<script/);
  assert.match(view, /&lt;b&gt;/);
  assert.match(view, /v9&lt;/);
  assert.equal(escapeHtml("a&b"), "a&amp;b");
});

test("the app's own update is offered before an install and after it, not during it", () => {
  const extras = { update: { version: "v9", url: "https://github.com/a/b", install: "ready" } };
  for (const step of [
    "find",
    "there",
    "repair",
    "developer-mode",
    "sign-in",
    "install",
    "handoff",
    "lock",
    "done"
  ]) {
    const view = renderView({ ...initialState(), step, tv: TV, hostIp: "192.0.2.18" }, extras);
    assert.equal(view.includes("data-update"), step === "find" || step === "done", step);
  }
});

test("every colour and size comes from the tokens module", () => {
  for (const name of ["style.ts", "page.ts", "line.ts", "shelf.ts", "client.ts", "server.ts"]) {
    const source = fs.readFileSync(path.join(here, "..", "src", "ui", name), "utf8");
    assert.doesNotMatch(source, /#[0-9a-fA-F]{3,8}\b/, name + " has a colour of its own");
    assert.doesNotMatch(source, /\brgba?\(/, name + " has a colour of its own");
    assert.doesNotMatch(source, /\d\s*(px|em|rem)\b/, name + " has a size of its own");
  }
  const page = renderPage(initialState(), NO_UPDATE);
  assert.match(page, /<link rel="stylesheet" href="style.css">/);
  // The page's content policy allows no inline style: the drawing's places are classes.
  for (const state of [initialState(), at("developer-mode", { remote: "sent" }), at("done")]) {
    assert.doesNotMatch(renderView(state, NO_UPDATE), /\sstyle=/);
  }
  // The page carries the store's font as it is in the runtime package.
  const { OVERPASS_WOFF2 } = require("../build/ui/font.js");
  const font = path.join(here, "..", "..", "runtime", "fonts", "Overpass-latin.woff2");
  assert.equal(OVERPASS_WOFF2, fs.readFileSync(font).toString("base64"));
});

test("the page script is plain and sends only what the server accepts", () => {
  const { CLIENT_SCRIPT } = require("../build/ui/client.js");
  assert.doesNotThrow(() => new Function(CLIENT_SCRIPT));
  assert.equal(parseAction('{"type":"choose","ip":"192.0.2.9"}').ip, "192.0.2.9");
  assert.equal(parseAction('{"type":"choose","ip":"x; rm"}'), null);
  assert.equal(parseAction('{"type":"answer","text":5}'), null);
  assert.equal(parseAction('{"type":"drop-tables"}'), null);
  assert.equal(parseAction("not json"), null);
  assert.deepEqual(parseAction('{"type":"install","extra":1}'), { type: "install" });
  assert.deepEqual(parseAction('{"type":"tv-type-address"}'), { type: "tv-type-address" });
});

test("one page per act on the TV; what a press does is a line of its own, never in a button", () => {
  const button = (html, type) =>
    new RegExp('data-act="[^"]*' + type + '[^"]*"[^>]*>([^<]*)<').exec(html)?.[1];
  const pressed = (remote, more = {}) =>
    renderView(at("developer-mode", { remote, remoteFor: "set-up", ...more }), NO_UPDATE);
  assert.equal(
    button(renderView(at("developer-mode"), NO_UPDATE), "tv-set-up"),
    "Open Developer mode"
  );
  assert.equal(button(renderView(at("lock"), NO_UPDATE), "tv-set-up"), "Open Developer mode");
  // The way to another TV, for a set-up that was begun for the wrong one.
  assert.equal(button(renderView(at("developer-mode"), NO_UPDATE), "back"), "Back");
  assert.doesNotMatch(renderView(at("lock"), NO_UPDATE), /"type":"back"|&quot;back&quot;/);
  const elsewhere = pressed("elsewhere");
  assert.match(elsewhere, /class="said bad"[^]*Another app is open on the TV/);
  assert.equal(button(elsewhere, "tv-set-up"), "Open Developer mode");
  // Until the first check answered, no steps: a TV that trusts this device goes on.
  const checking = renderView(
    at("developer-mode", { busy: { key: "dev_checking", values: [] }, firstCheck: true }),
    NO_UPDATE
  );
  assert.match(checking, /role="status">Checking the TV</);
  assert.doesNotMatch(checking, /tv-set-up/);
  // From the press until the keys are there, the button stays as it is, disabled, and the line
  // under it says what goes on.
  for (const [remote, words] of [
    ["connecting", "Connecting to the TV"],
    ["allow", "The TV asks for permission\\. Choose <b>Allow</b>"],
    ["sending", "Pressing the keys on the TV"]
  ]) {
    const html = pressed(remote);
    assert.doesNotMatch(html, /data-act=[^>]*(tv-set-up|tv-type-address)/, remote);
    // No button while the keys go: the line in its place says what goes on.
    assert.doesNotMatch(html, /<button[^>]*>Open Developer mode/, remote);
    assert.match(html, new RegExp('</div><div class="status" role="status">[^]*' + words));
  }
  // The person says whether the dialog opened: yes types, no shows the way with the remote.
  const asked = pressed("on");
  assert.match(asked, /Is Developer mode open on the TV\?/);
  assert.equal(button(asked, "tv-type-address"), "Yes, type 192.0.2.18");
  assert.equal(button(asked, "tv-no-dialog"), "No");
  const manual = pressed("no-dialog");
  assert.match(manual, /open <b>Apps<\/b>[^]*Press[^]*<kbd>123<\/kbd>[^]*<kbd>1<\/kbd>[^]*Done/);
  assert.equal(button(manual, "tv-type-address"), "Type 192.0.2.18");
  assert.equal(button(manual, "tv-set-up"), "Open Developer mode");
  // By hand it is all of it: the address, OK and the restart.
  assert.match(manual, /<kbd>5<\/kbd>[^]*Type 192\.0\.2\.18[^]*shows this address/);
  assert.match(manual, /aria-label="192\.0\.2\.18">[^]*choose <b>OK<\/b>[^]*Restart the TV/);
  assert.doesNotMatch(manual, /Is Developer mode open/);
  // Typed: the person checks the address, large, chooses OK and restarts. Nothing says it is saved.
  const typed = pressed("sent", { remoteFor: "type" });
  assert.match(
    typed,
    /aria-label="192\.0\.2\.18">[^]*shows this address, then choose <b>OK<\/b> below it, on the left\.<\/div>/
  );
  assert.doesNotMatch(typed, /data-copy/, "the person types with the remote, not by pasting");
  // An address of more than 12 characters takes the smaller size that fits on one line.
  assert.match(typed, /class="parts" role="img"/);
  const long = at("developer-mode", {
    hostIp: "198.51.100.123",
    remote: "sent",
    remoteFor: "type"
  });
  assert.match(renderView(long, NO_UPDATE), /class="parts long" role="img"/);
  // While the keys go, the address lights part by part as each part reaches the TV.
  const typing = pressed("sending", {
    remoteFor: "type",
    typed: { focus: 1, parts: ["192", "0", "", ""] }
  });
  assert.match(typing, /class="part lit">192<[^]*class="part">0<[^]*class="part">2</);
  // The line has the boxes as the engine reports them: what is not typed yet is the TV's own.
  assert.deepEqual(near(typing), ["Host PC IP", "192.0.0.0", 1]);
  assert.deepEqual(
    things(typing)[0].parts.map((part) => part.typed),
    [true, true, false, false]
  );
  assert.doesNotMatch(typing, /Type again|Restart the TV/, "the acts come once the keys went");
  assert.match(typed, /Restart the TV[^]*>Type again<\/button>/);
  assert.doesNotMatch(typed, /saved|right address|Developer mode on</);
  assert.deepEqual(near(typed), ["Host PC IP", "192.0.2.18", null]);
  // A press that failed says so under the press, which can go again.
  assert.match(pressed("failed"), />Open Developer mode<\/button>[^]*did not answer/);
  assert.match(
    renderView(at("developer-mode", { remoteStop: "silent", remoteFor: "set-up" }), NO_UPDATE),
    />Open Developer mode<\/button>[^]*did not answer/
  );
});

function request(url, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method, headers }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () =>
        resolve({
          status: response.statusCode,
          headers: response.headers,
          text: Buffer.concat(chunks).toString()
        })
      );
    });
    req.on("error", reject);
    // A peer that never answers fails the test instead of holding the run.
    req.setTimeout(5000, () => req.destroy(new Error("no answer from " + url)));
    req.end(body);
  });
}

async function until(condition, what) {
  for (let i = 0; i < 500; i += 1) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail(what);
}

test("the server answers only its own page, host and origin, and passes actions on", async () => {
  const acted = [];
  const engine = {
    state: () => initialState(),
    act: (action) => (acted.push(action), Promise.resolve())
  };
  const ui = await startUiServer({ engine, token: "t0k3n", update: () => null });
  try {
    const port = new URL(ui.url).port;
    const page = await request(ui.url);
    assert.equal(page.status, 200);
    assert.match(page.headers["content-security-policy"], /default-src 'none'/);
    assert.match(page.text, /TizenShelf Installer/);
    assert.equal((await request(ui.url + "style.css")).status, 200);
    assert.equal(
      (await request(ui.url + "app.js")).headers["content-type"],
      "text/javascript; charset=utf-8"
    );
    assert.equal((await request(ui.url + "state")).status, 200);
    assert.equal((await request(`http://127.0.0.1:${port}/other/`)).status, 404);
    assert.equal(
      (await request(ui.url, { headers: { host: "evil.example:" + port } })).status,
      403,
      "a rebound name is refused"
    );
    const post = (body, headers = {}) =>
      request(ui.url + "act", {
        method: "POST",
        body,
        headers: { "content-type": "application/json", ...headers }
      });
    assert.equal((await post('{"type":"scan"}')).status, 202);
    assert.equal((await post('{"type":"scan"}', { origin: "http://evil.example" })).status, 403);
    assert.equal(
      (await post('{"type":"scan"}', { origin: `http://127.0.0.1:${port}` })).status,
      202
    );
    assert.equal((await post('{"type":"nope"}')).status, 400);
    assert.equal((await request(ui.url + "act", { method: "PUT" })).status, 405);
    assert.deepEqual(acted, [{ type: "scan" }, { type: "scan" }]);
    // A body past the limit is cut off: an answer of 413 or a dropped connection, never an action.
    const flood = await post("x".repeat(20000)).then(
      (answer) => answer.status,
      (error) => {
        assert.match(error.code ?? "", /ECONNRESET|EPIPE/);
        return 413;
      }
    );
    assert.equal(flood, 413);
    assert.deepEqual(acted, [{ type: "scan" }, { type: "scan" }]);
  } finally {
    await ui.close();
  }
});

test("Samsung's redirect is caught only while the sign-in waits, with the nonce, and once", async () => {
  const nonce = "ab".repeat(16);
  const acted = [];
  const listeners = new Set();
  let state = { step: "find", signInUrl: null, busy: null };
  const engine = {
    state: () => state,
    subscribe: (fn) => (listeners.add(fn), () => listeners.delete(fn)),
    act: (action) => (acted.push(action), Promise.resolve())
  };
  const move = (next) => {
    state = next;
    listeners.forEach((fn) => fn(state));
  };
  // Port 0: a port of its own, never one another run may have taken in the meantime.
  const watch = watchSignIn(engine, 0);
  try {
    assert.equal(watch.port(), null, "nothing listens before the sign-in step");
    move({
      step: "sign-in",
      busy: null,
      signInUrl: `https://account.example/?redirect_uri=http://localhost:4794/signin/callback#${nonce}`
    });
    await until(() => watch.port() !== null, "the sign-in step listens");
    let port = watch.port();
    let base = `http://127.0.0.1:${port}`;
    // Only Samsung's registered path is served, and a rebound name is refused.
    assert.equal((await request(base + "/signin/callback/x?access_token=A")).status, 404);
    assert.equal(
      (
        await request(base + "/signin/callback" + "?access_token=A", {
          headers: { host: "evil.example:" + port }
        })
      ).status,
      404
    );
    const form = (body, path = "/signin/callback", extra = {}) =>
      request(base + path, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", ...extra.headers },
        body
      });
    assert.equal(
      (await form("code=x", undefined, { headers: { host: "evil.example" } })).status,
      404
    );
    assert.equal((await form("other=1")).status, 400);
    // Without data the callback shows a page to paste into, and nothing is taken.
    assert.match((await request(base + "/signin/callback")).text, /<textarea/);
    assert.deepEqual(acted, []);
    // Any other text, as a link in another page could send, is not taken, and ends nothing.
    for (const other of [
      await request(base + "/signin/callback?x=1"),
      await request(base + "/signin/callback?access_token=T"),
      await form("code=" + encodeURIComponent('{"error":"access_denied"}'))
    ]) {
      assert.equal(other.status, 400);
      assert.match(other.text, /That is not Samsung[^]*<textarea/);
    }
    assert.deepEqual(acted, []);
    // Samsung's answer is a form post with the JSON in `code`.
    const answer = '{"access_token":"T","userId":"U"}';
    const posted = await form("code=" + encodeURIComponent(answer));
    assert.equal(posted.status, 200);
    assert.deepEqual(acted, [{ type: "answer", text: answer }]);
    acted.length = 0;
    await until(() => watch.port() === null, "closed after the answer");
    move({ step: "find", signInUrl: null, busy: null });
    move({
      step: "sign-in",
      busy: null,
      signInUrl: `https://account.example/?redirect_uri=http://localhost:4794/signin/callback#${nonce}`
    });
    await until(() => watch.port() !== null, "a new sign-in step listens again");
    port = watch.port();
    base = `http://127.0.0.1:${port}`;
    const caught = await request(base + "/signin/callback" + "?access_token=T&userId=U");
    assert.equal(caught.status, 200);
    assert.deepEqual(acted, [
      {
        type: "answer",
        text: `http://localhost:${port}/signin/callback?access_token=T&userId=U`
      }
    ]);
    await until(() => watch.port() === null, "closed after the one answer");
    // A new sign-in step listens again; leaving the step closes it.
    move({ step: "find", signInUrl: null, busy: null });
    move({ step: "sign-in", busy: null, signInUrl: `x/signin/callback#${"cd".repeat(16)}` });
    await until(() => watch.port() !== null, "the next sign-in step listens");
    assert.equal((await request(`http://127.0.0.1:${watch.port()}/`)).status, 404);
    move({ step: "install", signInUrl: null, busy: null });
    await until(() => watch.port() === null, "leaving the step closes it");
  } finally {
    await watch.close();
  }
});

test("the progress folder works when the temp folder has spaces and accents", async () => {
  const base = tempDir("tizenshelf tmp è ");
  const old = process.env.TMPDIR;
  const oldTemp = process.env.TEMP;
  process.env.TMPDIR = base;
  process.env.TEMP = base;
  try {
    const dir = privateTempDir();
    assert.ok(dir.startsWith(base));
    const deps = fakeDeps({ dir });
    const engine = createEngine(deps);
    await engine.act({ type: "scan" });
    await engine.act({ type: "choose", ip: TV.ip });
    const ui = await startUiServer({ engine, token: "abc", update: () => null });
    try {
      assert.match((await request(ui.url + "view")).text, /Your TV trusts this computer/);
    } finally {
      await ui.close();
    }
    engine.stop();
    const resumed = createEngine(deps);
    assert.equal(resumed.state().step, "developer-mode");
    assert.ok(fs.readdirSync(dir).length > 0);
    assert.equal(privateTempDir(), dir, "a second start reuses the folder");
  } finally {
    if (old === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = old;
    if (oldTemp === undefined) delete process.env.TEMP;
    else process.env.TEMP = oldTemp;
  }
});

test("this computer's address is the one on the TV's network", () => {
  const interfaces = {
    lo: [{ family: "IPv4", internal: true, address: "127.0.0.1", netmask: "255.0.0.0" }],
    docker0: [
      { family: "IPv4", internal: false, address: "198.51.100.1", netmask: "255.255.255.0" }
    ],
    wlan0: [
      { family: "IPv6", internal: false, address: "fe80::1", netmask: "ffff::" },
      { family: "IPv4", internal: false, address: "192.0.2.18", netmask: "255.255.255.0" }
    ]
  };
  assert.equal(hostIpFor("192.0.2.9", interfaces), "192.0.2.18");
  assert.equal(hostIpFor("203.0.113.5", interfaces), null);
  assert.ok(os.networkInterfaces());
});

test("a redraw keeps the nodes that did not change and changes only the rest", () => {
  const { morph } = require("../build/ui/client.js");
  const { DOMParser } = require("@xmldom/xmldom");
  const parse = (xml) => new DOMParser().parseFromString(xml, "text/xml").documentElement;
  const page = parse(
    '<div><h2>Step</h2><p class="a">old</p><div class="wait idle"><i/>.</div><b/></div>'
  );
  const [heading, text, wait] = Array.from(page.childNodes);
  const spinner = wait.firstChild;
  const next = parse(
    '<div><h2>Step</h2><p class="b">new</p><div class="wait"><i/>Busy</div></div>'
  );
  morph(page, next);
  assert.equal(page.toString(), next.toString());
  assert.equal(page.childNodes[0], heading);
  assert.equal(page.childNodes[1], text);
  assert.equal(page.childNodes[2], wait);
  assert.equal(wait.firstChild, spinner, "the spinner keeps turning");
  morph(
    page,
    parse('<div><h2>Step</h2><p class="b">new</p><div class="wait"><i/>Busy</div><ol/></div>')
  );
  assert.equal(page.lastChild.nodeName, "ol");
});

test("a TizenShelf from another certificate is answered with one button that removes and installs", () => {
  const asked = renderView(
    at("install", {
      problem: { code: "INSTALL_REFUSED_AUTHOR", words: { key: "done", values: [] } }
    }),
    NO_UPDATE
  );
  assert.match(asked, /Remove and install/);
  assert.match(asked, /only if the TV refuses to install over it\.[^]*<b>Removing it deletes<\/b>/);
  assert.doesNotMatch(asked, /role="alert"/, "a question, not a failure");
  assert.doesNotMatch(asked, /&quot;install&quot;/);
  assert.deepEqual(parseAction('{"type":"replace"}'), { type: "replace" });
});

test("a sign-in port another program holds is said, so the answer is pasted instead", async () => {
  const net = await import("node:net");
  const holder = net.createServer();
  await new Promise((resolve) => holder.listen(0, "127.0.0.1", resolve));
  const taken = holder.address().port;
  const acted = [];
  const state = {
    step: "sign-in",
    busy: null,
    signInUrl: "https://account.example/#" + "cd".repeat(16)
  };
  const engine = {
    state: () => state,
    subscribe: () => () => undefined,
    act: (action) => (acted.push(action), Promise.resolve())
  };
  const watch = watchSignIn(engine, taken);
  try {
    await until(() => acted.length > 0, "the busy port is told to the engine");
    assert.deepEqual(acted, [{ type: "sign-in-blocked" }]);
    assert.equal(watch.port(), null);
  } finally {
    await watch.close();
    holder.close();
  }
});

test("where the answer has to be pasted, Samsung's sign-in is still one press away", () => {
  for (const [code, label] of [
    ["CALLBACK_PORT_BUSY", "Sign in"],
    ["BAD_ANSWER", "Sign in again"]
  ]) {
    const page = renderView(
      at("sign-in", {
        signInUrl: "https://account.example/start",
        problem: { code, words: { key: "paste_wrong", values: [] } }
      }),
      NO_UPDATE
    );
    const links = page.match(/<a class="btn sec" href="[^"]*"[^>]*data-signin>[^<]*/g);
    assert.equal(links?.length, 1, code);
    assert.ok(links[0].includes('href="https://account.example/start"'));
    assert.ok(links[0].endsWith(">" + label), links[0]);
    assert.match(page, /<button type="submit" class="btn pri">Send/);
  }
});

test("a second start finds the installer already running and opens its page instead", async () => {
  const dir = tempDir();
  assert.equal(await findRunning(dir), null, "nothing ran here yet");
  const engine = createEngine(fakeDeps({ dir }));
  const ui = await startUiServer({ engine, token: "first", update: () => null });
  const unmark = markRunning(dir, ui.url);
  try {
    assert.equal(await findRunning(dir), ui.url);
  } finally {
    await ui.close();
    engine.stop();
  }
  // Ended without its cleanup (killed, the computer restarted): the page no longer answers.
  assert.equal(await findRunning(dir), null);
  unmark();
  assert.equal(fs.existsSync(path.join(dir, "running.json")), false);
  // Another program on a stale address is not taken for the installer.
  fs.writeFileSync(
    path.join(dir, "running.json"),
    JSON.stringify({ url: "http://127.0.0.1:9/x/" })
  );
  assert.equal(await findRunning(dir), null);
  fs.writeFileSync(path.join(dir, "running.json"), "not json");
  assert.equal(await findRunning(dir), null);
});

test("with a VPN or a second network also covering the TV's address, the closest network is the one", () => {
  const vpn = { family: "IPv4", internal: false, address: "192.0.66.2", netmask: "255.255.0.0" };
  const everything = {
    family: "IPv4",
    internal: false,
    address: "198.51.100.7",
    netmask: "0.0.0.0"
  };
  const wifi = { family: "IPv4", internal: false, address: "192.0.2.18", netmask: "255.255.255.0" };
  // The order the system lists them in does not decide.
  assert.equal(
    hostIpFor("192.0.2.9", { tun0: [everything], utun3: [vpn], wlan0: [wifi] }),
    "192.0.2.18"
  );
  assert.equal(hostIpFor("192.0.2.9", { wlan0: [wifi], tun0: [vpn] }), "192.0.2.18");
});

test("while the TV fetches its certificate, a system that asks first is told to allow it", () => {
  const waiting = at("handoff", {
    busy: { key: "handoff_waiting", values: [] }
  });
  assert.match(renderView(waiting, { update: null, firewall: true }), /allow them: the TV fetches/);
  assert.doesNotMatch(renderView(waiting, NO_UPDATE), /allow them/);
  // Once the TV did not come, a firewall may be the reason on any computer.
  const problem = { code: "HANDOFF_TIMEOUT", words: { key: "fail_handoff_never", values: [] } };
  assert.match(renderView({ ...waiting, busy: null, problem }, NO_UPDATE), /allow them/);
});

test("the installer ends after Done once its page is gone, or after a grace, and never before Done", async () => {
  const listeners = new Set();
  let state = { ...initialState(), step: "lock", tv: TV, restartSeen: true };
  const engine = {
    state: () => state,
    subscribe: (fn) => (listeners.add(fn), () => listeners.delete(fn)),
    act: () => Promise.resolve()
  };
  const move = (step) => {
    state = { ...state, step };
    listeners.forEach((fn) => fn(state));
  };
  const ui = await startUiServer({ engine, token: "end", update: () => null });
  // An open page, asking as the page does.
  const asking = setInterval(() => void fetch(ui.url + "view").catch(() => undefined), 20);
  try {
    let ended = false;
    // goneMs well above the page's 20 ms asking: a loaded machine delays a fetch by tens of ms.
    void whenFinished(engine, ui, { goneMs: 250, graceMs: 400 }).then(() => (ended = true));
    // The lock step waits as long as it takes, page or no page.
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.equal(ended, false);
    move("done");
    // A page still asking keeps it open until the grace runs out.
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.equal(ended, false);
    await until(() => ended, "the grace ends it");
    clearInterval(asking);
    // With no page at all, Done ends it once the page has been gone a moment.
    const quiet = { ended: false };
    void whenFinished(engine, ui, { goneMs: 60, graceMs: 60000 }).then(() => (quiet.ended = true));
    await until(() => quiet.ended, "no page ends it");
    // A restart that was not seen: an open page, with its way back, is not closed under the person.
    state = { ...state, restartSeen: false };
    const open = setInterval(() => void fetch(ui.url + "view").catch(() => undefined), 20);
    let closed = false;
    void whenFinished(engine, ui, { goneMs: 250, graceMs: 100 }).then(() => (closed = true));
    await new Promise((resolve) => setTimeout(resolve, 400));
    clearInterval(open);
    assert.equal(closed, false);
    await until(() => closed, "the closed page ends it");
  } finally {
    clearInterval(asking);
    await ui.close();
  }
  // The page says the work is over and the window can go.
  assert.match(
    renderView(at("done", { restartSeen: true }), NO_UPDATE),
    /You can close this window/
  );
});

test("the page speaks the system's language where the store has it, else English", () => {
  const italian = renderView(initialState(), { ...NO_UPDATE, lang: "it-IT" });
  assert.match(italian, /<main lang="it" class="stage"/);
  assert.doesNotMatch(italian, /Looking for your TV/);
  const arabic = renderView(at("developer-mode"), { ...NO_UPDATE, lang: "ar-EG" });
  assert.match(arabic, /<header class="bar" lang="ar" dir="rtl"/);
  // The device is named in the language too: no English words in its place.
  assert.doesNotMatch(arabic, /this computer|\{here\}/);
  const serbian = renderView(initialState(), { ...NO_UPDATE, lang: "sr-Latn-RS" });
  assert.match(serbian, /lang="sr-Latn"/);
  assert.match(renderView(initialState(), { ...NO_UPDATE, lang: "xx" }), /Looking for your TV/);
});
