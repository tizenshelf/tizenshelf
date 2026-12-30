// What a phone does on the TV's page, and what the page tells phones: the whole page on a fake
// service, with the clock moved on by hand. One page for the file, so the tests run in order.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { fakeContext, fakeDocument, fakeIo, settle, until } from "./page-fake.mjs";

const require = createRequire(import.meta.url);
const preact = require("preact");
const { h } = preact;

const doc = fakeDocument((el) => {
  if (el.localName === "canvas") el.getContext = () => fakeContext();
});
const proto = Object.getPrototypeOf(doc.body);
proto.contains = () => true;
Object.defineProperty(proto, "className", {
  get() {
    return this.getAttribute("class") ?? "";
  },
  set(value) {
    this.setAttribute("class", value);
  }
});
const listeners = [];
globalThis.document = doc;
globalThis.window = {
  addEventListener: (type, fn) => type === "keydown" && listeners.push(fn),
  removeEventListener: (type, fn) =>
    listeners.includes(fn) && listeners.splice(listeners.indexOf(fn), 1)
};
globalThis.getComputedStyle = () => ({ paddingTop: "0", paddingBottom: "0", fontSize: "60px" });
let ahead = 0;
const realNow = Date.now;
Date.now = () => realNow() + ahead;

require("../build/page/screens/index.js");
const { sharedStore } = require("../build/page/state.js");
const { focus } = require("../build/page/focus.js");
const { router } = require("../build/page/router.js");
const { installKeys } = require("../build/page/keys.js");
const { linkPhones } = require("../build/page/phone-link.js");
const { Shell } = require("../build/page/shell.js");
globalThis.requestAnimationFrame = (f) => setTimeout(f, 1);
globalThis.cancelAnimationFrame = clearTimeout;

const entry = (id, name) => ({
  id,
  name,
  summary: "Summary of " + id,
  category: "video",
  kind: "wgt",
  source: { type: "github-release", repo: "a/" + id, ownerId: 1, tag: "v1.0.0", asset: "x" },
  artifact: { url: "u", sha256: "s", size: 1024 },
  author: { name: "Ann", confirmed: true },
  badge: "reviewed",
  privileges: [],
  hosts: [],
  minTizen: "3.0",
  debugStart: false,
  rollout: { approvedBy: "human", mergedAt: "2026-11-28T10:00:00Z" }
});
const LINK = {
  url: "http://192.0.2.14:2792/381504/",
  code: "K7QF",
  paired: 0,
  device: "",
  here: [],
  known: []
};
const fake = fakeIo();
const { state, log } = fake;
Object.assign(state, {
  catalog: {
    entries: [entry("jellyfin", "Jellyfin"), entry("nuvio", "Nuvio"), entry("twellie", "Twellie")],
    fetchedAt: "",
    expires: "",
    stale: false
  },
  settings: { language: "en", firstRunDone: true, phoneInvited: true, unreviewed: false },
  certificate: { present: true, deviceIds: [], signsApps: true, validUntil: null },
  phone: LINK
});
// (a real answer to /qr: the page draws the code only once it is there)
const { request } = fake.io;
fake.io.request = async (method, path, token, body) => {
  const reply = await request(method, path, token, body);
  return path === "/qr" ? { status: 200, body: { d: "M0 0h1", n: 25 } } : reply;
};
const sent = (path) => log.requests.filter((r) => r[1] === path).map((r) => r[3]);
const last = (path) => sent(path).at(-1);
const event = (data) => fake.events().handler({ type: "phone", data });
const root = doc.body.appendChild(doc.createElement("div"));
const store = sharedStore(fake.io);
/** The service has a new state, and says so. */
async function now(patch) {
  Object.assign(state, patch);
  const reads = sent("/state").length;
  event({});
  await until(() => sent("/state").length > reads, "the page read the state");
  await settle();
}
async function key(code) {
  const e = { keyCode: code, preventDefault() {}, stopPropagation() {} };
  for (const fn of listeners.slice()) fn(e);
  doc.dispatch("keydown", e);
  await settle();
}
/** What the screen says, without the marks of no width (after an address's dots, round a name). */
const plain = (el) => el.textContent.replace(/[\u200b\u2068\u2069]/g, "");
const words = () => plain(root);
const classOf = (cls) => root.querySelector("." + cls);
/** The place of the large picture that shows: the later one lies over the other. */
const place = () =>
  root
    .querySelectorAll(".room-s")
    .filter((el) => Number(el.style.opacity) > 0)
    .at(-1)?.className;

