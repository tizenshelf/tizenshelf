import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { tempDir } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const {
  startPhoneServer,
  lanAddress,
  CODE_TTL_MS,
  PHONE_PORT,
  sixDigits
} = require("../build/service/phone-server.js");
const { createPhones } = require("../build/service/phones.js");

const TV = { name: "Samsung QN90C", page: "home", app: "", letters: "" };
/** What every start needs; `now` is the clock's milliseconds. */
const basics = (now = () => 0) => ({
  widgetDir: tempDir("os-phone-"),
  address: "127.0.0.1",
  port: 0,
  now,
  phones: createPhones({
    dir: tempDir("os-phones-"),
    now: () => new Date(now()),
    makeDigits: sixDigits
  }),
  state: () => ({}),
  tv: () => TV,
  subscribe: () => () => undefined,
  install: async () => {},
  stop: () => false,
  log: () => {}
});

async function start(extra = {}) {
  const widgetDir = tempDir("os-phone-");
  mkdirSync(path.join(widgetDir, "phone"));
  writeFileSync(path.join(widgetDir, "phone", "index.html"), "<p>phone</p>");
  let clock = 1000000;
  const installs = [];
  const listeners = [];
  const events = [];
  const phone = startPhoneServer({
    ...basics(() => clock),
    widgetDir,
    state: () => ({
      apps: [{ entryId: "demo-app", status: "installed", version: "1.0.0", counter: 7 }],
      queue: [],
      catalog: { entries: [{ id: "demo-app" }], fetchedAt: "x" },
      settings: { language: "en" },
      certificate: { present: true }
    }),
    subscribe: (listener) => {
      listeners.push(listener);
      return () => listeners.includes(listener) && listeners.splice(listeners.indexOf(listener), 1);
    },
    install: async (id, agreed) => {
      installs.push(agreed ? id + " yes" : id);
      if (id === "taken-app") throw Object.assign(new Error("x"), { code: "JOB_RUNNING" });
    },
    emit: (event) => events.push(event),
    ready: async () => true,
    ...extra
  });
  assert.equal(await phone.ready, true);
  const base = new URL(phone.url);
  return { phone, base, installs, listeners, events, tick: (ms) => (clock += ms) };
}

