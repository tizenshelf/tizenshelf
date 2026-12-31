import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { isDeepStrictEqual } from "node:util";
import test from "node:test";
import { fakeDocument, fakeIo, until } from "./page-fake.mjs";

const require = createRequire(import.meta.url);
const model = require("../build/page/testing-model.js");
const { searchEntries } = require("../build/page/search-model.js");

// ---- what the list says, in the page's own words ----

const card = (extra = {}) => ({
  findings: 0,
  kinds: {},
  clamav: "clean",
  osv: "clean",
  yara: "no new match",
  emulator: "clean",
  emulatorKinds: {},
  virustotal: { malicious: 0, suspicious: 0 },
  reasons: [],
  ...extra
});
const row = (pull, extra = {}) => ({
  pull,
  title: "feat(catalog): add app-" + pull,
  author: "someone",
  opened: "2026-12-01T10:00:00Z",
  draft: false,
  commit: "c" + pull,
  change: "new",
  card: card(),
  app: {
    id: "app-" + pull,
    name: "App " + pull,
    summary: "What app " + pull + " does",
    author: "Maker",
    category: "video",
    kind: "wgt",
    version: "1.0.0",
    size: 1048576,
    minTizen: "3.0"
  },
  picture: null,
  blocked: null,
  entryId: "try_" + pull,
  ...extra
});
const answer = (rows, extra = {}) => ({
  on: true,
  list: { state: "ok", made: "2026-12-01T17:00:00Z", checked: "2026-12-01T17:30:00Z", left: 0 },
  rows,
  pictures: [],
  apps: [],
  computer: { open: false, ended: false, ask: null, known: [] },
  log: [],
  ...extra
});
const onTv = (entryId, extra = {}) => ({
  entryId,
  packageId: "TsTrial001",
  version: "1.0.0",
  counter: 1,
  status: "installed",
  policy: "manual",
  installedAt: "2026-12-01T17:58:00Z",
  updateVersion: null,
  dev: true,
  ...extra
});
const keysOf = (extra) => model.findingsOf(card(extra)).map((f) => f.key);

test("what the check found is said, the weightiest first, and nothing it said is left out", () => {
  assert.deepEqual(keysOf({}), []);
  assert.deepEqual(keysOf({ kinds: { websocket: 3 } }), [], "a live connection alone is no line");
  const hosts =
    "The dynamic run reached hosts whose domains observedHosts does not list: a.example, b.example.";
  const all = { kinds: { eval: 2, "child-process": 1, "remote-script": 1 }, reasons: [hosts] };
  assert.deepEqual(model.findingsOf(card(all)), [
    { key: "remote" },
    { key: "child" },
    { key: "hosts", n: 2 },
    { key: "makes" }
  ]);
  assert.deepEqual(model.unnamedHosts(card(all)), ["a.example", "b.example"]);
  // words the store does not know never get the tick
  for (const odd of [
    { kinds: { "a-new-kind": 1 } },
    { emulatorKinds: { "a-new-kind": 1 } },
    { reasons: ["Something nobody has seen before."] },
    { kinds: null, findings: 4 },
    { osv: "1 known" },
    { virustotal: { malicious: 0, suspicious: 1 } }
  ])
    assert.deepEqual(keysOf(odd), ["other"], JSON.stringify(odd));
  assert.equal(model.isGrave(card({ kinds: { loopback: 1 } })), false);
  assert.equal(model.isGrave(card({ emulator: "did not run" })), true);
});

