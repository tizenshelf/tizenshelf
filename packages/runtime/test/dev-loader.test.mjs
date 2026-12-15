import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { FakeElement, startShown } from "./fake-dom.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const built = path.join(here, "..", "dist", "dev-loader.js");
const bundle = readFileSync(built, "utf8");

const ATTRS = {
  src: "tizenshelf/dev-loader.js",
  "data-dev-url": "http://192.0.2.9:4567",
  "data-app-path": "app/index.html",
  "data-name": "DEV Mod",
  "data-keys": "MediaPlay,MediaPause"
};

// `answer` is the hello's status, "error", or a list of events the request sees in order.
function run({ answer = 200, attrs = ATTRS, others = [], status = true, tizen } = {}) {
  const root = status ? new FakeElement("div") : null;
  const out = {
    replaced: [],
    requests: [],
    listeners: {},
    keys: [],
    get status() {
      return root ? startShown(root).title : "";
    }
  };
  const script = { getAttribute: (name) => attrs[name] ?? null };
  const other = (src) => ({ getAttribute: (name) => (name === "src" ? src : null) });
  class XMLHttpRequest {
    open(method, url) {
      out.requests.push(method + " " + url);
    }
    send() {
      const events = Array.isArray(answer) ? answer : [answer];
      events.forEach((event) => {
        if (event === "error") this.onerror();
        else if (event === "timeout") this.ontimeout();
        else {
          this.status = event;
          this.onload();
        }
      });
    }
  }
  const context = {
    document: {
      getElementsByTagName: () => [script, ...others.map(other)],
      getElementById: (id) => (id === "os-start" ? root : null),
      createElement: (tagName) => new FakeElement(tagName),
      addEventListener: (type, fn) => (out.listeners[type] = fn),
      removeEventListener: (type) => delete out.listeners[type]
    },
    location: { replace: (url) => out.replaced.push(url) },
    XMLHttpRequest,
    ...(tizen === null
      ? {}
      : {
          tizen: tizen ?? {
            tvinputdevice: { registerKeyBatch: (keys) => out.keys.push(...keys) }
          }
        })
  };
  vm.runInNewContext(bundle, { ...context, exports: {} }, { filename: built });
  return out;
}

test("the dev loader greets the dev server, then opens the module's page from it", () => {
  const out = run();
  assert.deepEqual(out.requests, ["GET http://192.0.2.9:4567/__tizenshelf/hello"]);
  assert.deepEqual(out.replaced, ["http://192.0.2.9:4567/app/index.html"]);
  assert.deepEqual(out.keys, ["MediaPlay", "MediaPause"]);
});

test("when the computer cannot be reached it says so and OK tries again", () => {
  const out = run({ answer: "error" });
  assert.deepEqual(out.replaced, []);
  assert.match(out.status, /Cannot reach http:\/\/192\.0\.2\.9:4567.*firewall/);
  out.listeners.keydown({ keyCode: 13 });
  assert.equal(out.requests.length, 2);
});

test("only OK retries; a second failure of the same attempt shows the message once", () => {
  const out = run({ answer: ["error", "timeout"] });
  assert.equal(Object.keys(out.listeners).length, 1);
  out.listeners.keydown({ keyCode: 37 });
  assert.equal(out.requests.length, 1);
  assert.ok(out.listeners.keydown, "a key other than OK leaves the retry waiting");
});

test("a hello that is not 200 is a failure, and a late answer after it changes nothing", () => {
  const out = run({ answer: [503, 200] });
  assert.deepEqual(out.replaced, []);
  assert.match(out.status, /Cannot reach/);
});

test("its own script tag is the last one naming dev-loader.js; others are ignored", () => {
  const out = run({ others: [null, "app.js"] });
  assert.deepEqual(out.replaced, ["http://192.0.2.9:4567/app/index.html"]);
});

test("without its script tag the loader does nothing", () => {
  const out = run({ attrs: { src: "other.js" } });
  assert.deepEqual(out.requests, []);
});

test("missing attributes, no status line and no keys still reach the server", () => {
  const out = run({ attrs: { src: "tizenshelf/dev-loader.js" }, status: false });
  assert.deepEqual(out.requests, ["GET /__tizenshelf/hello"]);
  assert.deepEqual(out.replaced, ["/"]);
  assert.deepEqual(out.keys, []);
});

test("keys the TV refuses, or no tizen at all, do not stop the loader", () => {
  const refusing = run({
    tizen: {
      tvinputdevice: {
        registerKeyBatch: () => {
          throw new Error("unknown key");
        }
      }
    }
  });
  assert.equal(refusing.replaced.length, 1);
  assert.equal(run({ tizen: null }).replaced.length, 1);
});
