import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test, { afterEach } from "node:test";

const require = createRequire(import.meta.url);
const { askSite, refusesFrame } = require("../build/page/ask-site.js");

afterEach(() => delete globalThis.XMLHttpRequest);

test("a site refuses its own pages' frames only when its headers say so", () => {
  const site = new URL("https://tv.site.example/app");
  const cases = [
    [null, null, false],
    ["SAMEORIGIN", null, false],
    ["DENY", null, true],
    ["ALLOW-FROM https://other.example", null, true],
    [null, "default-src 'self'; frame-ancestors 'none'", true],
    [null, "frame-ancestors", true],
    [null, "frame-ancestors https://other.example", true],
    [null, "Frame-Ancestors 'self' https://other.example", false],
    [null, "frame-ancestors https://tv.site.example:443", false],
    [null, "frame-ancestors *.site.example", false],
    [null, "frame-ancestors https:", false],
    // every policy must allow it
    [null, "frame-ancestors 'self', frame-ancestors 'none'", true],
    // and a policy that speaks of frames stands in for the older header
    ["DENY", "frame-ancestors 'self'", false],
    ["DENY", "default-src 'self'", true]
  ];
  for (const [options, policies, refuses] of cases)
    assert.equal(refusesFrame(site, options, policies), refuses, `${options} | ${policies}`);
});

/** A network of one site, which answers HEAD with `headStatus`, or does not answer. */
function network(headStatus) {
  const asked = [];
  globalThis.XMLHttpRequest = class {
    static HEADERS_RECEIVED = 2;
    open(method, address) {
      this.method = method;
      asked.push(method + " " + address);
    }
    getResponseHeader(name) {
      return name === "X-Frame-Options" ? "DENY" : null;
    }
    abort() {
      asked.push("abort");
    }
    send() {
      if (!headStatus) return this.onerror(new Error("offline"));
      this.status = this.method === "HEAD" ? headStatus : 200;
      this.responseURL = "https://www.site.example/tv";
      this.readyState = 2;
      this.onreadystatechange();
    }
  };
  return asked;
}

test("the site is asked where its address ends, with GET when it refuses HEAD", async () => {
  const answer = { origin: "https://www.site.example", refusesFrame: true };
  const plain = network(200);
  assert.deepEqual(await askSite("https://site.example/tv"), answer);
  assert.deepEqual(plain, ["HEAD https://site.example/tv", "abort"]);
  const picky = network(405);
  assert.deepEqual(await askSite("https://site.example/tv"), answer);
  assert.ok(picky.includes("GET https://site.example/tv"));
  network(0);
  await assert.rejects(askSite("https://site.example/tv"), /offline/);
});