function call(ctx, { method = "GET", route = "", cookie, body, headers = {}, raw, from }) {
  return new Promise((resolve, reject) => {
    const request = http.request(
      {
        host: "127.0.0.1",
        localAddress: from,
        port: ctx.phone.port,
        path: raw ?? ctx.base.pathname + route,
        method,
        headers: { ...(cookie ? { Cookie: cookie } : {}), ...headers }
      },
      (response) => {
        const chunks = [];
        response.on("data", (c) => chunks.push(c));
        response.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let json;
          try {
            json = JSON.parse(text);
          } catch {
            json = null;
          }
          resolve({ status: response.statusCode, headers: response.headers, text, json });
        });
      }
    );
    request.on("error", reject);
    request.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

const pairWith = (ctx, code) => call(ctx, { method: "POST", route: "pair", body: { code } });
async function paired(ctx) {
  const reply = await pairWith(ctx, ctx.phone.code);
  assert.equal(reply.status, 200);
  return reply.headers["set-cookie"][0].split(";")[0];
}

test("the code uses the allowed alphabet and the url holds six random digits and the tv address", async () => {
  const ctx = await start();
  assert.match(ctx.phone.code, /^[A-HJ-NP-Z2-9]{4}$/);
  assert.match(ctx.phone.url, /^http:\/\/127\.0\.0\.1:\d+\/[0-9]{6}\/$/);
  const paths = new Set([ctx.base.pathname]);
  const others = [];
  for (let i = 0; i < 3; i += 1) {
    const other = await start();
    others.push(other);
    paths.add(other.base.pathname);
  }
  assert.equal(paths.size, 4, "each TV has its own path");
  assert.equal((await call(ctx, { raw: "/p/0000000000000000/" })).status, 404);
  // the address as the TV shows it, with its space or without the last slash, leads to the page
  const spaced = ctx.base.pathname.replace(/^(....)/, "$1%20");
  for (const raw of [ctx.base.pathname, spaced].flatMap((path) => [path.slice(0, -1), path])) {
    if (raw === ctx.base.pathname) continue;
    const reply = await call(ctx, { raw });
    assert.deepEqual([reply.status, reply.headers.location], [302, ctx.base.pathname], raw);
  }
  ctx.phone.close();
  for (const other of others) other.phone.close();
});

test("six digits are the decimal digits of random hex, drawn again while too few", () => {
  const draws = ["abcdefabcdef1a2b", "c3d4e5f6a7b8c9d0"];
  assert.equal(
    sixDigits(() => Buffer.from(draws.shift(), "hex")),
    "123456"
  );
  assert.match(sixDigits(), /^[0-9]{6}$/);
});

test("an address typed wrong leads to one page that says so, and gives nothing else", async () => {
  const ctx = await start();
  const right = ctx.base.pathname.slice(1, 7);
  const near = right.slice(0, 5);
  for (const raw of ["/", "/?x", "/" + near, "/" + right + "1", wrongPath(ctx)]) {
    const reply = await call(ctx, { raw });
    assert.deepEqual([reply.status, reply.headers.location, reply.text], [302, "/0/", ""], raw);
  }
  // its files come without a guess being counted; nothing else is there
  for (let i = 0; i < 6; i += 1) assert.equal((await call(ctx, { raw: "/0/" })).status, 200);
  assert.equal((await call(ctx, { route: "state" })).status, 401);
  for (const ask of [
    { raw: "/0/state" },
    { raw: "/index.html" },
    { raw: "/", method: "POST", body: {} }
  ])
    assert.equal((await call(ctx, ask)).status, 404);
  // locked out: the page is still there, and six digits get the page that says how long to wait
  assert.equal((await call(ctx, { raw: "/" + near })).headers.location, "/0/");
  assert.equal((await call(ctx, { route: "state" })).status, 429);
  assert.equal((await call(ctx, { raw: "/0/" })).status, 200);
  assert.equal((await call(ctx, { raw: "/" + near })).headers.location, "/0/");
  for (const path of [ctx.base.pathname, wrongPath(ctx)])
    assert.equal((await call(ctx, { raw: path.slice(0, -1) })).headers.location, path);
  ctx.phone.close();
});

/** A path of six digits that is not the page's. */
const wrongPath = (ctx) =>
  "/" + String(1e6 + ((Number(ctx.base.pathname.slice(1, 7)) + 1) % 1e6)).slice(1) + "/";

test("five wrong paths lock that address for a minute, even for the right path and code", async () => {
  const ctx = await start();
  // a browser's own asks are not guesses
  for (let i = 0; i < 6; i += 1)
    assert.equal((await call(ctx, { raw: "/favicon.ico" })).status, 404);
  assert.equal((await call(ctx, {})).status, 200);
  for (let i = 0; i < 5; i += 1)
    assert.equal((await call(ctx, { raw: wrongPath(ctx) })).status, 302);
  ctx.tick(12 * 1000);
  const page = await call(ctx, { route: "state" });
  assert.equal(page.status, 429);
  assert.equal(page.headers["retry-after"], "48", "the true rest of the minute");
  assert.deepEqual(page.json, { code: "TOO_MANY", seconds: 48 });
  assert.equal((await pairWith(ctx, ctx.phone.code)).status, 429);
  // the same answers either way: the page itself, which says how long to wait, and nothing else
  for (const route of ["", "state"]) {
    const right = await call(ctx, { route });
    const wrong = await call(ctx, { raw: wrongPath(ctx) + route });
    assert.deepEqual([wrong.status, wrong.text], [right.status, right.text]);
    assert.equal(right.status, route === "" ? 200 : 429);
  }
  // another address is not locked
  assert.equal((await call(ctx, { from: "127.0.0.2" })).status, 200);
  ctx.tick(48 * 1000);
  assert.equal((await call(ctx, { route: "state" })).status, 401);
  assert.equal((await pairWith(ctx, ctx.phone.code)).status, 200);
  ctx.phone.close();
});

test("wrong paths from many addresses lock no one else: a phone still opens the page and pairs", async () => {
  const ctx = await start();
  const code = ctx.phone.code;
  for (let host = 2; host <= 6; host += 1) {
    const from = "127.0.0." + String(host);
    for (let i = 0; i < 4; i += 1)
      assert.equal((await call(ctx, { raw: wrongPath(ctx), from })).status, 302);
  }
  assert.equal((await call(ctx, {})).status, 200);
  assert.equal(ctx.phone.code, code, "the code on the TV stays");
  assert.equal((await pairWith(ctx, code)).status, 200);
  // a fifth wrong path still locks the address that guesses, for the right path too
  const from = "127.0.0.2";
  assert.equal((await call(ctx, { raw: wrongPath(ctx), from })).status, 302);
  assert.equal((await call(ctx, { route: "state", from })).status, 429);
  ctx.phone.close();
});

test("wrong codes from many addresses change the code and lock everyone but a paired phone", async () => {
  const ctx = await start();
  const cookie = await paired(ctx);
  const code = ctx.phone.code;
  for (let host = 2; host <= 6; host += 1) {
    for (let i = 0; i < 4; i += 1) {
      const reply = await call(ctx, {
        method: "POST",
        route: "pair",
        body: { code: "ZZZZ" },
        from: "127.0.0." + String(host)
      });
      assert.equal(reply.status, 403);
    }
  }
  assert.equal((await call(ctx, { route: "state", from: "127.0.0.9" })).status, 429);
  assert.notEqual(ctx.phone.code, code, "the code changed");
  // the phone already paired goes on
  assert.equal((await call(ctx, { route: "state", cookie })).status, 200);
  ctx.tick(60 * 1000);
  assert.equal((await call(ctx, { from: "127.0.0.9" })).status, 200);
  ctx.phone.close();
});

test("serves the page files without a session and nothing else", async () => {
  const ctx = await start();
  const page = await call(ctx, {});
  assert.equal(page.status, 200);
  assert.match(
    page.headers["content-security-policy"],
    /default-src 'none'.*frame-ancestors 'none'/
  );
  assert.equal((await call(ctx, { route: "../../etc/passwd" })).status, 401);
  assert.equal((await call(ctx, { route: "phone.js" })).status, 404); // listed but not built here
  ctx.phone.close();
});

test("a code pairs once; the old code and a second phone's reuse fail (Review Focus 1)", async () => {
  const ctx = await start();
  const first = ctx.phone.code;
  const cookie = await paired(ctx);
  assert.match(cookie, /^os_phone=[0-9a-f]{64}$/);
  assert.equal(ctx.phone.paired, 1);
  assert.notEqual(ctx.phone.code, first);
  assert.equal((await pairWith(ctx, first)).status, 403);
  assert.equal((await pairWith(ctx, ctx.phone.code.toLowerCase())).status, 200);
  assert.equal(ctx.phone.paired, 2);
  // what kind of phone paired last, for the TV's box: no model, Android hides it over http
  assert.equal(ctx.phone.device, "");
  const android = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/131.0 Mobile";
  const reply = await call(ctx, {
    method: "POST",
    route: "pair",
    body: { code: ctx.phone.code },
    headers: { "User-Agent": android }
  });
  assert.equal(reply.status, 200);
  assert.equal(ctx.phone.device, "android");
  ctx.phone.close();
});

test("the cookie is HttpOnly and SameSite=Strict, scoped to the path", async () => {
  const ctx = await start();
  const reply = await pairWith(ctx, ctx.phone.code);
  const header = reply.headers["set-cookie"][0];
  assert.match(header, /HttpOnly/);
  assert.match(header, /SameSite=Strict/);
  assert.ok(header.includes("Path=" + ctx.base.pathname));
  assert.match(header, /Max-Age=2592000;/, "thirty days");
  ctx.phone.close();
});

test("a code expires after ten minutes and a new one is shown", async () => {
  const ctx = await start();
  const old = ctx.phone.code;
  ctx.tick(CODE_TTL_MS - 1);
  assert.equal(ctx.phone.code, old);
  ctx.tick(1);
  const fresh = ctx.phone.code;
  assert.equal((await pairWith(ctx, old === fresh ? "ZZZZ" : old)).status, 403);
  assert.equal((await pairWith(ctx, ctx.phone.code)).status, 200);
  ctx.phone.close();
});

test("the TV hears of a new code the moment the last one expires, so the code it shows pairs", async () => {
  // the expiry timers, run by hand (node:test on Node 18, which CI also runs, has no mock timers)
  const expiries = [];
  const real = globalThis.setTimeout;
  globalThis.setTimeout = (run, ms, ...rest) =>
    ms === CODE_TTL_MS ? (expiries.push(run), { unref: () => {} }) : real(run, ms, ...rest);
  try {
    const ctx = await start();
    const shown = ctx.phone.code;
    ctx.tick(CODE_TTL_MS);
    expiries.at(-1)();
    assert.deepEqual(ctx.events, [{ type: "catalog", data: { phone: true } }]);
    assert.notEqual(ctx.phone.code, shown);
    assert.equal((await pairWith(ctx, ctx.phone.code)).status, 200);
    // the next phone needs the code after this one: the TV hears of it too
    assert.equal(ctx.events.length, 2);
    ctx.phone.close();
  } finally {
    globalThis.setTimeout = real;
  }
});

test("five wrong codes lock that address for a minute, even for the right code", async () => {
  const ctx = await start();
  for (let i = 0; i < 5; i += 1) assert.equal((await pairWith(ctx, "ZZZZ")).status, 403);
  const locked = await pairWith(ctx, ctx.phone.code);
  assert.equal(locked.status, 429);
  assert.equal(locked.headers["retry-after"], "60");
  ctx.tick(60 * 1000);
  assert.equal((await pairWith(ctx, ctx.phone.code)).status, 200);
  ctx.phone.close();
});

test("wrong codes from many addresses lock pairing for everyone for a minute", async () => {
  const ctx = await start();
  // Four wrong codes from each of five addresses: no address is locked, but the network is guessing.
  for (let host = 2; host <= 6; host += 1) {
    for (let i = 0; i < 4; i += 1) {
      const reply = await call(ctx, {
        method: "POST",
        route: "pair",
        body: { code: "ZZZZ" },
        from: "127.0.0." + String(host)
      });
      assert.equal(reply.status, 403);
    }
  }
  const locked = await call(ctx, {
    method: "POST",
    route: "pair",
    body: { code: ctx.phone.code },
    from: "127.0.0.9"
  });
  assert.equal(locked.status, 429);
  ctx.tick(60 * 1000);
  assert.equal((await pairWith(ctx, ctx.phone.code)).status, 200);
  ctx.phone.close();
});

test("wrong codes older than a minute do not add up", async () => {
  const ctx = await start();
  for (let i = 0; i < 4; i += 1) await pairWith(ctx, "ZZZZ");
  ctx.tick(61 * 1000);
  for (let i = 0; i < 4; i += 1) await pairWith(ctx, "ZZZZ");
  assert.equal((await pairWith(ctx, ctx.phone.code)).status, 200);
  ctx.phone.close();
});

test("everything but the page and pairing needs the session", async () => {
  const ctx = await start();
  for (const route of ["state", "events"]) {
    assert.equal((await call(ctx, { route })).status, 401, route);
  }
  assert.equal((await call(ctx, { method: "POST", route: "install", body: {} })).status, 401);
  assert.equal(
    (await call(ctx, { route: "state", cookie: "os_phone=" + "0".repeat(64) })).status,
    401
  );
  ctx.phone.close();
});

test("state is trimmed: no settings, certificate or install counters", async () => {
  const ctx = await start();
  const cookie = await paired(ctx);
  const reply = await call(ctx, { route: "state", cookie });
  assert.equal(reply.status, 200);
  assert.deepEqual(Object.keys(reply.json).sort(), [
    "apps",
    "catalog",
    "failures",
    "icons",
    "mine",
    "queue",
    "screenshots",
    "tv"
  ]);
  assert.deepEqual(reply.json.icons, {});
  assert.deepEqual(reply.json.tv, TV);
  assert.deepEqual(reply.json.apps[0], {
    entryId: "demo-app",
    status: "installed",
    version: "1.0.0",
    updateVersion: null
  });
  assert.deepEqual(reply.json.catalog, { entries: [{ id: "demo-app" }] });
  ctx.phone.close();
});

test("install is queued by entry id; bad ids and a running job are refused", async () => {
  const ctx = await start();
  const cookie = await paired(ctx);
  const post = (body) => call(ctx, { method: "POST", route: "install", cookie, body });
  assert.equal((await post({ entryId: "demo-app" })).status, 200);
  assert.equal((await post({ entryId: "demo-app", agreed: true })).status, 200);
  assert.equal((await post({ entryId: "demo-app", agreed: "yes" })).status, 200);
  assert.deepEqual(ctx.installs, ["demo-app", "demo-app yes", "demo-app"]);
  assert.equal((await post({ entryId: "../x" })).status, 400);
  assert.equal((await post({})).status, 400);
  assert.equal((await post({ entryId: "taken-app" })).status, 409);
  ctx.phone.close();
});

test("undo, remove, update, policy, settings and the store's own api have no route", async () => {
  const ctx = await start();
  const cookie = await paired(ctx);
  for (const route of [
    "undo",
    "remove",
    "update",
    "policy",
    "settings",
    "health",
    "catalog/refresh"
  ]) {
    for (const method of ["GET", "POST"]) {
      const reply = await call(ctx, {
        method,
        route,
        cookie,
        body: method === "POST" ? { entryId: "demo-app" } : undefined
      });
      assert.equal(reply.status, 404, method + " " + route);
    }
  }
  assert.deepEqual(ctx.installs, []);
  ctx.phone.close();
});

/** The phone's event stream: `next(name)` waits for the next event of that name, `ended` for its end. */
function listen(ctx, cookie) {
  const seen = [];
  const waits = [];
  const look = () => {
    for (const wait of waits.slice()) {
      const at = seen.findIndex(([name]) => name === wait.name);
      if (at < 0) continue;
      waits.splice(waits.indexOf(wait), 1);
      wait.resolve(seen.splice(at, 1)[0][1]);
    }
  };
  const stream = {
    next: (name) => new Promise((resolve) => (waits.push({ name, resolve }), look()))
  };
  stream.ended = new Promise((resolve, reject) => {
    const request = http.request(
      {
        host: "127.0.0.1",
        port: ctx.phone.port,
        path: ctx.base.pathname + "events",
        headers: { Cookie: cookie }
      },
      (response) => {
        let text = "";
        response.on("data", (chunk) => {
          text += chunk;
          const parts = text.split("\n\n");
          text = parts.pop();
          for (const part of parts) {
            const [, name, data] = /^event: (\w+)\ndata: (.*)$/.exec(part);
            seen.push([name, JSON.parse(data)]);
          }
          look();
        });
        response.on("end", () => resolve(seen.map(([name]) => name)));
      }
    );
    request.on("error", reject);
    stream.close = () => request.destroy();
    request.end();
  });
  stream.ended.catch(() => {});
  return stream;
}

test("a paired phone hears of jobs, of a changed state and of the TV; of nothing else", async () => {
  const ctx = await start();
  const stream = listen(ctx, await paired(ctx));
  await stream.next("alive");
  for (const listener of ctx.listeners) {
    listener({ type: "notice", data: { secret: 1 } });
    listener({ type: "phone", data: { search: "secret" } });
    listener({ type: "queue", data: { entryId: "demo-app", step: "queued" } });
    listener({ type: "catalog", data: { secret: 1 } });
  }
  ctx.phone.tvChanged();
  assert.deepEqual(await stream.next("queue"), { entryId: "demo-app", step: "queued" });
  assert.deepEqual(await stream.next("state"), {});
  assert.deepEqual(await stream.next("tv"), TV);
  ctx.phone.close();
  assert.deepEqual(await stream.ended, ["closed"], "the last word, and nothing more");
});

test("the TV hears who has the page open, each time that changes", async () => {
  const ctx = await start();
  const told = () => ctx.events.filter((e) => e.type === "phone").length;
  const pairAs = async (agent) => {
    const body = { code: ctx.phone.code };
    const headers = { "User-Agent": agent };
    const reply = await call(ctx, { method: "POST", route: "pair", body, headers });
    return reply.headers["set-cookie"][0].split(";")[0];
  };
  const android = await pairAs("Mozilla/5.0 (Linux; Android 10; K)");
  const iphone = await pairAs("Mozilla/5.0 (iPhone; CPU iPhone OS 19_0)");
  assert.deepEqual([ctx.phone.here, told()], [[], 0], "let in, the page not open yet");
  assert.deepEqual(ctx.phone.known, ["iphone", "android"]);
  const one = listen(ctx, android);
  await one.next("alive");
  assert.deepEqual([ctx.phone.here, told()], [["android"], 1]);
  const second = listen(ctx, android);
  await second.next("alive");
  assert.equal(told(), 1, "a second tab of the same phone is no news");
  const other = listen(ctx, iphone);
  await other.next("alive");
  assert.deepEqual([ctx.phone.here, told()], [["iphone", "android"], 2]);
  await call(ctx, { method: "POST", route: "leave", cookie: iphone });
  await other.ended;
  assert.deepEqual([ctx.phone.here, told()], [["android"], 3]);
  ctx.phone.close();
});

test("a phone stays in over a restart, for 30 days without use; the TV keeps only a hash", async () => {
  let now = 1000000;
  const dir = tempDir("os-phones-");
  const phones = () => createPhones({ dir, now: () => new Date(now), makeDigits: sixDigits });
  const again = () => start({ phones: phones(), now: () => now });
  const first = await again();
  const cookie = await paired(first);
  const kept = readFileSync(dir + "/phones.json", "utf8");
  assert.ok(!kept.includes(cookie.split("=")[1]));
  first.phone.close();
  const days = async (n) => {
    now += n * 86400000;
    const ctx = await again();
    assert.equal(ctx.base.pathname, first.base.pathname, "the same address");
    const reply = await call(ctx, { route: "state", cookie });
    ctx.phone.close();
    return [reply.status, (reply.headers["set-cookie"] ?? []).join().includes(cookie)];
  };
  assert.deepEqual(await days(0), [200, false]);
  assert.deepEqual(await days(29), [200, true], "used: thirty more days, in the browser too");
  assert.deepEqual(await days(29), [200, true]);
  assert.deepEqual(await days(30), [401, false], "a guest who does not come back is forgotten");
});

test("Forget phones ends every phone at once, and the old address leads nowhere", async () => {
  const ctx = await start();
  const cookie = await paired(ctx);
  const stream = listen(ctx, cookie);
  await stream.next("alive");
  const { code } = ctx.phone;
  ctx.phone.forget();
  assert.deepEqual(await stream.ended, ["forgotten"]);
  assert.notEqual(ctx.phone.url, ctx.base.href);
  assert.notEqual(ctx.phone.code, code);
  const asks = [
    { route: "state" },
    { route: "events" },
    { method: "POST", route: "install", body: { entryId: "demo-app" } },
    { raw: new URL(ctx.phone.url).pathname + "state" }
  ];
  const answers = [];
  for (const ask of asks) answers.push((await call(ctx, { ...ask, cookie })).status);
  assert.deepEqual(answers, [404, 404, 404, 401], "neither the old address nor the old cookie");
  assert.deepEqual(ctx.installs, []);
  ctx.phone.close();
});

test("a phone leaves by itself, and the ninth phone takes the place of the one longest away", async () => {
  const ctx = await start();
  const cookies = [];
  for (let i = 0; i < 2; i += 1) cookies.push(await paired(ctx));
  const oldest = listen(ctx, cookies[0]);
  const leaving = listen(ctx, cookies[1]);
  await Promise.all([oldest.next("alive"), leaving.next("alive")]);
  const reply = await call(ctx, { method: "POST", route: "leave", cookie: cookies[1] });
  assert.match(reply.headers["set-cookie"][0], /^os_phone=;.*Max-Age=0;/);
  assert.deepEqual(await leaving.ended, ["forgotten"]);
  const status = async (cookie) => (await call(ctx, { route: "state", cookie })).status;
  assert.deepEqual([await status(cookies[0]), await status(cookies[1])], [200, 401]);
  for (let i = 0; i < 8; i += 1) await paired(ctx);
  assert.deepEqual(await oldest.ended, ["forgotten"]);
  ctx.phone.close();
});

test("a phone stops only the download that it started", async () => {
  const stopped = [];
  const ctx = await start({ stop: (id) => stopped.push(id) > 0 });
  const [mine, other] = [await paired(ctx), await paired(ctx)];
  const post = (route, cookie, entryId) =>
    call(ctx, { method: "POST", route, cookie, body: { entryId } });
  await post("install", mine, "demo-app");
  assert.deepEqual((await call(ctx, { route: "state", cookie: mine })).json.mine, ["demo-app"]);
  assert.deepEqual((await call(ctx, { route: "state", cookie: other })).json.mine, []);
  assert.equal((await post("stop", other, "demo-app")).json.code, "NOT_STOPPED");
  assert.equal((await post("stop", mine, "constructor")).json.code, "NOT_STOPPED");
  assert.deepEqual(stopped, []);
  assert.equal((await post("stop", mine, "demo-app")).status, 200);
  assert.deepEqual(stopped, ["demo-app"]);
  ctx.phone.close();
});

test("words for Search: plain and short, ten a second, and only on Home and Search", async () => {
  let page = "search";
  const ctx = await start({ tv: () => ({ ...TV, page }) });
  const cookie = await paired(ctx);
  const type = (text) => call(ctx, { method: "POST", route: "search", cookie, body: { text } });
  const typed = () => ctx.events.filter((e) => e.type === "phone").map((e) => e.data.search);
  await type(" <b>\u202etwi\n" + "x".repeat(99));
  assert.deepEqual(typed(), ["<b>twi " + "x".repeat(33)]);
  assert.equal((await type(7)).status, 400);
  page = "settings";
  assert.equal((await type("quiet")).status, 200);
  assert.equal(typed().length, 1, "nothing for another screen");
  page = "home";
  for (let i = 0; i < 8; i += 1) await type("a" + i);
  assert.equal((await type("too much")).json.code, "TOO_FAST");
  ctx.tick(1000);
  await type("");
  assert.equal(typed().length, 10);
  assert.equal(typed().at(-1), "", "the text can be taken away");
  ctx.phone.close();
});

test("a phone that opens many streams keeps the last sixteen", async () => {
  const ctx = await start();
  const cookie = await paired(ctx);
  const streams = [];
  for (let i = 0; i < 17; i += 1) {
    streams.push(listen(ctx, cookie));
    await streams[i].next("alive");
  }
  assert.deepEqual(await streams[0].ended, []);
  assert.equal(ctx.listeners.length, 16);
  ctx.phone.close();
});

test("a foreign origin or host is refused, even with a session", async () => {
  const ctx = await start();
  const cookie = await paired(ctx);
  assert.equal(
    (await call(ctx, { route: "state", cookie, headers: { Origin: "http://evil.example" } }))
      .status,
    404
  );
  assert.equal(
    (await call(ctx, { route: "state", cookie, headers: { Host: "evil.example" } })).status,
    404
  );
  // a page on the same TV's other port, and one with no origin of its own (a file, a sandbox)
  for (const Origin of ["http://127.0.0.1:8001", "null"]) {
    for (const route of ["install", "stop", "search", "leave", "pair"]) {
      const body = { entryId: "demo-app", text: "x", code: ctx.phone.code };
      const reply = await call(ctx, { method: "POST", route, cookie, body, headers: { Origin } });
      assert.equal(reply.status, 404, Origin + " " + route);
    }
  }
  assert.deepEqual(ctx.installs, []);
  assert.equal((await call(ctx, { route: "state", cookie })).status, 200, "still in");
  ctx.phone.close();
});

test("lanAddress skips loopback and picks the first IPv4", () => {
  assert.equal(
    lanAddress({
      lo: [{ address: "127.0.0.1", family: "IPv4", internal: true }],
      eth0: [
        { address: "fe80::1", family: "IPv6", internal: false },
        { address: "192.0.2.10", family: "IPv4", internal: false }
      ]
    }),
    "192.0.2.10"
  );
  assert.equal(lanAddress({}), null);
  // An interface without addresses, and the numeric family older Nodes report.
  assert.equal(
    lanAddress({ wlan0: undefined, eth1: [{ address: "192.0.2.11", family: 4, internal: false }] }),
    "192.0.2.11"
  );
});

test("a paired phone gets the kept icons by their hash, and nothing else by that route", async () => {
  const sha = "e".repeat(64);
  const ctx = await start({ icon: (hash) => (hash === sha ? Buffer.from("png") : null) });
  assert.equal((await call(ctx, { route: "icon/" + sha })).status, 401);
  const cookie = await paired(ctx);
  const reply = await call(ctx, { route: "icon/" + sha, cookie });
  assert.equal(reply.status, 200);
  assert.equal(reply.headers["content-type"], "image/png");
  const jpeg = await start({ icon: () => Buffer.from([0xff, 0xd8]) });
  const shot = await call(jpeg, { route: "icon/" + sha, cookie: await paired(jpeg) });
  assert.equal(shot.headers["content-type"], "image/jpeg", "a screenshot");
  jpeg.phone.close();
  for (const route of ["icon/" + "f".repeat(64), "icon/../state", "icon/" + sha.toUpperCase()]) {
    assert.equal((await call(ctx, { route, cookie })).status, 404, route);
  }
  ctx.phone.close();
});

test("a TV without a network has no phone page, and one whose port is taken says so", async () => {
  const logs = [];
  const real = os.networkInterfaces;
  os.networkInterfaces = () => ({ lo: [{ address: "127.0.0.1", family: "IPv4", internal: true }] });
  try {
    const none = startPhoneServer({
      ...basics(),
      address: undefined,
      log: (event) => logs.push(event)
    });
    assert.equal(none, null);
    assert.deepEqual(logs, ["phone-no-network"]);
  } finally {
    os.networkInterfaces = real;
  }
  const ctx = await start();
  const taken = startPhoneServer({
    ...basics(),
    port: ctx.phone.port,
    log: (event, detail) => logs.push([event, detail])
  });
  assert.equal(taken.url, "", "no address before it listens");
  assert.equal(await taken.ready, false);
  assert.deepEqual(logs.at(-1), ["phone-server-failed", "EADDRINUSE"]);
  assert.equal(taken.port, 0);
  // Without a port it takes the phone page's own, when it is free.
  const own = startPhoneServer({
    ...basics(),
    port: undefined,
    log: (event, detail) => logs.push([event, detail])
  });
  if (await own.ready) assert.equal(own.port, PHONE_PORT);
  else assert.deepEqual(logs.at(-1), ["phone-server-failed", "EADDRINUSE"]);
  own.close();
  ctx.phone.close();
  assert.equal(ctx.phone.url, "");
});

test("a pairing body that is too large, not an object or empty is refused, and so is a code that is not text", async () => {
  const ctx = await start();
  const pair = (body) => call(ctx, { method: "POST", route: "pair", body });
  assert.equal((await pair(["ABCD"])).status, 400);
  assert.equal((await pair({ code: 1234 })).status, 403);
  assert.equal((await call(ctx, { method: "POST", route: "pair" })).status, 403);
  const large = await pair({ code: "x".repeat(20000) }).catch((error) => ({ status: error.code }));
  assert.ok([400, "ECONNRESET", "EPIPE"].includes(large.status), String(large.status));
  // A phone that hangs up in the middle of its body pairs nothing.
  await new Promise((resolve) => {
    const request = http.request({
      host: "127.0.0.1",
      port: ctx.phone.port,
      path: ctx.base.pathname + "pair",
      method: "POST",
      headers: { "Content-Length": "100" }
    });
    request.on("error", () => resolve());
    request.write('{"code":');
    setTimeout(() => request.destroy(), 50);
  });
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(ctx.phone.paired, 0);
  ctx.phone.close();
});

test("a store state with parts missing reads as empty lists for the phone", async () => {
  let state = null;
  const ctx = await start({ state: () => state });
  const cookie = await paired(ctx);
  assert.deepEqual((await call(ctx, { route: "state", cookie })).json, {
    apps: [],
    queue: [],
    failures: {},
    catalog: null,
    icons: {},
    screenshots: {},
    tv: TV,
    mine: []
  });
  state = {
    apps: [{ entryId: "a-app", status: "installed", version: "1", updateVersion: "2" }],
    catalog: {}
  };
  const view = (await call(ctx, { route: "state", cookie })).json;
  assert.equal(view.apps[0].updateVersion, "2");
  assert.deepEqual(view.catalog, { entries: [] });
  state = { failures: { "a-app": { kind: "install", code: "SDB_TIMEOUT", reason: "phone" } } };
  assert.deepEqual((await call(ctx, { route: "state", cookie })).json.failures, {
    "a-app": "SDB_TIMEOUT"
  });
  state = { icons: { "a-app": "e".repeat(64) } };
  assert.deepEqual((await call(ctx, { route: "state", cookie })).json.icons, {
    "a-app": "e".repeat(64)
  });
  ctx.phone.close();
});

test("install failures map to the phone's status codes", async () => {
  const ctx = await start({
    install: async (id) => {
      if (id === "odd-app") throw "not an error";
      if (id === "gone-app") throw Object.assign(new Error("x"), { code: "UNKNOWN_ENTRY" });
    }
  });
  const cookie = await paired(ctx);
  const install = (entryId) =>
    call(ctx, { method: "POST", route: "install", cookie, body: { entryId } });
  assert.equal((await install("odd-app")).status, 500);
  const gone = await install("gone-app");
  assert.deepEqual([gone.status, gone.json], [400, { code: "UNKNOWN_ENTRY" }]);
  ctx.phone.close();
});

test("without kept pictures a paired phone gets no icon, and a route it does not know is 404", async () => {
  const ctx = await start();
  const cookie = await paired(ctx);
  assert.equal((await call(ctx, { route: "icon/" + "e".repeat(64), cookie })).status, 404);
  const unknown = await call(ctx, { method: "DELETE", route: "state", cookie });
  assert.deepEqual([unknown.status, unknown.json], [404, { code: "NOT_FOUND" }]);
  ctx.phone.close();
});

test("the stream gives a sign of life each second, and ends with the phone's 30 days", async () => {
  const realSetInterval = globalThis.setInterval;
  const beats = [];
  globalThis.setInterval = (fn, ms, ...rest) =>
    ms === 1000
      ? (beats.push(fn), realSetInterval(() => {}, 1e9))
      : realSetInterval(fn, ms, ...rest);
  const ctx = await start();
  try {
    const stream = listen(ctx, await paired(ctx));
    await stream.next("alive");
    beats[0]();
    await stream.next("alive");
    ctx.tick(30 * 86400000);
    beats[0]();
    assert.deepEqual(await stream.ended, ["alive", "forgotten"]);
  } finally {
    globalThis.setInterval = realSetInterval;
    ctx.phone.close();
  }
});

test("a phone page closed before it listens lets its port go", async () => {
  const probe = http.createServer();
  await new Promise((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  const phone = startPhoneServer({
    ...basics(),
    port
  });
  phone.close();
  assert.equal(await phone.ready, false);
  assert.equal(phone.url, "");
  // Once the address lookup is over, the port is free for the next start.
  await new Promise((resolve) => setTimeout(resolve, 50));
  const next = http.createServer();
  await new Promise((resolve, reject) => {
    next.once("error", reject);
    next.listen(port, "127.0.0.1", resolve);
  });
  next.close();
});

test("anyone may ask /ready: one boolean, no path, no code, no lockout", async () => {
  let known = true;
  const ctx = await start({ ready: async () => known });
  const ask = (more) => call(ctx, { raw: "/ready", ...more });
  const yes = await ask();
  assert.equal(yes.status, 200);
  assert.equal(yes.text, '{"v":1,"tv":true}');
  assert.equal(yes.headers["access-control-allow-origin"], undefined);
  known = false;
  assert.equal((await ask()).text, '{"v":1,"tv":false}');
  // Not known now: no boolean at all.
  known = null;
  const unknown = await ask();
  assert.equal(unknown.status, 503);
  assert.equal(unknown.json.tv, undefined);
  known = true;
  assert.equal((await ask({ method: "POST" })).status, 404);
  assert.equal((await call(ctx, { raw: "/ready?a=1" })).status, 404);
  assert.equal((await ask({ headers: { Origin: "http://example.com" } })).status, 404);
  assert.equal((await ask({ headers: { Host: "example.com" } })).status, 404);
  // Asking is no guess: the phone's page still opens after many.
  for (let i = 0; i < 20; i += 1) await ask();
  assert.equal((await call(ctx, {})).status, 200);
  // An address locked out for its guesses still gets this answer, and stays locked out.
  for (let i = 0; i < 5; i += 1) await call(ctx, { raw: wrongPath(ctx) });
  assert.equal((await call(ctx, { route: "state" })).status, 429);
  assert.equal((await ask()).status, 200);
  assert.equal((await call(ctx, { route: "state" })).status, 429);
  ctx.phone.close();
});

test("however many ask, the TV is tried once at a time and once in a while", async () => {
  const { createReady } = require("../build/service/ready.js");
  const shareMs = 200;
  const passed = () => new Promise((resolve) => setTimeout(resolve, shareMs + 100));
  let answer;
  let probes = 0;
  let busy = false;
  let own = false;
  const told = [];
  const live = createReady({
    sdbShell: () => {
      probes += 1;
      return new Promise((resolve, reject) => {
        answer = (value) => (value instanceof Error ? reject(value) : resolve(value));
      });
    },
    busy: () => busy,
    hasOwnAddress: async () => own,
    address: () => "10.0.0.9",
    changed: (now) => told.push(now),
    log() {},
    shareMs
  });
  const ready = live.ask;
  const asked = Array.from({ length: 50 }, ready);
  answer("app_tizen_id = TizenShelf.App\n");
  assert.ok((await Promise.all(asked)).every((tv) => tv === true));
  assert.equal(await ready(), true);
  assert.equal(probes, 1);
  for (const [code, tv] of [
    ["SDB_CLOSED", false],
    ["SDB_UNREACHABLE", false],
    ["SDB_TIMEOUT", null]
  ]) {
    await passed();
    const again = ready();
    answer(Object.assign(new Error(code), { code }));
    assert.equal(await again, tv, code);
  }
  assert.equal(probes, 4);
  // A job has the TV's sdbd: nothing is tried, nothing is said.
  await passed();
  busy = true;
  assert.equal(await ready(), null);
  assert.equal(probes, 4);
  // Each change is told once; no answer changes nothing, and a doubt forgets what was known.
  const no = (code, restart) => ({ takes: false, code, restart, address: "10.0.0.9" });
  assert.deepEqual(told, [{ takes: true }, no("SDB_CLOSED", false), no("SDB_UNREACHABLE", false)]);
  assert.deepEqual(await live.look(), no("SDB_UNREACHABLE", false));
  busy = false;
  own = true;
  const looked = live.look();
  answer(Object.assign(new Error("no"), { code: "SDB_CLOSED" }));
  assert.deepEqual(await looked, no("SDB_CLOSED", true));
  live.failed("INSTALL_FAILED");
  assert.notEqual(live.answer(), null);
  live.failed("SDB_CLOSED");
  assert.equal(live.answer(), null);
  assert.equal(told.length, 5);
});

/** A connection kept open by hand; `said` is what came back, `closed` resolves once it is gone. */
async function heldOpen(ctx) {
  const socket = net.connect(ctx.phone.port, "127.0.0.1");
  const held = { said: "", ask: (path) => socket.write(askFor(path)) };
  const askFor = (path) => "GET " + path + " HTTP/1.1\r\nHost: " + ctx.base.host + "\r\n\r\n";
  socket.on("data", (data) => (held.said += data));
  socket.on("error", () => {});
  held.closed = new Promise((resolve) => socket.on("close", resolve));
  await new Promise((resolve) => socket.on("connect", resolve));
  return held;
}

const soon = (done) =>
  Promise.race([done.then(() => true), new Promise((resolve) => setTimeout(resolve, 3000, false))]);

test("no device opens connections without end; one that goes makes room", async () => {
  const ctx = await start();
  const open = () =>
    new Promise((resolve) => {
      const socket = net.connect(ctx.phone.port, "127.0.0.1", () =>
        socket.write("GET /ready HTTP/1.1\r\nHost: x\r\n\r\n")
      );
      socket.on("data", () => resolve({ socket, answered: true }));
      socket.on("error", () => undefined);
      socket.on("close", () => resolve({ socket, answered: false }));
    });
  try {
    const all = await Promise.all(Array.from({ length: 80 }, open));
    const answered = all.filter((one) => one.answered);
    assert.equal(answered.length, 64);
    const left = new Promise((resolve) => answered[0].socket.on("close", resolve));
    answered[0].socket.end();
    await left;
    const next = await open();
    assert.equal(next.answered, true);
    [...answered, next].forEach(({ socket }) => socket.destroy());
  } finally {
    ctx.phone.close();
  }
});

test("a closed server drops its open connections and answers nothing on them", async () => {
  let answer;
  const ctx = await start({ ready: () => new Promise((resolve) => (answer = resolve)) });
  const idle = await heldOpen(ctx);
  idle.ask("/favicon.ico");
  while (!idle.said.includes("404")) await new Promise((resolve) => setTimeout(resolve, 5));
  // The installer asks /ready again and again, also while the store closes.
  const waiting = await heldOpen(ctx);
  waiting.ask("/ready");
  while (!answer) await new Promise((resolve) => setTimeout(resolve, 5));
  const before = idle.said;
  ctx.phone.close();
  idle.ask("/ready");
  answer(true);
  assert.equal(await soon(idle.closed), true, "the idle connection is dropped");
  assert.equal(await soon(waiting.closed), true, "so is the one that waits");
  assert.equal(idle.said, before);
  assert.equal(waiting.said, "");
  assert.equal(ctx.phone.url, "");
});

test("a request handled after the close does not throw", async () => {
  const ctx = await start();
  const { Server } = http;
  const emit = Server.prototype.emit;
  let server;
  Server.prototype.emit = function (...args) {
    server = this;
    return emit.apply(this, args);
  };
  try {
    await call(ctx, { raw: "/favicon.ico" });
  } finally {
    Server.prototype.emit = emit;
  }
  ctx.phone.close();
  // A request already read from its socket as the server closed.
  let dropped = false;
  const socket = { destroy: () => (dropped = true), remoteAddress: "127.0.0.1" };
  server.emit("request", { url: "/ready", method: "GET", headers: {}, socket }, { socket });
  assert.equal(dropped, true);
});

test("a handler that throws or rejects costs its connection, not the service", async () => {
  const boom = () => {
    throw new Error("boom");
  };
  const logs = [];
  const log = (event, detail) => logs.push([event, detail]);
  const ctx = await start({ ready: () => Promise.reject(new Error("boom")), state: boom, log });
  const lost = /socket hang up|ECONNRESET/;
  await assert.rejects(call(ctx, { raw: "/ready" }), lost);
  const cookie = await paired(ctx);
  await assert.rejects(call(ctx, { route: "state", cookie }), lost);
  assert.deepEqual(
    logs.filter(([event]) => event === "phone-request-failed"),
    [
      ["phone-request-failed", "Error: boom"],
      ["phone-request-failed", "Error: boom"]
    ]
  );
  assert.equal((await call(ctx, {})).status, 200, "the server goes on");
  ctx.phone.close();
  const sync = await start({ ready: boom });
  await assert.rejects(call(sync, { raw: "/ready" }), lost);
  assert.equal((await call(sync, {})).status, 200);
  sync.phone.close();
});
