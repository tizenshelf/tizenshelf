import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { FakeElement, startShown } from "./fake-dom.mjs";

// The shipped shim.js run against a small fake of the page and of the Tizen API.
const here = path.dirname(fileURLToPath(import.meta.url));
const bundle = readFileSync(path.join(here, "..", "dist", "shim.js"), "utf8");
// the start screen's colours as the packer writes them
const COLOURS = "#19424d,#2b1d27";
const READY_LATEST_MS = 10000;

function run({
  mode = "mods",
  debugStart = true,
  storage = {},
  // the app's process id (tizen.application.getCurrentApplication().contextId)
  context = "100",
  launch = {},
  controlFails = false,
  answer = "store",
  answerAfterMs = 0,
  storeRefuses = false,
  iconLoads = true,
  pictureSize = 1000,
  onLine = true,
  language = "en-US",
  frozen = false,
  packageFiles = null,
  files = {},
  site = null,
  // this page's paint entries; null: no Paint Timing (Tizen 3.0, 4.0)
  pagePaints = null,
  // the page loaded hidden (Tizen 9 loads it again so when started twice at once)
  hidden = false,
  extra = {}
} = {}) {
  const calls = [];
  const timers = [];
  const logs = [];
  const listeners = {};
  let timerId = 0;
  const window = {
    // Tizen's launch screen goes (shim.ts ready)
    // the runtime shows the app's window with it
    screen: {
      show: () => {
        calls.push(["show"]);
        page.hidden = false;
      }
    },
    // a list: one window for each open
    open: () => (Array.isArray(site) ? site.shift() : site),
    ...(pagePaints && {
      PerformancePaintTiming: function () {},
      performance: { getEntriesByType: (type) => (type === "paint" ? pagePaints : []) }
    }),
    addEventListener: (name, fn) => (listeners["window:" + name] ??= []).push(fn),
    removeEventListener: (name, fn) => {
      listeners["window:" + name] = listeners["window:" + name].filter((own) => own !== fn);
    }
  };
  class HTMLScriptElement {
    constructor(attrs) {
      this.attrs = attrs;
      this.src = attrs.src;
    }
    getAttribute(name) {
      return this.attrs[name] ?? null;
    }
  }
  const attrs = {
    src: "tizenshelf/shim.js",
    "data-mode": mode,
    "data-package": "TsAAAAAAAA",
    "data-name": "Demo",
    "data-version": "1.0.0",
    "data-website": "https://site.invalid/",
    "data-app-path": "module/app/index.html",
    "data-keys": "MediaPlay,MediaPause",
    ...(debugStart ? { "data-debug-start": "1" } : {}),
    ...(mode === "mods" ? { "data-launch-screen": "1" } : {}),
    ...extra
  };
  const start = new FakeElement("div");
  const root = [];
  const page = { hidden };
  const localStorage = {
    getItem: (key) => storage[key] ?? null,
    setItem: (key, value) => (storage[key] = String(value)),
    removeItem: (key) => delete storage[key]
  };
  const sandbox = {
    HTMLScriptElement,
    document: {
      currentScript: new HTMLScriptElement(attrs),
      get hidden() {
        return page.hidden;
      },
      getElementById: (id) => (id === "os-start" && mode !== "notice" ? start : null),
      getElementsByTagName: () => [],
      createElement: (tagName) =>
        tagName === "canvas"
          ? {
              getContext: () => ({ drawImage: () => undefined }),
              toDataURL: (type) =>
                "data:" +
                type +
                ";base64," +
                "A".repeat(type === "image/png" ? pictureSize : pictureSize / 4)
            }
          : new FakeElement(tagName),
      documentElement: { appendChild: (child) => root.push(child) },
      fonts: { add: (face) => calls.push(["font", face.family, face.size, face.weight]) },
      addEventListener: (name, fn) => (listeners[name] ??= []).push(fn),
      removeEventListener: () => undefined
    },
    window,
    navigator: { onLine, language },
    Image: function () {
      const image = this;
      Object.defineProperty(image, "src", {
        set: (src) => {
          image.loaded = src;
          (iconLoads ? image.onload : image.onerror)();
        }
      });
    },
    localStorage,
    // a hidden page draws no frame
    requestAnimationFrame: (fn) => (page.hidden ? undefined : fn()),
    XMLHttpRequest: function () {
      this.open = (method, url) => (this.url = url);
      this.send = () => {
        this.responseText = files[this.url] ?? "";
        (this.url in files ? this.onload : this.onerror)();
      };
    },
    location: { replace: (url) => calls.push(["replace", url]) },
    setTimeout: (fn, ms) => {
      timerId += 1;
      timers.push([fn, ms, timerId]);
      return timerId;
    },
    clearTimeout: (id) => {
      const at = timers.findIndex((timer) => timer[2] === id);
      if (at >= 0) timers.splice(at, 1);
    },
    console: { log: (text) => logs.push(text) },
    String,
    Number,
    Date,
    FontFace: function (family, data, descriptors) {
      this.family = family;
      this.size = data.length;
      this.weight = descriptors.weight;
    },
    tizen: {
      ...(packageFiles ? { filesystem: packageFiles } : {}),
      ApplicationControl: function (operation, a, b, c, data) {
        this.operation = operation;
        this.data = data;
      },
      ApplicationControlData: function (key, value) {
        this.key = key;
        this.value = value;
      },
      application: {
        launchAppControl: (control, appId, ok, fail, reply) => {
          calls.push([
            "launchAppControl",
            appId,
            control.data.map((item) => item.key + "=" + item.value[0])
          ]);
          const refused = appId === "TizenShelf.App" ? storeRefuses : controlFails;
          (refused ? fail : ok)?.(new Error("x"));
          // The service's answer: a value, no answer item (null), a failed reply, or none at all.
          if (controlFails || !reply || answer === "none") return;
          const send = () => {
            if (answer === "reply-fails") reply.onfailure();
            else
              reply.onsuccess(answer === null ? [] : [{ key: "answer", value: [].concat(answer) }]);
          };
          // The TV hands the reply over a while after the launch: 1.0 s warm, 1.9 s cold.
          if (answerAfterMs) timers.push([send, answerAfterMs]);
          else send();
        },
        launch: (appId) => calls.push(["launch", appId]),
        getCurrentApplication: () => ({
          contextId: context,
          exit: () => calls.push(["exit"]),
          getRequestedAppControl: () => ({
            appControl: {
              data: Object.entries(launch).map(([key, value]) => ({ key, value: [value] }))
            }
          })
        })
      },
      tvinputdevice: { registerKeyBatch: (keys) => calls.push(["keys", keys.join(",")]) }
    }
  };
  sandbox.document.defaultView = sandbox;
  Object.defineProperty(start, "ownerDocument", { value: sandbox.document });
  if (frozen) Object.freeze(sandbox.tizen.application);
  vm.runInNewContext(bundle, sandbox, { filename: "shim.js" });
  // the page's first frame
  (listeners["window:load"] ?? []).forEach((fn) => fn());
  const hide = (hidden = true) => {
    page.hidden = hidden;
    (listeners.visibilitychange ?? []).forEach((fn) => fn());
  };
  return {
    calls,
    timers,
    logs,
    listeners,
    screen: () => startShown(start),
    hide,
    storage,
    root,
    window,
    tizen: sandbox.tizen
  };
}