test("the choices and the next app", () => {
  const state = {
    apps: [
      onTv("try_3", { trial: { id: "app-3", pull: 3, author: "x", sha256: "a" } }),
      onTv("dev-mine", { name: "Mine" }),
      onTv("app-9", { dev: undefined })
    ],
    settings: {}
  };
  const rows = [
    row(5),
    row(4, { refused: { code: "TRIAL_BLOCKED" } }),
    row(3, { card: card({ kinds: { eval: 1 } }) })
  ];
  const lists = model.listsOf(state, answer(rows), 4, { "app-9": "2026-12-02" }, Date.now());
  const ids = (choice) => model.appsOf(lists, choice).map((a) => a.id);
  assert.deepEqual(ids("new"), ["try_5"], "newer than the last visit");
  assert.deepEqual(ids("all"), ["try_5", "try_4", "try_3"]);
  assert.deepEqual(ids("fine"), ["try_5"], "a refused one is never called fine");
  assert.deepEqual(ids("here").sort(), ["app-9", "try_3"], "also one the store took over");
  assert.deepEqual(ids("pc"), ["dev-mine"]);
  assert.deepEqual(model.choicesOf(lists, answer(rows)), ["new", "all", "fine", "here", "pc"]);
  const named = answer(rows, { list: { state: "names", made: "", checked: "", left: 0 } });
  assert.deepEqual(model.choicesOf(lists, named), ["all", "here", "pc"]);
  // Search finds each by the number of its pull request, an exact one before a longer one
  const many = model.listsOf(state, answer([row(33), row(3), row(30)]), 4, {}, Date.now());
  const found = (query) =>
    searchEntries(
      model.searchable(many).map((a) => a.entry),
      query
    ).map((e) => e.id);
  assert.deepEqual(found("3"), ["try_3", "try_30", "try_33"]);
  assert.deepEqual(found("33"), ["try_33"]);
  // round the end, past what cannot be tried and what is on the TV
  assert.equal(model.nextOf(lists.waiting, "try_4").id, "try_5");
  assert.equal(model.nextOf(lists.waiting, "try_5"), null);
});

// ---- the place, with the page's own shell and a fake service ----

const doc = fakeDocument();
globalThis.document = doc;
globalThis.window = {
  addEventListener() {},
  removeEventListener() {},
  tizen: { application: { launch() {} } }
};
globalThis.getComputedStyle = () => ({
  paddingTop: "0",
  paddingBottom: "0",
  direction: "ltr",
  fontSize: "60px"
});
const kept = {};
globalThis.localStorage = {
  getItem: (key) => kept[key] ?? null,
  setItem: (key, value) => (kept[key] = value),
  removeItem: (key) => delete kept[key]
};
const preact = require("preact");
require("../build/page/screens/index.js");
const { sharedStore } = require("../build/page/state.js");
const { focus } = require("../build/page/focus.js");
const { router } = require("../build/page/router.js");
const { Shell } = require("../build/page/shell.js");
const { followBar } = require("../build/page/rail.js");
const { t } = require("../build/page/i18n.js");
const { sha256Hex } = require("../build/page/hmac.js");
const { dayText } = require("../build/page/entry-info.js");
globalThis.requestAnimationFrame = (f) => setTimeout(f, 1);
globalThis.cancelAnimationFrame = clearTimeout;

const fake = fakeIo();
const replies = {};
const refusals = {};
const request = fake.io.request;
fake.io.request = async (method, path, token, body) => {
  const plain = await request(method, path, token, body);
  if (path in refusals) return { status: 409, body: refusals[path] };
  return path in replies ? { status: 200, body: replies[path] } : plain;
};
const words = (node) => (node.nodeType === 3 ? node.data : node.childNodes.map(words).join(""));
const sees = (text) =>
  until(
    () =>
      words(doc.body)
        .replace(/\u200b/g, "")
        .includes(text),
    text + " is on screen"
  );
const press = async (id) => {
  await until(() => focus.set(id), id + " is on screen");
  focus.select();
};
const posted = (path, body) =>
  until(
    () =>
      fake.log.requests.some(
        (r) => r[0] === "POST" && r[1] === path && isDeepStrictEqual(r[3], body)
      ),
    path + " " + JSON.stringify(body) + " was asked for"
  );
const told = (type = "testing") => {
  fake.events().handler({ type, data: { what: "list" } });
};
const set = (apps, testing) => {
  fake.state.apps = apps;
  replies["/testing"] = testing;
  told("catalog");
  told();
};

