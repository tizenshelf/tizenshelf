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
  // the page loaded hidden: it draws no frame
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
        launchAppControl: (...args) => {
          // as Tizen 3.0 checks them: a callback may be null or left out, not undefined
          if (args.includes(undefined)) throw new Error("TypeMismatchError");
          const [control, appId, ok, fail, reply] = args;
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
// no item with an empty value: Tizen 9 refuses the whole app control
const STORE_START = /^TizenShelf\.App start=TsAAAAAAAA,name=Demo,since=\d+,id=[a-z0-9]+$/;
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
  // the page asks its own service, and before the store: covered, it has no time left
  assert.equal(commands(result)[1], "TsAAAAAAAA.Svc cmd=relaunch-debug");
  assert.match(commands(result)[2], /^TizenShelf\.App /);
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

test("a question the service never answers shows the failure after 15 s, and a later answer changes nothing", () => {
  const silent = run({ answer: "none" });
  assert.equal(silent.timers.length, 1);
  const [wait, ms] = silent.timers.shift();
  assert.equal(ms, 15000);
  wait();
  assert.equal(silent.screen().title, "Demo could not start");
  const late = run({ answerAfterMs: 20000 });
  late.timers.find(([, ms]) => ms === 15000)[0]();
  late.timers.find(([, ms]) => ms === 20000)[0]();
  assert.equal(late.screen().title, "Demo could not start");
  assert.deepEqual(startOf(late), []);
});

test("a start page DevTools does not drive leaves when hidden; Home while it asks opens no store", () => {
  const exits = (result) => result.calls.filter(([name]) => name === "exit").length;
  const asking = run({ answerAfterMs: 1000 });
  asking.hide();
  assert.equal(exits(asking), 0, "the answer decides");
  asking.timers.find(([, ms]) => ms === 1000)[0]();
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

test("a page that asked for its start and is then left by the person takes that back", () => {
  const cancel = "TsAAAAAAAA.Svc cmd=cancel";
  const back = run();
  back.listeners["window:keydown"].forEach((fn) => fn({ keyCode: 10009 }));
  assert.equal(commands(back).at(-1), cancel);
  const home = run({ storeRefuses: true });
  home.hide();
  assert.equal(commands(home).at(-1), cancel);
  const covered = run();
  covered.hide();
  assert.equal(commands(covered).includes(cancel), false, "the store covers it: the start goes on");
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
  assert.ok(result.calls.some(([name]) => name === "exit"));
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
  assert.doesNotMatch(startOf(huge)[0], /icon=/);
  assert.doesNotMatch(
    startOf(run({ iconLoads: false, extra: { "data-icon": "icon.png" } }))[0],
    /icon=/
  );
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

test("every way a site mod's start goes ends the TV's launch screen once, at the page's first frame", () => {
  const shows = (result) => result.calls.filter(([name]) => name === "show").length;
  const exits = (result) => result.calls.filter(([name]) => name === "exit").length;
  const worlds = {
    "store handover": {},
    "DevTools drives it": { answer: "attach" },
    "no service": { answer: "fail" },
    "brought back with an error": { launch: { error: "SDB_NO_PORT" } },
    "update offer": { storage: { "os.offer.TsAAAAAAAA": "1.9.0 de" } }
  };
  for (const [name, world] of Object.entries(worlds)) {
    const result = run(world);
    assert.equal(shows(result), 1, name);
    assert.deepEqual(result.logs, ["tizenshelf: ready page"], name);
    assert.equal(
      result.timers.some(([, ms]) => ms === READY_LATEST_MS),
      false,
      name + ": the last wait never ends it"
    );
  }
  // A page that must leave takes the launch screen with it.
  const leaving = run({ answer: "leave", storage: { "os.start.TsAAAAAAAA": "5" } });
  assert.equal(exits(leaving), 1);
  // A fault in the page's scripts before its first frame: the failure, on this page's screen.
  const faulty = run({ answer: "attach", hidden: true });
  faulty.listeners["window:error"][0]();
  assert.equal(faulty.screen().title, "Demo could not start");
});
