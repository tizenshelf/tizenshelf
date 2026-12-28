import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { FakeElement, fakeStorage, startShown } from "./fake-dom.mjs";

// The shipped host.js with a fake of its page, of the site's frame in it and of the Tizen API.
const here = path.dirname(fileURLToPath(import.meta.url));
const bundle = readFileSync(path.join(here, "..", "dist", "host.js"), "utf8");
const MOD = "window.mod = 1;";
const MOD_LATEST_MS = 15000;
const WORDS_LATEST_MS = 5000;
const ANSWER_LATEST_MS = 6000;

function drawnScreen() {
  const root = new FakeElement("div");
  for (const name of ["h1", "p"]) root.appendChild(new FakeElement(name));
  return root;
}

// `reachable`: whether the website answers a question; `answers`: the service's, in turn.
function run({
  atDocumentStart = false,
  answers = [["fresh"]],
  optionsForm = true,
  reachable = false
} = {}) {
  const root = drawnScreen();
  const body = new FakeElement("body");
  const timers = new Map();
  const listeners = {};
  const calls = [];
  const stored = {};
  const frames = [];
  let timerId = 0;
  let focused = true;
  const page = {
    body,
    getElementById: () => root,
    hasFocus: () => focused,
    createElement: (tagName) => {
      const element = new FakeElement(tagName);
      element.focus = () => calls.push("focus frame");
      element.contentWindow = { focus: () => calls.push("focus site") };
      element.contentDocument = { URL: "about:blank" };
      frames.push(element);
      return element;
    }
  };
  const removeChild = body.removeChild.bind(body);
  body.removeChild = (frame) => {
    frame.contentDocument?.leave?.();
    frame.contentWindow = null;
    removeChild(frame);
  };
  const window = {
    __tizenshelfHost: {
      website: "https://site.example/tv",
      script: MOD,
      atDocumentStart,
      service: "TsAAAAAAAA.Svc",
      relauncher: "TsAAAAAAAA.Svc2",
      name: "Demo",
      words: { "start.app.failed": "{name} could not start", "start.app.retry": "Press OK" }
    },
    addEventListener: (name, fn) => (listeners[name] ??= []).push(fn),
    focus: () => {
      calls.push("focus window");
      if (focused) return;
      focused = true;
      listeners.focus.forEach((fn) => fn());
    },
    postMessage(message, target, transfer) {
      if (typeof target !== "string" && !optionsForm) throw new Error("SyntaxError");
      calls.push(["post", message, target, transfer]);
    }
  };
  class XMLHttpRequest {
    static HEADERS_RECEIVED = 2;
    open(method, address) {
      calls.push(method + " " + address);
      this.responseURL = address;
    }
    send() {
      if (!reachable) return this.onerror();
      this.readyState = 2;
      this.status = 200;
      this.onreadystatechange();
    }
    getResponseHeader() {
      return null;
    }
    abort() {}
  }
  vm.runInNewContext(bundle, {
    window,
    URL,
    XMLHttpRequest,
    document: page,
    location: { origin: "https://www.site.example" },
    localStorage: fakeStorage(stored),
    setTimeout: (fn, ms) => {
      timers.set((timerId += 1), [fn, ms]);
      return timerId;
    },
    clearTimeout: (id) => timers.delete(id),
    tizen: {
      ApplicationControl: function (operation, a, b, c, data) {
        this.data = data;
      },
      ApplicationControlData: function (key, value) {
        this.value = value;
      },
      application: {
        launchAppControl: (control, id, ok, fail, reply) => {
          calls.push(id + " " + control.data[0].value[0]);
          const value = reply && answers.shift();
          if (value) reply.onsuccess([{ key: "answer", value }]);
        },
        getCurrentApplication: () => ({ exit: () => calls.push("exit") })
      }
    }
  });
  const tick = (ms) => {
    for (const [id, [fn, after]] of [...timers]) if (after === ms && timers.delete(id)) fn();
  };
  return {
    window,
    page,
    root,
    calls,
    stored,
    timers,
    frames,
    /** The next look at the site's document. */
    look: () => tick(10),
    latest: () => tick(MOD_LATEST_MS),
    wordless: () => tick(WORDS_LATEST_MS),
    unanswered: () => tick(ANSWER_LATEST_MS),
    /** A page that cannot be read has loaded in the frame, and the website was asked. */
    async lose() {
      this.load(null);
      this.look();
      frames.at(-1).onload();
      await new Promise(setImmediate);
    },
    /** The site loads a document; null is one that cannot be read. */
    load(site) {
      const frame = frames.at(-1);
      frame.contentDocument?.leave?.();
      frame.contentDocument = site;
      return site;
    },
    key: (keyCode) => listeners.keydown.forEach((fn) => fn({ keyCode })),
    blur: () => (focused = false)
  };
}