test("Testing on screen: off, on, a page, a stranger's words, a refusal, a computer", async (at) => {
  Object.assign(fake.state, {
    catalog: { entries: [], fetchedAt: "", expires: "", stale: false },
    settings: { language: "en", firstRunDone: true, testing: false },
    phone: { url: "http://192.0.2.7:2792/381504/", code: "K7F2", paired: 0 }
  });
  const nasty = '<img src=x onerror="alert(1)">';
  const rows = [
    row(8, {
      app: { ...row(8).app, name: nasty, summary: "<b>bold</b>" },
      card: card({ kinds: { "remote-script": 1 }, reasons: ["<script>1</script>"] })
    }),
    row(7)
  ];
  replies["/testing"] = answer(rows);
  replies["/testing/open"] = { id: "try_8" };
  const store = sharedStore(fake.io);
  const root = doc.body.appendChild(doc.createElement("div"));
  preact.render(preact.h(Shell, {}), root);
  const unfollow = followBar(focus);
  at.after(() => {
    unfollow();
    preact.render(null, root);
    store.stop();
  });
  await until(() => focus.set("rail-settings"), "the bar is on screen");
  assert.equal(focus.set("rail-testing"), false, "no tab while it is off");

  // Settings turns it on, with the warning at that moment only
  router.go("settings", { pane: "dev" });
  await press("set-dev-testing");
  await posted("/settings", { testing: true });
  fake.state.settings = { ...fake.state.settings, testing: true };
  told("catalog");
  await sees(t("settings.dev.warn"));

  // the list, the names as plain text
  const plate = root.querySelector(".os-nav").querySelector(".pl-f");
  const stops = [];
  const setAttribute = plate.setAttribute.bind(plate);
  plate.setAttribute = (name, value) => {
    if (name === "data-at") stops.push(value);
    setAttribute(name, value);
  };
  // (its tab opens it once the focus has rested there)
  await until(() => focus.set("rail-testing"), "the tab is in the bar");
  await posted("/testing/refresh", undefined);
  assert.deepEqual(stops, ["f-rail-testing"], "the plate goes to the tab, and nowhere on the way");
  await until(() => focus.set("tg-t-try_8"), "the first tile is on screen");
  await sees(nasty);
  await sees("Loads code from the internet");
  await until(() => kept["tizenshelf.testingSeen"] === "8", "the visit is remembered");

  // apps come in before the focused one: the page goes along, at once
  const page = () => root.querySelector(".tg").style;
  focus.set("tg-t-try_7");
  assert.ok(!page().transform);
  const glides = [];
  Object.defineProperty(page(), "transition", {
    set: (value) => {
      if (value) glides.push(value);
    }
  });
  const more = Array.from({ length: 12 }, (_, i) => row(30 - i));
  set([], answer([...more, ...rows]));
  await until(() => page().transform, "the page moved to the tile's new row");
  assert.equal(focus.current(), "tg-t-try_7");
  assert.deepEqual(glides, ["none"], "without a glide");
  set([], answer(rows));
  await until(() => !page().transform, "and back");

  // Up before the tile's app was shown: the frame still ends at the app that the focus left
  focus.set("tg-t-try_7");
  focus.set("tg-c-all");
  await until(() => words(root.querySelector(".tg-w")).includes("App 7"), "App 7 is shown");

  // left at App 7: its tab opens the place at the first app again
  focus.set("rail-my-apps");
  await until(() => router.current().name === "my-apps", "another screen is open");
  focus.set("rail-testing");
  await until(() => router.current().name === "testing", "its tab opened it");
  await until(() => words(root.querySelector(".tg-w")).includes(nasty), "the first app is shown");
  await until(() => focus.set("tg-t-try_7"), "its tile is there");
  focus.set("tg-c-all");
  await until(() => words(root.querySelector(".tg-w")).includes("App 7"), "App 7 is shown again");

  // Search from here: only what is in Testing; Back goes to the app found, its letters, and here
  await press("tg-search");
  await until(() => router.current().name === "find", "Search of Testing is open");
  await press("kb-a");
  await press("kb-p");
  await until(() => !focus.set("hit-try_8") && focus.set("hit-try_7"), "App 7 alone is found");
  await press("hit-try_7");
  await posted("/testing/open", { pull: 7 });
  // it has no icon: the store keeps its letters, for the TV's own list
  fake.state.previews = [{ id: "try_7", name: "App 7", kind: "tizenbrew-app", hosts: [] }];
  told("catalog");
  const letters = "/icon/" + sha256Hex("app-7\nA7") + ".tile1.png";
  await until(() => fake.log.requests.some((r) => r[1] === letters), "its letters are kept");
  fake.state.previews = [];
  router.back();
  await until(() => focus.current() === "hit-try_7", "the app found has the focus again");
  router.back();
  router.back();
  await until(() => focus.current() === "tg-search", "the way in has the focus again");
  await press("tg-c-all");

  // its page: Try, the details with the check's own sentence, Next
  await press("tg-t-try_8");
  await posted("/testing/open", { pull: 8 });
  // (the styles of the updater's screen, `.up`, stay in the page after an update)
  assert.equal(root.querySelector(".up"), null);
  await press("tg-details");
  await sees("<script>1</script>");
  // they open in place: the same row has the focus, Down stays on it, and the buttons close them
  assert.equal(focus.current(), "tg-details");
  focus.move("down");
  assert.equal(focus.current(), "tg-details");
  router.back();
  await until(() => !root.querySelector(".tg-dv"), "Back closes the details");
  assert.equal(focus.current(), "tg-details");
  await press("tg-details");
  await until(() => root.querySelector(".tg-dv"), "open again");
  focus.set("tg-b-1");
  await until(() => !root.querySelector(".tg-dv"), "the buttons bring the page back");
  await press("tg-b-1");
  await posted("/install", { entryId: "try_8" });
  // installed, it does not open by itself: Open has the focus
  const job = (step) =>
    fake.events().handler({ type: "queue", data: { entryId: "try_8", kind: "install", step } });
  job("install");
  await sees(t("app.step.install"));
  const tried = { id: "app-8", pull: 8, author: "Maker", sha256: "b" };
  set([onTv("try_8", { name: "App 8", trial: tried })], answer(rows));
  job("done");
  await sees("OpenNext:");
  assert.equal(focus.current(), "tg-b-1");
  set([], answer(rows));
  await press("tg-b-2");
  await sees("What app 7 does");
  assert.equal(fake.log.requests.filter((r) => r[1] === "/open").length, 0);

  // the service cannot open that one: the reason, and a new try
  refusals["/testing/open"] = { code: "PULL_NOT_SCANNED", message: "" };
  router.back();
  await press("tg-t-try_7");
  await sees(t("refuse.scan"));
  delete refusals["/testing/open"];

  // on this TV: remove all asks first, and Keep changes nothing
  router.back();
  const trial = { id: "app-7", pull: 7, author: "Maker", sha256: "a" };
  set([onTv("try_7", { name: "App 7", trial })], answer(rows));
  await press("tg-c-here");
  await press("tg-all");
  await sees("Remove all 1?");
  await press("tg-b-1");
  assert.equal(
    fake.log.requests.some((r) => r[1] === "/remove"),
    false
  );
  await press("tg-all");
  await sees("Remove all 1?");
  await press("tg-b-2");
  await posted("/remove", { entryId: "try_7" });

  // approved, but the store's app of that name is somebody else's: no promise of updates
  const approved = { ...trial, answer: { what: "approved", at: "2026-12-02T10:00:00Z" } };
  set([onTv("try_7", { name: "App 7", trial: approved })], {
    ...answer([rows[0]]),
    apps: [{ entryId: "try_7", update: false, apart: "maker" }]
  });
  await press("tg-t-try_7");
  await sees(t("fail.TRIAL_OTHER_APP"));
  assert.equal(root.textContent.includes(t("testing.approvedText")), false);
  router.back();

  // closed today: the day, not the hour
  const closed = { ...trial, answer: { what: "closed", at: new Date().toISOString() } };
  set([onTv("try_7", { name: "App 7", trial: closed })], answer([rows[0]]));
  await press("tg-t-try_7");
  await sees(t("testing.closedText", { day: dayText(closed.answer.at) }));
  router.back();
  set([onTv("try_7", { name: "App 7", trial })], answer(rows));

  // a file that no try can install: not "try again in a moment"
  fake.events().handler({
    type: "queue",
    data: { entryId: "try_8", kind: "install", step: "failed", code: "PACK_INVALID" }
  });
  await press("tg-c-all");
  await press("tg-t-try_8");
  await sees(t("refuse.failedText"));
  router.back();
  await press("tg-c-here");

  // an app of a computer shows its own lines, not those of the one before it
  const line = (app, text) => ({ app, at: "2026-12-02T10:00:00Z", level: "log", text });
  const mine = [onTv("dev-mine", { name: "Mine" })];
  const log = [line("dev-other", "of the other"), line("dev-mine", "of mine")];
  set(mine, { ...answer([]), log });
  await press("tg-c-pc");
  await press("tg-t-dev-mine");
  await sees("of mine");
  assert.equal(root.textContent.includes("of the other"), false);
  // a computer that asks meanwhile is seen, and a press that was on its way says no
  const other = { id: "c0", name: "other-pc", code: "HSTT" };
  set(mine, answer([], { computer: { open: true, ended: false, ask: other, known: [] } }));
  await sees("other-pc");
  assert.equal(focus.current(), "tg-b-1");
  focus.select();
  await posted("/testing/answer", { id: "c0", allow: false });
  // ten wrong tries are said with an app there too
  set(mine, answer([], { computer: { open: true, ended: true, ask: null, known: [] } }));
  await sees(t("pc.endedText"));
  set([onTv("try_7", { name: "App 7", trial })], answer(rows));
  await press("tg-c-here");

  // the same from Settings, and every computer forgotten
  router.go("settings", { pane: "dev" });
  await press("set-dev-removeall");
  await sees("Remove all 1?");
  assert.equal(fake.log.requests.filter((r) => r[1] === "/remove").length, 1);
  await press("set-dev-removeyes");
  await until(
    () => fake.log.requests.filter((r) => r[1] === "/remove").length === 2,
    "it was removed"
  );
  // while it goes, the row says so and has nothing to press a second time
  fake.state.queue = [{ id: "r1", entryId: "try_7", kind: "remove", state: "running" }];
  set(fake.state.apps, answer(rows));
  await sees("Removing");
  assert.equal(doc.getElementById("f-set-dev-removeall"), null);
  fake.state.queue = [];
  const known = [{ id: "c1", name: "my-laptop", added: "", until: "" }];
  set(fake.state.apps, answer(rows, { computer: { open: false, ended: false, ask: null, known } }));
  await press("set-dev-forget");
  await posted("/testing/forget", undefined);
  await press("rail-testing");

  // the store took it over since: it is still here, as the store's own app
  set([onTv("app-7", { dev: undefined, trial: undefined })], answer([rows[0]]));
  await sees(t("testing.inStore"));
  // ...so Settings does not offer to remove it with the trials
  router.go("settings", { pane: "dev" });
  await sees(t("settings.dev.on"));
  assert.equal(doc.getElementById("f-set-dev-removeall"), null);
  await press("rail-testing");

  // Remove on its page asks too: Keep and Back lead back to that button. Once it is gone, OK does
  // not try it again: the focus is on the next app
  const removals = () => fake.log.requests.filter((r) => r[1] === "/remove").length;
  set([onTv("try_7", { name: "App 7", trial })], answer(rows));
  await press("tg-c-all");
  await press("tg-t-try_7");
  for (const no of [focus.select, router.back]) {
    await press("tg-b-3");
    await sees("Remove App 7 from this TV?");
    await sees(t("replace.lost"));
    assert.equal(focus.current(), "tg-b-1");
    no();
    await until(() => focus.current() === "tg-b-3", "Remove has the focus again");
  }
  assert.equal(removals(), 2);
  await press("tg-b-3");
  await sees("Remove App 7 from this TV?");
  await press("tg-b-2");
  await until(() => removals() === 3, "it was removed");
  set([], answer(rows));
  await until(() => focus.current() === "tg-b-2", "Next has the focus");
  assert.match(words(doc.getElementById("f-tg-b-1")), new RegExp(t("testing.try")));
  router.back();

  // from far down the list an app opens over it and closes, and the tiles never move: what moves
  // up is the page itself, and the tiles under the app's page (whose own words stay put)
  set([], answer(Array.from({ length: 40 }, (_, i) => row(100 + i))));
  const shift = (of) =>
    Number(/-(\d+)px/.exec(root.querySelector(of).style.transform ?? "")?.[1] ?? 0);
  await until(() => doc.getElementById("f-tg-t-try_101"), "the long list is on screen");
  const tiles = () => root.querySelectorAll(".hm-card").filter((el) => /^f-tg-t-/.test(el.id));
  await until(() => tiles().length > 12, "its third row is drawn");
  const far = tiles()[12].id.slice(2);
  focus.set(far);
  await until(() => shift(".tg") > 0, "the page has moved up");
  const down = shift(".tg");
  const seen = [];
  const watch = () => seen.push([shift(".tg"), shift(".tg-ts")]);
  focus.select();
  await until(() => watch() && root.querySelector(".tg-pg"), "its page is open");
  router.back();
  await until(() => watch() && !root.querySelector(".tg-pg"), "the list is back");
  watch();
  assert.equal(focus.current(), far);
  assert.deepEqual(
    seen.filter(([page, under]) => page + under !== down),
    []
  );
  assert.ok(seen.some(([page]) => page === 0));
  assert.equal(shift(".tg"), down);
  router.back();

  // a computer: how to begin, then the question; the way in closes with the place
  set([], answer(rows));
  await until(() => focus.set("tg-c-pc"), "the computer's place is on screen");
  await sees("tizenshelf dev");
  await sees("192.0.2.7");
  await posted("/testing/computer", { open: true });
  const ask = { id: "c1", name: "<i>pc</i>", code: "K7F2" };
  set([], answer(rows, { computer: { open: true, ended: false, ask, known: [] } }));
  await sees("<i>pc</i>");
  await press("tg-b-2");
  await posted("/testing/answer", { id: "c1", allow: true });
  set([], answer(rows, { computer: { open: true, ended: false, ask: null, known: [] } }));
  await sees(t("pc.allowed"));
  router.go("home");
  await posted("/testing/computer", { open: false });
  await posted("/testing/close", undefined);
});