test("the page tells which screen it shows, once for each", async () => {
  installKeys({ focus, router });
  linkPhones();
  preact.render(h(Shell), root);
  await until(() => last("/showing"), "the page told its screen");
  assert.equal(last("/showing").page, "home");
  const told = sent("/showing").length;
  focus.set("home-card-nuvio");
  await new Promise((done) => setTimeout(done, 600)); // longer than a focus must rest to be told
  assert.equal(sent("/showing").length, told, "the walk along the row is not told");
  await now({ phone: { ...LINK, here: ["android"], known: ["android"] } });
  assert.match(root.textContent, /Android phone/);
  router.push("app", { id: "nuvio" });
  await until(() => last("/showing").page === "app", "the app's page is told");
  assert.deepEqual(last("/showing"), { page: "app" });
  // out of sight right after a key: told at once, without the wait for a quiet moment
  await key(39);
  doc.hidden = true;
  doc.dispatch("visibilitychange");
  assert.equal(last("/showing").page, "other");
  doc.hidden = false;
  doc.dispatch("visibilitychange");
  router.go("settings");
  await until(() => last("/showing").page === "settings", "settings is told");
  assert.deepEqual(last("/showing"), { page: "settings" });
});

test("a phone's letters open Search and stand there as typed, once the remote rests", async () => {
  event({ search: "tw" });
  await settle();
  assert.equal(router.current().name, "settings", "only Home and Search follow");
  router.go("home");
  await settle();
  await key(39);
  event({ search: "tw" });
  await settle();
  assert.equal(router.current().name, "home", "somebody holds the remote");
  ahead += 10000;
  event({ search: "" });
  await settle();
  assert.equal(router.current().name, "home", "no letters, no Search");
  event({ search: "tw" });
  await until(() => router.current().name === "search", "Search opened");
  await settle();
  assert.match(root.textContent, /From your phone/);
  assert.equal(focus.current(), "kb-g");
  event({ search: "twe" });
  await until(() => router.current().params.q === "twe", "the next letter");
  // somebody else's words: never markup, at most 40 characters
  event({ search: "<b>x</b>" + "y".repeat(90) });
  await until(() => router.current().params.q.startsWith("<b>"), "the words as they are");
  assert.equal(router.current().params.q.length, 40);
  assert.equal(root.querySelectorAll(".sr-q")[0].textContent.includes("<b>"), true);
  event({ search: "twe" });
  await settle();
  await key(48);
  assert.equal(router.current().params.q, "twe0");
  assert.doesNotMatch(root.textContent, /From your phone/, "typed here from now on");
  event({ search: "nu" });
  await settle();
  assert.equal(router.current().params.q, "twe0", "the remote has it for ten seconds");
});

test("Search has the code while nothing is typed; the phone that scans it takes its place", async () => {
  router.go("search");
  await until(() => place() === "room-s code", "the code is the picture");
  const asked = (text) => sent("/qr").some((r) => r.text === LINK.url + "#" + text);
  assert.ok(asked("K7QF"));
  assert.match(classOf("sr-ph").textContent, /Scan with your phone.*K7QF/);
  assert.equal(classOf("sr-ph").className, "sr-ph sr-fd");
  await settle();
  await key(48);
  assert.equal(classOf("sr-ph").className, "sr-ph sr-fd go", "a letter: the app has the place");
  await until(() => place() === undefined, "no app is found: no empty frame stands there");
  focus.set("kb-clear");
  await key(13);
  await until(() => place() === "room-s code", "nothing typed again");
  await now({ phone: { ...LINK, code: "M2AB", paired: 1, device: "iphone" } });
  await until(() => classOf("pi"), "the phone is shown");
  assert.equal(plain(classOf("pi")), "iPhoneiPhone", "its name, and for Voice Guide");
  assert.equal(place(), undefined, "the code has gone");
  assert.equal(root.querySelectorAll(".os-box").length, 0, "and no box says it again");
  await until(() => !classOf("pi"), "it goes after three seconds");
  await until(() => place() === "room-s code", "the code is back");
  assert.ok(asked("M2AB"), "the code for the next person");
});