const serviceCalls = (result) =>
  JSON.parse(JSON.stringify(result.calls)).filter(([name]) => name === "launchAppControl");

const commands = (result) => serviceCalls(result).map(([, id, data]) => id + " " + data[0]);
const CHECK = "TizenShelf.Svc cmd=check";
const STORE_START =
  /^TizenShelf\.App start=TsAAAAAAAA,name=Demo,entry=,since=\d+,id=[a-z0-9]+,colours=[#0-9a-f,]*,icon=$/;
const startOf = (result) =>
  serviceCalls(result)
    .filter(([, id]) => id === "TizenShelf.App")
    .map(([, id, data]) => id + " " + data.join(","));

test("a site mod opened from the TV's app list hands its start to the store and leaves once covered", () => {
  const result = run();
  assert.deepEqual(result.calls[0], ["keys", "MediaPlay,MediaPause"]);
  // under the TV's launch screen, which showed the icon already: the icon alone, no words, no line
  assert.equal(result.screen().title, "");
  assert.equal(result.screen().className, "shown ls still");
  assert.deepEqual(commands(result)[0], "TsAAAAAAAA.Svc cmd=begin");
  // The store comes forward with this screen and the time it began to show.
  assert.match(startOf(result)[0], STORE_START);
  const since = Number(/since=(\d+)/.exec(startOf(result)[0])[1]);
  assert.equal(result.storage["os.start.TsAAAAAAAA"], String(since));
  assert.equal(
    result.calls.some(([name]) => name === "exit"),
    false,
    "the page stays until the store covers it"
  );
  assert.deepEqual(result.timers, [], "no wait decides anything");
  result.hide();
  assert.deepEqual(result.calls.at(-1), ["exit"]);
});

test("the page DevTools drives takes the screen over where it was, and waits for the site", () => {
  const result = run({
    answer: "attach",
    storage: { "os.start.TsAAAAAAAA": String(Date.now() - 2300) }
  });
  assert.equal(result.screen().className, "shown cont ls still", "no entrance");
  assert.equal(result.screen().title, "");
  // the bar began to sweep at 0.84 s, so 2.3 s in it has swept 1.46 s
  const delay = Number(/^-(\d+)ms$/.exec(result.screen().delay)[1]);
  assert.ok(delay >= 1460 && delay < 1560, "1.46 s into the sweep: " + delay);
  assert.equal(result.storage["os.start.TsAAAAAAAA"], undefined);
  assert.deepEqual(startOf(result), []);
  assert.equal(
    result.calls.some(([name]) => name === "exit" || name === "replace"),
    false
  );
  assert.deepEqual(
    result.timers.map(([, ms]) => ms),
    [15000],
    "the only wait: for the site to replace the page"
  );
  // The service tells the running page when it could not start it with DevTools.
  result.tizen.application.getCurrentApplication = () => ({
    getRequestedAppControl: () => ({
      appControl: { data: [{ key: "error", value: ["CDP_NO_TARGET"] }] }
    })
  });
  result.listeners["window:appcontrol"][0]();
  assert.deepEqual(
    [result.screen().title, result.screen().hint, result.screen().className],
    ["Demo could not start", "Press OK to try again.", "shown cont ls still"]
  );
  // a failure already shown: the wait for the site shows nothing more
  const keys = result.listeners.keydown.length;
  result.timers.shift()[0]();
  assert.equal(result.listeners.keydown.length, keys);
});

test("a page told that DevTools drives it, and not replaced by the site in 15 s, shows the failure", () => {
  const result = run({ answer: "attach" });
  assert.equal(result.screen().title, "");
  const [wait, ms] = result.timers.shift();
  assert.equal(ms, 15000);
  wait();
  assert.deepEqual(
    [result.screen().title, result.screen().hint],
    ["Demo could not start", "Press OK to try again."]
  );
  result.listeners.keydown.at(-1)({ keyCode: 13 });
  assert.equal(commands(result).at(-1), "TsAAAAAAAA.Svc cmd=begin", "OK asks again");
});

test("a start page DevTools does not drive leaves when hidden; Home while it asks opens no store", () => {
  const exits = (result) => result.calls.filter(([name]) => name === "exit").length;
  const asking = run({ answerAfterMs: 1000 });
  asking.hide();
  assert.equal(exits(asking), 0, "the answer decides");
  asking.timers.shift()[0]();
  assert.deepEqual(startOf(asking), [], "no store over the TV's Home");
  assert.equal(exits(asking), 1);
  assert.equal(asking.storage["os.start.TsAAAAAAAA"], undefined);
  const failed = run({ answer: "fail" });
  failed.hide();
  assert.equal(exits(failed), 1, "Home on the failure: the next start is a new one");
  const driven = run({ answer: "attach" });
  driven.hide();
  assert.equal(exits(driven), 0, "DevTools drives it to the site behind Home");
  driven.tizen.application.getCurrentApplication = () => ({
    exit: () => driven.calls.push(["exit"]),
    getRequestedAppControl: () => ({
      appControl: { data: [{ key: "error", value: ["SDB_NO_PORT"] }] }
    })
  });
  driven.listeners["window:appcontrol"][0]();
  driven.hide();
  assert.equal(exits(driven), 1);
});

test("Back on a start screen, a failure or the page DevTools drives, ends the start", () => {
  for (const world of [{ answer: "store" }, { answer: "fail" }, { answer: "attach" }]) {
    const result = run({ ...world, storage: { "os.start.TsAAAAAAAA": "5" } });
    result.listeners["window:keydown"].forEach((fn) => fn({ keyCode: 10009 }));
    assert.deepEqual(result.calls.at(-1), ["exit"], JSON.stringify(world));
    assert.equal(result.storage["os.start.TsAAAAAAAA"], undefined);
  }
});

test("the start screen has its font from the package before its first frame", () => {
  const opened = [];
  const result = run({
    packageFiles: {
      openFile: (path, mode) => {
        opened.push(path + " " + mode);
        return { readData: () => new Uint8Array(39380), close: () => opened.push("closed") };
      }
    }
  });
  assert.deepEqual(opened, ["wgt-package/tizenshelf/overpass.woff2 r", "closed"]);
  const font = result.calls.findIndex(([name]) => name === "font");
  assert.deepEqual(result.calls[font], ["font", "Overpass", 39380, "400 900"]);
  assert.ok(font < result.calls.findIndex(([name]) => name === "launchAppControl"));
  // a TV that cannot read it draws the screen as before, the font as start.css says
  for (const packageFiles of [
    null,
    {
      openFile: () => {
        throw new Error("NotFoundError");
      }
    }
  ]) {
    const plain = run({ packageFiles, extra: { "data-launch-screen": "" } });
    assert.equal(plain.screen().title, "Starting Demo…");
    assert.equal(
      plain.calls.some(([name]) => name === "font"),
      false
    );
  }
});

test("a page started again while the first start waits for the app to leave goes at once", () => {
  const result = run({ answer: "leave", storage: { "os.start.TsAAAAAAAA": "5" } });
  assert.deepEqual(result.calls.at(-1), ["exit"]);
  assert.deepEqual(startOf(result), []);
  assert.equal(result.storage["os.start.TsAAAAAAAA"], undefined);
});

test("a site mod opened in the store is started with DevTools at once and arrives as usual", () => {
  const result = run({ answer: "attach" });
  assert.equal(result.screen().className, "shown ls still");
  assert.equal(result.screen().delay, null);
});

test("a start that cannot go on shows the failure and stays; OK tries again", () => {
  const cases = [
    { storeRefuses: true },
    { answer: null },
    { answer: "reply-fails" },
    { answer: "fail" },
    { controlFails: true }
  ];
  for (const world of cases) {
    const result = run(world);
    assert.equal(result.screen().title, "Demo could not start", JSON.stringify(world));
    assert.equal(result.screen().hint, "Press OK to try again.");
    assert.equal(
      result.calls.some(([name]) => name === "exit"),
      false
    );
    assert.equal(result.storage["os.start.TsAAAAAAAA"], undefined);
  }
  const result = run({ storeRefuses: true });
  result.listeners.keydown[0]({ keyCode: 13 });
  assert.equal(startOf(result).length, 2, "the whole start again");
});

test("an app the service brings back after a failed DevTools start shows the failure on the same screen", () => {
  const result = run({
    launch: { error: "SDB_NO_PORT" },
    storage: { "os.start.TsAAAAAAAA": String(Date.now() - 4000) }
  });
  assert.deepEqual(
    [result.screen().title, result.screen().className],
    ["Demo could not start", "shown cont ls still"]
  );
  assert.deepEqual(serviceCalls(result), []);
  result.listeners.keydown[0]({ keyCode: 13 });
  assert.equal(commands(result)[0], "TsAAAAAAAA.Svc cmd=begin");
});

test("the start screen shows the app's icon, or the store's letter tile, in the TV's language", () => {
  const own = run({
    extra: { "data-icon": "tizenshelf/icon.png", "data-entry": "demo", "data-colours": COLOURS }
  });
  assert.match(own.screen().icon, /tizenshelf\/icon\.png$/);
  assert.equal(own.screen().background, "linear-gradient(135deg,#19424d,#2b1d27)");
  // The store gets the icon as the page drew it; too large for an app control, a smaller JPEG.
  assert.match(
    startOf(own)[0],
    /entry=demo,since=\d+,id=[a-z0-9]+,colours=#19424d,#2b1d27,icon=data:image\/png;base64,A{1000}$/
  );
  const large = run({ pictureSize: 100000, extra: { "data-icon": "icon.png" } });
  assert.match(startOf(large)[0], /icon=data:image\/jpeg;base64,A{25000}$/);
  const huge = run({ pictureSize: 400000, extra: { "data-icon": "icon.png" } });
  assert.match(startOf(huge)[0], /icon=$/);
  assert.match(startOf(run({ iconLoads: false, extra: { "data-icon": "icon.png" } }))[0], /icon=$/);
  const letter = run({
    debugStart: false,
    extra: { "data-entry": "jellyfin", "data-name": "jellyfin" }
  });
  // the store's tile of "jellyfin" (core letter-tile.ts), its first letter in capitals
  assert.equal(letter.screen().tile, "linear-gradient(155deg,#497cfd,#162a73) J");
  // the words show on a page without the TV's launch screen
  const words = { "data-launch-screen": "" };
  const arabic = run({ language: "ar-SA", extra: words });
  assert.deepEqual([arabic.screen().dir, arabic.screen().lang], ["rtl", "ar"]);
  assert.notEqual(arabic.screen().title, "Starting Demo…");
  // A language the store does not have: English.
  assert.equal(run({ language: "kl-GL", extra: words }).screen().title, "Starting Demo…");
});

test("an app module forwards to its page after the service started, and a plain site goes to the site", () => {
  assert.deepEqual(run({ mode: "app", debugStart: false }).calls.at(-1), [
    "replace",
    "module/app/index.html"
  ]);
  assert.deepEqual(run({ mode: "mods", debugStart: false }).calls.at(-1), [
    "replace",
    "https://site.invalid/"
  ]);
  const service = run({ mode: "service", debugStart: false });
  assert.equal(service.screen().title, "Demo is running. You can leave this screen.");
});

test("a catalog widget asks its service once when the store has just looked", () => {
  const result = run({
    mode: "notice",
    debugStart: false,
    answer: ["fresh"],
    extra: { "data-service": "TsAAAAAAAA.TsNotice" }
  });
  assert.deepEqual(commands(result), ["TsAAAAAAAA.TsNotice cmd=start"]);
  assert.deepEqual(result.timers, []);
  assert.deepEqual(result.root, [], "nothing of ours is on the page");
  assert.equal(result.listeners["window:keydown"].length, 0);
});

test("an old look starts the store's service, once, and the page asks again for 20 s", () => {
  const result = run({ mode: "notice", debugStart: false, answer: ["stale"] });
  for (let i = 0; i < result.timers.length; i += 1) result.timers[i][0]();
  const own = "TsAAAAAAAA.Svc cmd=";
  assert.deepEqual(commands(result), [
    own + "start",
    CHECK,
    own + "notice",
    own + "notice",
    own + "notice",
    own + "notice"
  ]);
  assert.equal(
    result.timers.reduce((sum, [, ms]) => sum + ms, 0),
    20000
  );
  assert.equal(result.listeners["window:keydown"].length, 0, "then it listens to nothing more");
});

test("an update loads the offer, which takes keys only if none was pressed before", () => {
  const options = { mode: "notice", debugStart: false, answer: ["ask", "1.9.0", "de"] };
  const result = run({ ...options, extra: { "data-icon": "icon.png" } });
  assert.equal(result.root[0].src, "tizenshelf/offer.js");
  const offer = result.window.__tizenshelfOffer;
  assert.deepEqual(
    [offer.name, offer.packageId, offer.version, offer.language, offer.icon, offer.base],
    ["Demo", "TsAAAAAAAA", "1.9.0", "de", "icon.png", "tizenshelf/"]
  );
  assert.equal(offer.keys.pressed(), false);
  result.listeners["window:keydown"][0]();
  assert.equal(offer.keys.pressed(), true);
  const held = [];
  offer.keys.hold((event) => held.push(event));
  result.listeners["window:keyup"][0]("x");
  assert.deepEqual(held, ["x"]);
  offer.later();
  offer.keys.free();
  assert.equal(result.listeners["window:keydown"].length, 0);
  // A page with nothing of the sort looks no further when the service does not answer.
  assert.deepEqual(run({ ...options, answer: "reply-fails" }).root, []);
});

test("a site mod keeps the update it hears of as it leaves, and offers it when it opens next", () => {
  const storage = {};
  const first = run({ storage, answer: ["store", "stale", "1.9.0", "de"] });
  assert.deepEqual(commands(first).slice(0, 2), ["TsAAAAAAAA.Svc cmd=begin", CHECK]);
  first.hide();
  assert.deepEqual(first.calls.at(-1), ["exit"]);
  delete storage["os.start.TsAAAAAAAA"];
  const next = run({ storage, answer: ["store", "fresh", "1.9.0", "de"] });
  assert.deepEqual(commands(next), [], "the start waits for the answer");
  assert.equal(next.window.__tizenshelfOffer.version, "1.9.0");
  next.window.__tizenshelfOffer.later();
  assert.deepEqual(commands(next)[0], "TsAAAAAAAA.Svc cmd=begin");
  delete storage["os.start.TsAAAAAAAA"];
  const third = run({ storage, answer: ["store", "fresh", "1.9.0", "de"] });
  assert.equal(third.window.__tizenshelfOffer, undefined, "once for each version");
  // Offline, or already in place: not offered.
  for (const world of [{ onLine: false }, { extra: { "data-version": "2.0.0" } }]) {
    const kept = { "os.offer.TsAAAAAAAA": "2.0.0 de" };
    assert.equal(run({ storage: kept, ...world }).window.__tizenshelfOffer, undefined);
  }
});

test("a catalog widget's scripts reach their own services by the package id they were written with", () => {
  for (const frozen of [false, true]) {
    const { calls, tizen } = run({
      mode: "notice",
      debugStart: false,
      frozen,
      extra: { "data-old-package": "OldPkg1234" }
    });
    tizen.application.launch("OldPkg1234.Service");
    tizen.application.launch("OldPkg1234Other.App");
    tizen.application.launch("Another.App");
    tizen.application.launchAppControl({ data: [] }, "OldPkg1234.Helper");
    const ids = calls
      .filter(([, id]) => /\.(Service|App|Helper)$/.test(id))
      .map(([name, id]) => name + " " + id);
    // A TV whose API cannot be changed keeps the app as it was.
    const own = frozen ? "OldPkg1234" : "TsAAAAAAAA";
    assert.deepEqual(ids, [
      `launch ${own}.Service`,
      "launch OldPkg1234Other.App",
      "launch Another.App",
      `launchAppControl ${own}.Helper`
    ]);
  }
});

// A window of the site as the app's page reaches it: about:blank first, then each page of the site.
function siteWindow({
  unreachable = false,
  addFails = false,
  trustedTypes = false,
  paintTiming = true
} = {}) {
  const page = (url) => {
    const body = new FakeElement("body");
    return {
      URL: url,
      readyState: "loading",
      paints: [],
      head: {
        appendChild: (element) => {
          if (element.tagName !== "script") return (win.head[element.tagName] = element);
          if (addFails) throw new Error("refused");
          win.added.push(element.text);
        }
      },
      body,
      get root() {
        return body.find("div");
      },
      createElement: (tagName) => new FakeElement(tagName),
      hidden: false,
      changes: [],
      addEventListener(name, fn) {
        if (name === "visibilitychange") this.changes.push(fn);
      },
      get defaultView() {
        return win;
      },
      write: () => undefined,
      close: () => undefined
    };
  };
  let current = page("about:blank");
  let pagehide = [];
  const blur = [];
  // the current page goes hidden: as it unloads (after its pagehide), or the app goes behind another
  const hideCurrent = () => {
    current.hidden = true;
    current.changes.forEach((fn) => fn());
  };
  const win = {
    added: [],
    head: {},
    policies: [],
    opener: "the app",
    closed: false,
    close: () => (win.closed = true),
    get document() {
      if (unreachable) throw new Error("denied");
      return current;
    },
    location: { replace: (url) => (win.address = url) },
    performance: { getEntriesByType: (type) => (type === "paint" ? current.paints : []) },
    // the frames asked of the current page, drawn by frame()
    frames: [],
    requestAnimationFrame: (fn) => win.frames.push(fn),
    frame: () => win.frames.splice(0).forEach((fn) => fn()),
    paint: () => current.paints.push({ name: "first-paint" }),
    addEventListener: (name, fn) => {
      if (name === "pagehide") pagehide.push(fn);
      if (name === "blur") blur.push(fn);
    },
    load: (url) => {
      pagehide.splice(0).forEach((fn) => fn());
      blur.splice(0);
      hideCurrent();
      current = page(url);
    },
    // Home: the window loses the focus, then its page goes hidden
    home: () => {
      blur.splice(0).forEach((fn) => fn());
      hideCurrent();
    }
  };
  if (paintTiming) win.PerformancePaintTiming = function () {};
  if (trustedTypes)
    win.trustedTypes = {
      createPolicy: (name, rules) => {
        win.policies.push(name);
        return { createScript: (text) => ({ trusted: rules.createScript(text) }) };
      }
    };
  return win;
}

const MOD = { "data-main": "module/dist/userScript.js", "data-colours": COLOURS };
const MOD_FILE = {
  "tizenshelf/../module/dist/userScript.js": "tizentube()",
  "tizenshelf/start.css": "#os-start{}"
};
// Runs the waits that are due, never the last wait for ready (shim.ts READY_LATEST_MS).
const tick = (result, times = 3) => {
  for (let i = 0; i < times; i += 1) {
    const at = result.timers.findIndex(([, ms]) => ms < READY_LATEST_MS);
    if (at < 0) return;
    result.timers.splice(at, 1)[0][0]();
  }
};

test("a site mod opens its site in a window of its own and adds its script to each page", () => {
  for (const trustedTypes of [false, true]) {
    const site = siteWindow({ trustedTypes });
    const result = run({ extra: MOD, files: MOD_FILE, site });
    assert.deepEqual(commands(result), ["TsAAAAAAAA.Svc cmd=begin"]);
    assert.deepEqual(startOf(result), [], "no store, no second start");
    assert.equal(site.address, "https://site.invalid/");
    assert.equal(site.opener, null, "Back at the site's root leaves the app");
    // The window shows this page's start screen, going on as it was, until the site draws.
    const first = site.document;
    assert.equal(startShown(first.root).title, result.screen().title);
    assert.match(startShown(first.root).className, /^shown cont/);
    assert.equal(startShown(first.root).background, "linear-gradient(135deg,#19424d,#2b1d27)");
    assert.equal(site.head.base.href, "tizenshelf/");
    assert.equal(site.head.style.textContent, "#os-start{}");
    tick(result);
    assert.deepEqual(site.added, [], "nothing in the start screen before the site");
    site.load("https://site.invalid/");
    tick(result);
    assert.deepEqual(site.added, [], "nothing while the site's page is still loading");
    site.document.readyState = "interactive";
    tick(result);
    assert.equal(result.screen().title, null, "Back out of the site passes no start screen");
    site.load("https://site.invalid/?again");
    site.document.readyState = "complete";
    tick(result);
    const text = trustedTypes ? { trusted: "tizentube()" } : "tizentube()";
    assert.deepEqual(site.added, [text, text]);
    assert.deepEqual(site.policies, trustedTypes ? ["tizenshelf", "tizenshelf"] : []);
    site.paint();
    tick(result);
    assert.deepEqual(result.timers, [], "nothing waits once the page has its script");
    result.hide();
    result.hide(false);
    assert.equal(
      result.calls.some(([name]) => name === "exit"),
      false,
      "the page stays behind the site, also when it shows again with the site's window open"
    );
    // Back at the site's first screen closes its window (Tizen 5.5, 6.0): the app leaves.
    site.close();
    site.load("about:blank");
    tick(result);
    assert.deepEqual(result.calls.at(-1), ["exit"]);
  }
});

test("Home closes a site mod's window, and the app shown again starts the site anew", async () => {
  // A Tizen 9 TV showed the window black when the app was opened again, and ending the app at
  // Home lost a quick reopen to the exit. Once the window is closed, the TV shows this page.
  const exits = (result) => result.calls.filter(([name]) => name === "exit").length;
  for (const where of ["start screen", "site"]) {
    const first = siteWindow();
    const second = siteWindow();
    const result = run({ extra: MOD, files: MOD_FILE, site: [first, second] });
    result.hide();
    if (where === "site") {
      first.load("https://site.invalid/");
      first.document.readyState = "interactive";
      tick(result);
      first.load("https://site.invalid/?next");
      first.document.readyState = "complete";
      tick(result);
      assert.equal(first.closed, false, "a page that unloads is not Home");
    }
    first.home();
    // closed once the window's own listener has returned
    assert.equal(first.closed, false, where);
    await null;
    assert.equal(first.closed, true, where);
    assert.equal(second.address, undefined, "nothing starts behind Home");
    result.hide(false);
    assert.match(result.screen().title, /Demo/, "the start screen says what happens");
    assert.doesNotMatch(result.screen().className, / ls/, "no launch screen covers it");
    tick(result);
    assert.equal(second.address, "https://site.invalid/", where);
    assert.deepEqual(commands(result), ["TsAAAAAAAA.Svc cmd=begin", "TsAAAAAAAA.Svc cmd=begin"]);
    assert.equal(exits(result), 0, where);
  }
  // Tizen 4.0 closes the window itself to open the app again: hidden with no blur before it.
  const closing = siteWindow();
  run({ extra: MOD, files: MOD_FILE, site: [closing, siteWindow()] });
  assert.equal(closing.document.changes.length, 1, "the page watches the window");
  closing.document.hidden = true;
  closing.document.changes.forEach((fn) => fn());
  await null;
  assert.equal(closing.closed, false, "the TV closes it");
});

test("a site mod opens its window only under the TV's launch screen, else it starts with DevTools", () => {
  // A package without the launch screen (Tizen 3.0), and this page loaded again in the running
  // app after the launch screen went (Tizen 4.0 to 6.0 when started again): the local storage
  // keeps the process id of the start that ended the launch screen.
  const storage = {};
  const first = siteWindow();
  const opened = run({ extra: MOD, files: MOD_FILE, site: first, storage, pagePaints: [{}] });
  assert.equal(first.address, "https://site.invalid/", "the first start opens the window");
  // loaded again while the launch screen is still up: covered
  const again = siteWindow();
  run({ extra: MOD, files: MOD_FILE, site: again, storage });
  assert.equal(again.address, "https://site.invalid/", "a load under the launch screen opens it");
  first.paint();
  tick(opened);
  // a new start of the app, in a new process: covered
  const later = siteWindow();
  run({ extra: MOD, files: MOD_FILE, site: later, storage: { ...storage }, context: "200" });
  assert.equal(later.address, "https://site.invalid/", "a new process opens it");
  const worlds = {
    "no launch screen": { extra: { ...MOD, "data-launch-screen": "" } },
    "loaded again": { extra: MOD, storage },
    // Paint Timing with no entry for this page (Tizen 5.5 to 7): the window's paint is never seen
    "no paint entry": { extra: MOD, pagePaints: [] }
  };
  for (const [name, world] of Object.entries(worlds)) {
    const site = siteWindow();
    const result = run({ files: MOD_FILE, site, ...world });
    tick(result);
    assert.equal(site.address, undefined, name);
    assert.match(startOf(result)[0] ?? "", STORE_START, name);
    assert.equal(result.logs.length, 1, name + ": the launch screen went before the last wait");
  }
  // An entry recorded after the page's first frame (Tizen 9, first start after an install): the
  // page waits for it and opens the window.
  const late = [];
  const lateSite = siteWindow();
  const waited = run({ extra: MOD, files: MOD_FILE, site: lateSite, pagePaints: late });
  assert.equal(lateSite.address, undefined, "no window before the entry");
  late.push({});
  tick(waited, 1);
  assert.equal(lateSite.address, "https://site.invalid/", "a late paint entry opens the window");
  // A load with no entry of its own where an earlier load had one (Tizen 9, loaded again under
  // the launch screen): the runtime paints, so the window opens.
  const painted = {};
  run({ extra: MOD, files: MOD_FILE, site: siteWindow(), storage: painted, pagePaints: [{}] });
  const reloaded = siteWindow();
  run({ extra: MOD, files: MOD_FILE, site: reloaded, storage: painted, pagePaints: [] });
  assert.equal(reloaded.address, "https://site.invalid/", "an earlier load's paint entry counts");
  // A load hidden from its start (Tizen 9 loads it again so when started twice at once) opens the
  // window only under this process's own launch screen, still up.
  const hiddenWorlds = {
    "same process, launch screen up": [{ "os.launch-screen-up": "100 " + Date.now() }, true],
    "a new process (a start in the background)": [
      { "os.launch-screen-up": "99 " + Date.now() },
      false
    ],
    "the same process id after the TV started again": [
      { "os.launch-screen-up": "100 " + (Date.now() - 60000) },
      false
    ],
    "launch screen ended": [{ "os.launch-screen-went": "100" }, false]
  };
  for (const [name, [storage, opens]] of Object.entries(hiddenWorlds)) {
    const site = siteWindow();
    run({ extra: MOD, files: MOD_FILE, site, storage, hidden: true });
    assert.equal(site.address, opens ? "https://site.invalid/" : undefined, name);
  }
});

test("a site mod that cannot open or reach its window, or add its script, starts with DevTools", () => {
  const worlds = {
    "no window": { site: null },
    "no access": { site: siteWindow({ unreachable: true }) },
    "add refused": { site: siteWindow({ addFails: true }) },
    "script not read": { site: siteWindow(), files: {} }
  };
  for (const [name, world] of Object.entries(worlds)) {
    const result = run({ extra: MOD, files: MOD_FILE, ...world });
    world.site?.load("https://site.invalid/");
    if (world.site && name !== "no access") world.site.document.readyState = "interactive";
    tick(result);
    assert.match(startOf(result)[0] ?? "", STORE_START, name);
    if (world.site) assert.equal(world.site.closed, name !== "script not read", name);
    // the store covers the page: it leaves, and the service starts it again with DevTools
    result.hide();
    assert.deepEqual(result.calls.at(-1), ["exit"], name);
  }
  // A page DevTools drives opens no window.
  const site = siteWindow();
  run({ extra: MOD, files: MOD_FILE, site, answer: "attach" });
  assert.equal(site.address, undefined);
  // One told so after its window opened closes the window, and DevTools drives it.
  const late = siteWindow();
  const driven = run({
    extra: MOD,
    files: MOD_FILE,
    site: late,
    answer: "attach",
    answerAfterMs: 500
  });
  assert.equal(late.address, "https://site.invalid/");
  tick(driven);
  assert.equal(late.closed, true);
  assert.deepEqual(startOf(driven), []);
  assert.equal(
    driven.calls.some(([name]) => name === "exit"),
    false
  );
});

test("every way a site mod's start goes ends the TV's launch screen once, after what shows next is drawn", () => {
  const shows = (result) => result.calls.filter(([name]) => name === "show").length;
  const exits = (result) => result.calls.filter(([name]) => name === "exit").length;
  // Each way: the launch screen went once, or the app left with it; the last wait never ended it.
  const ended = (result, name, by) => {
    assert.equal(shows(result), by === "exit" ? 0 : 1, name);
    if (by === "exit") assert.equal(exits(result), 1, name);
    else assert.deepEqual(result.logs, ["tizenshelf: ready " + by], name);
    assert.equal(
      result.timers.some(([, ms]) => ms === READY_LATEST_MS),
      by === "exit",
      name
    );
  };
  // The site's window: not before its first paint, which the page looks for (Tizen 5.0 on), or
  // two frames of its page (Paint Timing came with Chromium 60).
  for (const paintTiming of [true, false]) {
    const site = siteWindow({ paintTiming });
    const result = run({ extra: MOD, files: MOD_FILE, site });
    tick(result);
    assert.equal(shows(result), 0, "the window has not drawn yet");
    if (paintTiming) site.paint();
    else {
      site.frame();
      site.load("https://site.invalid/");
      tick(result);
      site.frame();
      site.frame();
    }
    tick(result);
    ended(result, "site window, paint timing " + paintTiming, "site");
  }
  // This page's own screen, at its first frame: no window, the store's handover, DevTools drives
  // it, the failure, an app brought back with an error, an update offer.
  // [world, what ends it]: "page" at the first frame, "start" once the start knows no window opens
  const own = {
    "no window": [{ extra: MOD, files: MOD_FILE, site: null }, "start"],
    "store handover": [{}, "start"],
    "DevTools drives it": [{ answer: "attach" }, "start"],
    "no service": [{ answer: "fail" }, "start"],
    "brought back with an error": [{ launch: { error: "SDB_NO_PORT" } }, "page"],
    "update offer, no window": [{ storage: { "os.offer.TsAAAAAAAA": "1.9.0 de" } }, "start"]
  };
  for (const [name, [world, by]] of Object.entries(own)) ended(run(world), name, by);
  // Told to attach once the window is open: the window closes and this page shows.
  const late = run({
    extra: MOD,
    files: MOD_FILE,
    site: siteWindow(),
    answer: "attach",
    answerAfterMs: 500
  });
  tick(late);
  ended(late, "attach after the window opened", "start");
  // No network: the failure on this page's screen, not a window with the browser's error page.
  const unopened = siteWindow();
  const offline = run({ extra: MOD, files: MOD_FILE, site: unopened, onLine: false });
  tick(offline);
  assert.equal(unopened.address, undefined, "no window without a network");
  assert.equal(offline.screen().title, "Demo could not start");
  ended(offline, "no network", "offline");
  // A page that must leave takes the launch screen with it.
  ended(run({ answer: "leave", storage: { "os.start.TsAAAAAAAA": "5" } }), "leave", "exit");
  // A fault in the page's scripts before it is ready: the failure, on this page's screen.
  const faulty = run({ extra: MOD, files: MOD_FILE, site: siteWindow() });
  faulty.listeners["window:error"][0]();
  assert.equal(faulty.screen().title, "Demo could not start");
  ended(faulty, "fault", "fault");
  faulty.listeners["window:error"][0]();
  assert.equal(shows(faulty), 1, "a later fault changes nothing");
});

test("an update offer shows in the site's window over its start screen, and the site loads after it", () => {
  const site = siteWindow();
  const result = run({
    extra: MOD,
    files: MOD_FILE,
    site,
    storage: { "os.offer.TsAAAAAAAA": "1.9.0 de" }
  });
  const offer = result.window.__tizenshelfOffer;
  // No window opens over a screen already shown: the offer is in the window's first document.
  assert.equal(offer.doc, site.document);
  assert.equal(startShown(site.document.root).title, result.screen().title);
  assert.equal(site.address, undefined, "the offer comes first");
  assert.deepEqual(commands(result), [], "the start waits for the answer");
  site.paint();
  tick(result);
  assert.deepEqual(result.logs, ["tizenshelf: ready site"]);
  offer.later();
  assert.equal(site.address, "https://site.invalid/");
  assert.deepEqual(commands(result), ["TsAAAAAAAA.Svc cmd=begin"]);
  assert.deepEqual(startOf(result), [], "no store, no second start");
});