/** A document of the site: the scripts added to it, and what its body shows. */
function siteDocument({ readyState = "interactive", text = "", trustedTypes } = {}) {
  const scripts = [];
  const leaving = [];
  return {
    URL: "https://www.site.example/tv",
    readyState,
    scripts,
    leave: () => leaving.forEach((fn) => fn()),
    documentElement: {},
    head: { appendChild: (script) => scripts.push(script.text) },
    body: { innerText: text },
    fonts: { status: "loaded" },
    createElement: () => ({}),
    defaultView: {
      trustedTypes,
      addEventListener: (name, fn) => name === "pagehide" && leaving.push(fn)
    }
  };
}

const covered = (result) => result.root.style.display !== "none";

test("the mod is added once the site's document is read, and the cover goes at its first text", () => {
  const result = run();
  result.look();
  const site = result.load(siteDocument({ readyState: "loading", text: "early" }));
  result.look();
  assert.deepEqual(site.scripts, []);
  assert.ok(covered(result), "never before the mod is in");
  site.readyState = "interactive";
  site.body.innerText = " ";
  result.look();
  assert.deepEqual(site.scripts, [MOD]);
  assert.ok(covered(result));
  site.body.innerText = "YouTube";
  site.fonts.status = "loading";
  result.look();
  assert.ok(covered(result), "words without their font are not drawn yet");
  site.fonts.status = "loaded";
  result.look();
  assert.ok(!covered(result));
  assert.equal(result.timers.size, 0, "nothing looks or waits while the site runs");
});

test("a loaded site without text is shown after five seconds", () => {
  const result = run();
  result.load(siteDocument());
  result.frames[0].onload();
  assert.ok(covered(result), "its words may still come");
  result.wordless();
  assert.ok(!covered(result));
});

test("a mod for the document's start is added as soon as there is a root", () => {
  const result = run({ atDocumentStart: true });
  const site = result.load(siteDocument({ readyState: "loading" }));
  site.head = null;
  site.documentElement = null;
  result.look();
  const added = [];
  site.documentElement = { appendChild: (script) => added.push(script.text) };
  result.look();
  assert.deepEqual(added, [MOD]);
});

test("a site with trusted types gets the mod through a policy", () => {
  const trustedTypes = {
    createPolicy: (name, rules) => ({
      createScript: (text) => ({ name, text: rules.createScript(text) })
    })
  };
  const result = run();
  const site = result.load(siteDocument({ trustedTypes }));
  result.look();
  assert.equal(site.scripts[0].name, "tizenshelf");
  assert.equal(site.scripts[0].text, MOD);
});

test("each document the site loads has the mod, also after it loads itself again", () => {
  const result = run();
  result.load(siteDocument({ text: "one" }));
  result.look();
  for (const text of ["two", "three"]) {
    const next = result.load(siteDocument({ text }));
    result.look();
    assert.deepEqual(next.scripts, [MOD], text);
    assert.equal(result.timers.size, 0);
  }
  assert.ok(!covered(result), "the start screen does not come back");
});

test("a site that cannot be reached, at the start or later, fails with a way out", async () => {
  const result = run();
  for (const start of ["first", "again"]) {
    await result.lose();
    assert.equal(startShown(result.root).title, "Demo could not start", start);
    assert.equal(result.stored["tizenshelf.failed"], "1");
    assert.equal(result.timers.size, 0);
    assert.equal(result.frames.at(-1).parentNode, null, "the keys are not the site's");
    result.key(13);
    assert.equal(startShown(result.root).title, "");
  }
  assert.equal(result.frames.length, 3);
  result.load(siteDocument({ text: "here" }));
  result.look();
  assert.ok(!covered(result));
  await result.lose();
  assert.ok(covered(result), "a later reload that fails");
  assert.equal(startShown(result.root).title, "Demo could not start");
  result.key(10009);
  assert.equal(result.calls.at(-1), "exit");
});