test("an install from a phone takes Home to its app; not while the remote is in use", async () => {
  const job = (entryId, reason) => ({ entryId, kind: "install", reason, state: "running" });
  router.go("home");
  await settle();
  await key(38);
  await now({ queue: [job("nuvio", "phone")] });
  assert.notEqual(focus.current(), "home-card-nuvio");
  await now({ queue: [] });
  ahead += 10000;
  await now({ queue: [job("twellie", "user")] });
  assert.notEqual(focus.current(), "home-card-twellie", "one from the TV moves nothing");
  router.go("search");
  await settle();
  await now({ queue: [job("twellie", "phone")] });
  await until(() => focus.current() === "home-card-twellie", "Home, on the app's card");
  await until(() => /From your phone/.test(root.textContent), "and says where it is from");
  await now({ queue: [] });
});

test("an app's page has a code that opens it on a phone, while its button has the focus", async () => {
  await now({ phone: LINK });
  router.push("app", { id: "nuvio" });
  await until(() => focus.set("app-on-phone"), "the button is there");
  await key(13);
  await until(() => place() === "room-s code", "the code is the picture");
  assert.equal(sent("/qr").at(-1).text, LINK.url + "#K7QF/nuvio");
  assert.match(root.textContent, /Scan the code: Nuvio opens on your phone\./);
  focus.set("app-primary");
  await until(() => place() !== "room-s code", "the app's picture is back");
  assert.doesNotMatch(root.textContent, /Scan the code/);
});

test("Back from an app's code to All apps: the page that fades out puts no picture there", async () => {
  router.go("home");
  await until(() => focus.set("home-all-twellie"), "All apps is there");
  await until(() => place() === undefined, "the page moved down: no picture");
  router.push("app", { id: "twellie" });
  await until(() => focus.set("app-on-phone"), "the button is there");
  await key(13);
  await until(() => place() === "room-s code", "the code is the picture");
  router.back();
  await until(() => focus.current() === "home-all-twellie", "Home, where it was left");
  await until(() => !classOf("gone"), "the page has faded out");
  await settle();
  assert.equal(place(), undefined);
});

test("the invitation comes once, after first run, and gives way to the phone", async () => {
  const settings = { ...state.settings, phoneInvited: false };
  await now({ settings });
  router.go("first-run");
  await until(() => focus.set("fr-ask"), "the question");
  await key(13);
  await until(() => router.current().name === "invite", "the invitation");
  await until(() => focus.current() === "invite-remote", "the remote's way on has the focus");
  assert.match(words(), /Choose on your phone.*192\.0\.2\.14.*K7QF/);
  await until(() => last("/settings").phoneInvited === true, "it is not shown again");
  await key(13);
  await until(() => router.current().name === "home", "Home");
  await now({ settings: { ...settings, phoneInvited: true } });
  router.go("first-run");
  await until(() => focus.set("fr-ask"), "the question");
  await key(13);
  await until(() => router.current().name === "home", "never again");
});

test("Settings has the code that lets a phone in, and shows the phone that came", async () => {
  await now({ phone: LINK });
  router.go("settings", { pane: "phones" });
  await until(() => /Scan with your phone.*192\.0\.2\.14.*K7QF/.test(words()), "the code");
  await until(() => classOf("ph-c")?.firstChild.firstChild?.firstChild, "drawn");
  await now({ phone: { ...LINK, paired: LINK.paired + 1, device: "iphone", known: ["iphone"] } });
  await until(() => classOf("ph-c")?.querySelector(".pi"), "the phone that scanned it");
});

test("Settings names the phones and forgets them after a question", async () => {
  await now({ phone: { ...LINK, known: ["android", "iphone", "android"] } });
  router.go("settings", { pane: "phones" });
  await until(() => focus.set("phones-first"), "the page of the phones");
  assert.match(words(), /Android phone, iPhone/);
  await key(13);
  assert.match(words(), /Forget all phones\?/);
  assert.deepEqual(sent("/phones/forget"), [], "asked first");
  assert.equal(focus.current(), "phones-first", "and Cancel has the focus");
  focus.set("phones-yes");
  state.phone = LINK;
  await key(13);
  assert.equal(sent("/phones/forget").length, 1);
  await until(() => !doc.getElementById("f-phones-first"), "nothing is left to forget");
  assert.equal(focus.current(), "set-li-phones");
});

test.after(() => {
  store.stop();
  preact.render(null, root);
  setTimeout(() => process.exit(), 500).unref();
});