test("the details of an app say all that is known, however much it is", async (at) => {
  const { TrialPage } = require("../build/page/testing-page.js");
  const { PUBLIC_PRIVILEGES } = require("@tizenshelf/core");
  const kinds =
    "obfuscation remote-script new-function child-process sdbd server loopback shared-folder background-start binary-data";
  const said = card({
    kinds: Object.fromEntries(kinds.split(" ").map((kind) => [kind, 1])),
    osv: "1 found",
    yara: "new match",
    emulatorKinds: { "cpu-hog": 1, crash: 1 },
    reasons: ["One sentence of the check.", "Another one.", "A third one."]
  });
  const findings = model.findingsOf(said).length;
  assert.ok(findings >= 14);
  const privileges = PUBLIC_PRIVILEGES.slice(0, 20);
  const state = { apps: [], settings: {}, queue: [], previews: [] };
  const app = model.listsOf(state, answer([row(5, { card: said })]), 4, {}, Date.now()).waiting[0];
  state.previews = [{ ...app.entry, privileges, hosts: ["a.example"] }];
  const root = doc.createElement("div");
  at.after(() => {
    preact.render(null, root);
  });
  const none = () => undefined;
  const page = {
    ...{ app, view: { state, jobs: {}, api: null }, testing: null, next: null, refused: null },
    ...{ onNext: none, onRemove: none, onDetails: none, onShot: none, onBack: none, onAgain: none },
    details: true
  };
  preact.render(preact.h(TrialPage, page), root);
  await until(() => root.querySelector(".tg-dv"), "the details are drawn");
  const columns = Array.from(root.querySelectorAll(".tg-l"));
  // (the findings with the check's sentences and the way back; then each list under its title)
  assert.deepEqual(
    columns.map((column) => column.childNodes.length),
    [findings + 3 + 1, 20 + 1, 1 + 1]
  );
  assert.equal(columns[1].querySelectorAll(".tg-may").length, 20, "each permission has its sign");
});