test("a site that goes to a page of another origin is started again with DevTools", async () => {
  const result = run({ reachable: true, answers: [["fresh"], ["exit", "fresh"]] });
  result.load(siteDocument({ text: "here" }));
  result.look();
  result.calls.length = 0;
  await result.lose();
  assert.ok(covered(result));
  assert.equal(startShown(result.root).title, "", "nothing says that it could not start");
  assert.equal(result.stored["tizenshelf.failed"], "elsewhere");
  assert.deepEqual(
    result.calls.filter((call) => !/^focus/.test(call)),
    ["HEAD https://www.site.example/robots.txt", "TsAAAAAAAA.Svc2 relaunch-debug", "exit"]
  );
});

test("a page of another origin that never ends its load has the same limit as the first one", async () => {
  const result = run({ reachable: true, answers: [["fresh"], ["exit", "fresh"]] });
  result.load(siteDocument({ text: "here" }));
  result.look();
  result.load(null);
  result.look();
  assert.ok(!result.calls.includes("TsAAAAAAAA.Svc2 relaunch-debug"));
  result.latest();
  await new Promise(setImmediate);
  assert.equal(result.calls.at(-2), "TsAAAAAAAA.Svc2 relaunch-debug");
  assert.equal(result.calls.at(-1), "exit");
});

test("an app that he left is not started again", async () => {
  const result = run({ reachable: true });
  result.load(siteDocument({ text: "here" }));
  result.look();
  result.page.hidden = true;
  await result.lose();
  assert.ok(!result.calls.includes("TsAAAAAAAA.Svc2 relaunch-debug"));
  assert.equal(startShown(result.root).title, "Demo could not start");
});

test("a service that does not answer brings no app back: the person has the way out", async () => {
  const result = run({ reachable: true, answers: [["fresh"]] });
  result.load(siteDocument({ text: "here" }));
  result.look();
  await result.lose();
  assert.ok(!result.calls.includes("exit"));
  result.unanswered();
  assert.equal(result.calls.at(-2), "TsAAAAAAAA.Svc2 cancel");
  assert.equal(startShown(result.root).title, "Demo could not start");
  // the same when he goes back while it is asked
  result.key(13);
  await result.lose();
  result.key(10009);
  assert.deepEqual(result.calls.slice(-2), ["TsAAAAAAAA.Svc2 cancel", "exit"]);
});

test("a site whose document never takes the mod fails after 15 s", () => {
  const result = run();
  result.load(siteDocument({ readyState: "loading" }));
  result.look();
  result.latest();
  assert.equal(startShown(result.root).title, "Demo could not start");
});

test("the site has the keys; OK and Back on the host are not for it then", () => {
  const result = run();
  result.load(siteDocument({ text: "here" }));
  result.calls.length = 0;
  result.look();
  assert.deepEqual(result.calls.slice(0, 2), ["focus frame", "focus site"]);
  // the window without the focus takes it, and gives it on
  result.blur();
  result.calls.length = 0;
  result.frames[0].onload();
  assert.deepEqual(result.calls, ["focus window", "focus frame", "focus site"]);
  result.key(10009);
  result.key(13);
  assert.equal(result.frames.length, 1);
  assert.ok(!result.calls.includes("exit"));
});

test("the website's page that goes with the app is not a failed start", () => {
  const result = run();
  result.load(siteDocument({ text: "here" }));
  result.look();
  result.calls.length = 0;
  result.load(null);
  result.look();
  assert.equal(result.stored["tizenshelf.failed"], undefined);
  assert.deepEqual(result.calls, [], "and the app is not started again");
});

test("an engine without the options form of postMessage gets it", () => {
  const result = run({ optionsForm: false });
  result.calls.length = 0;
  result.window.postMessage("a", { targetOrigin: "https://x.example", transfer: ["port"] });
  result.window.postMessage("b");
  result.window.postMessage("c", "*");
  assert.deepEqual(result.calls, [
    ["post", "a", "https://x.example", ["port"]],
    ["post", "b", "/", undefined],
    ["post", "c", "*", undefined]
  ]);
  const modern = run().window;
  assert.match(String(modern.postMessage), /SyntaxError/, "one that has it keeps its own");
});

test("an update the service names while the app runs is kept for the next start", () => {
  const result = run({ answers: [["stale"], ["ask", "1.9.0", "de"]] });
  result.load(siteDocument({ text: "here" }));
  result.look();
  const [[again, after]] = [...result.timers.values()];
  assert.equal(after, 2000);
  again();
  assert.equal(result.stored["tizenshelf.offer"], "1.9.0 de");
  assert.deepEqual(
    result.calls.filter((call) => / /.test(call) && /Svc/.test(call)),
    ["TsAAAAAAAA.Svc notice", "TizenShelf.Svc check", "TsAAAAAAAA.Svc notice"]
  );
});
