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
const { parseAction, startUiServer, watchSignIn } = require("../build/ui/server.js");
const { privateTempDir, hostIpFor } = require("../build/wire.js");

const here = path.dirname(fileURLToPath(import.meta.url));
const NO_UPDATE = { update: null };

const at = (step, patch = {}) => ({
  ...initialState(),
  step,
  tv: TV,
  hostIp: "192.0.2.18",
  ...patch
});

test("every step renders its words and the metro line marks where the person is", () => {
  const find = renderView(initialState(), NO_UPDATE);
  assert.match(find, /Find your TV/);
  assert.match(find, /<div class="n"><i><\/i><b>Find your TV/);

  const developer = renderView(at("developer-mode"), NO_UPDATE);
  assert.match(developer, /Turn on Developer mode/);
  assert.match(developer, /192\.0\.2\.18/);
  assert.match(developer, /data-copy="192\.0\.2\.18"/);
  assert.match(developer, /<div class="d"><i><\/i><b>Find your TV/);
  assert.match(developer, /<div class="n"><i><\/i><b>Developer mode/);

  const signIn = renderView(
    at("sign-in", { signInUrl: "https://account.example/start?a=1&b=2" }),
    NO_UPDATE
  );
  assert.match(signIn, /href="https:\/\/account\.example\/start\?a=1&amp;b=2"/);
  assert.match(signIn, /<textarea id="answer"/);
  assert.doesNotMatch(signIn, /TizenBrew's certificate/);
  const blocked = renderView(at("sign-in", { signInUrl: null }), NO_UPDATE);
  assert.doesNotMatch(blocked, /Open Samsung sign-in/);
  assert.match(blocked, /data-act="\{&quot;type&quot;:&quot;check&quot;\}">Try again/);

  const install = renderView(at("install", { identity: { validUntil: null } }), NO_UPDATE);
  assert.match(install, /Install TizenShelf<\/button>/);
  assert.match(install, /Makes your certificate/);

  const working = renderView(
    at("install", { busy: "Sending TizenShelf to the TV", progress: { sent: 5, total: 20 } }),
    NO_UPDATE
  );
  assert.match(working, /<progress max="20" value="5">/);
  assert.doesNotMatch(working, /data-act="\{&quot;type&quot;:&quot;install/);

  const done = renderView(
    at("done", { identity: { validUntil: null }, notices: ["Set it back."] }),
    NO_UPDATE
  );
  assert.match(done, /Certificate handed over/);
  assert.match(done, /<div class="vs all">/);

  // Developer mode back to the TV is a step before done, not a note on it.
  const lock = renderView(at("lock"), NO_UPDATE);
  assert.match(lock, /enter <span class="ip">127\.0\.0\.1<\/span> as the Host PC IP/);
  assert.match(lock, /data-act="\{&quot;type&quot;:&quot;check&quot;\}">Check now/);
  assert.doesNotMatch(lock, /<div class="yay">/);
});

test("busy steps show that work is going on and the last step celebrates", () => {
  const searching = renderView(
    { ...initialState(), busy: "Looking for Samsung TVs on your network" },
    NO_UPDATE
  );
  assert.match(searching, /<div class="main" data-step="find">/);
  assert.match(searching, /role="status"><i><\/i>Looking for Samsung TVs/);
  // The action stays in place while the search runs, so nothing on the page jumps.
  assert.match(searching, /<button class="btn" disabled>Search for TVs<\/button>/);

  const signing = renderView(at("install", { busy: "Signing TizenShelf for your TV" }), NO_UPDATE);
  assert.match(signing, /<progress aria-label="Signing TizenShelf for your TV"><\/progress>/);

  assert.match(renderView(at("done"), NO_UPDATE), /<div class="yay">/);
  const phone = renderView(at("developer-mode", { device: "phone" }), NO_UPDATE);
  assert.match(phone, /enter this phone's address/);
  assert.doesNotMatch(phone, /computer/);
  assert.match(renderView(at("find"), NO_UPDATE), /installs from this computer/);
  assert.match(renderPage(initialState(), NO_UPDATE), /<div id="app" data-step="find">/);
});

test("what comes from the TV or the network is escaped", () => {
  const evil = { ...TV, name: '<img src=x onerror="alert(1)">', model: "<b>" };
  const view = renderView(
    { ...initialState(), tvs: [evil], problem: { code: "X", message: "<script>1</script>" } },
    { update: { version: "v9<", url: "https://github.com/a/b?x=1&y=2" } }
  );
  assert.doesNotMatch(view, /<img|<script/);
  assert.match(view, /&lt;b&gt;/);
  assert.match(view, /v9&lt;/);
  assert.equal(escapeHtml("a&b"), "a&amp;b");
});

test("every colour and size comes from the tokens module", () => {
  for (const name of ["style.ts", "page.ts", "client.ts", "server.ts"]) {
    const source = fs.readFileSync(path.join(here, "..", "src", "ui", name), "utf8");
    assert.doesNotMatch(source, /#[0-9a-fA-F]{3,8}\b/, name + " has a colour of its own");
    assert.doesNotMatch(source, /\brgba?\(/, name + " has a colour of its own");
    assert.doesNotMatch(source, /\d\s*(px|em|rem)\b/, name + " has a size of its own");
  }
  const page = renderPage(initialState(), NO_UPDATE);
  assert.match(page, /<link rel="stylesheet" href="style.css">/);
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
  const ui = await startUiServer({ engine, token: "t0k3n", fontUrl: null, update: () => null });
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
    const ui = await startUiServer({ engine, token: "abc", fontUrl: null, update: () => null });
    try {
      assert.match((await request(ui.url + "view")).text, /Turn on Developer mode/);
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
    at("install", { problem: { code: "INSTALL_REFUSED_AUTHOR", message: "x" } }),
    NO_UPDATE
  );
  assert.match(asked, /Remove it and install/);
  assert.doesNotMatch(asked, /&quot;install&quot;/);
  assert.deepEqual(parseAction('{"type":"replace"}'), { type: "replace" });
});
