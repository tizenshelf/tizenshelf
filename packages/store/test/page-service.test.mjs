import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createRequire } from "node:module";
import test, { afterEach } from "node:test";
import { connect } from "../build/page/api.js";
import { router } from "../build/page/router.js";
import { createStore } from "../build/page/state.js";
import { fakeClock } from "./helpers.mjs";
import { fakeIo, until } from "./page-fake.mjs";

const require = createRequire(import.meta.url);
// Runs everything already queued (the fake service answers without timers): for checks that
// something did not happen.
const flush = () => new Promise((resolve) => setImmediate(resolve));

test("connect retries the token, starts the service, and waits until /state answers", async () => {
  const fake = fakeIo({ tokenAfter: 3 });
  const seen = [];
  const api = await connect(fake.io, (s) => seen.push(s));
  assert.equal(fake.log.started, 1);
  assert.ok(seen.includes("starting"));
  assert.deepEqual((await api.state()).apps, []);
  await assert.rejects(api.undo("tizentube"), (e) => e.code === "UNDO_EXPIRED" && e.status === 409);
  await api.install("tizentube");
  const post = fake.log.requests.find((r) => r[1] === "/install");
  assert.deepEqual(post, ["POST", "/install", "tok", { entryId: "tizentube" }]);
});

test("the store shows starting, then ready; events refresh and reconnect with backoff", async () => {
  const fake = fakeIo();
  const store = createStore(fake.io);
  assert.equal(store.view().status, "starting");
  store.start();
  await until(() => store.view().status === "ready", "the store is ready");
  assert.equal(fake.opens(), 1);
  fake.events().handler({
    type: "queue",
    data: { entryId: "x", kind: "install", step: "download", percent: 40 }
  });
  assert.equal(store.view().jobs.x.share, 0.24);
  fake.events().handler({ type: "queue", data: { entryId: "x", kind: "install", step: "done" } });
  // the live step stays until the state is read again after the end
  await until(() => store.view().jobs.x === undefined, "the ended job is dropped");
  fake.events().onError();
  await until(() => fake.opens() === 2, "the events reopen");
  store.stop();
});

test("a job that ends before the events are open does not stay on the screen", async () => {
  const fake = fakeIo();
  fake.state.queue = [{ entryId: "x", kind: "repair", reason: "user", state: "running" }];
  const store = createStore(fake.io);
  store.start();
  await until(() => store.view().status === "ready", "the store is ready");
  assert.equal(store.view().state.queue.length, 1);
  fake.state.queue = [];
  fake.events().onOpen();
  await until(() => store.view().state.queue.length === 0, "the state was read again");
  // with no job running, the first state is enough: the start reads it once
  const reads = () => fake.log.requests.filter((r) => r[1] === "/state").length;
  const before = reads();
  fake.events().onOpen();
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(reads(), before);
  store.stop();
});

test("a job that ends while the events are broken does not stay on the screen", async () => {
  const fake = fakeIo();
  const store = createStore(fake.io);
  store.start();
  await until(() => store.view().status === "ready", "the store is ready");
  const job = { entryId: "x", kind: "install", step: "install" };
  const own = { entryId: "tizenshelf", kind: "update", step: "install" };
  fake.state.queue = [job, own].map((one) => ({ ...one, reason: "user", state: "running" }));
  for (const one of [job, own]) fake.events().handler({ type: "queue", data: one });
  await until(() => store.view().state.queue.length === 2, "the state lists the jobs");
  assert.deepEqual(Object.keys(store.view().jobs), ["x", "tizenshelf"]);
  fake.state.queue = [];
  fake.events().onError();
  await until(() => store.view().state.queue.length === 0, "the state was read again");
  assert.deepEqual(Object.keys(store.view().jobs), ["tizenshelf"], "its own screen follows it");
  store.stop();
});

test("job steps reach the screens once per frame; only the end of a job reads the state again", async () => {
  const fake = fakeIo();
  // a job the state lists: its steps need no new state
  fake.state.queue = [{ entryId: "x", kind: "install", reason: "user", state: "running" }];
  const store = createStore(fake.io);
  store.start();
  await until(() => store.view().status === "ready", "the store is ready");
  let told = 0;
  store.subscribe(() => (told += 1));
  const reads = () => fake.log.requests.filter((r) => r[1] === "/state").length;
  const before = reads();
  const step = (data) =>
    fake.events().handler({ type: "queue", data: { entryId: "x", kind: "install", ...data } });
  step({ step: "download", percent: 10 });
  step({ step: "download", percent: 20 });
  step({ step: "failed", code: "HASH_MISMATCH" });
  // the view is current at once, the failure between two steps included
  assert.deepEqual(store.view().failed.x, { kind: "install", code: "HASH_MISMATCH" });
  assert.equal(told, 0);
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(told, 1, "one notice for the three steps");
  step({ step: "download", percent: 30 });
  await new Promise((resolve) => setTimeout(resolve, 200));
  // the failure read the state again; a download step does not
  assert.equal(reads(), before + 1);
  // a job the state does not list yet (the phone's, the night's update) is read once
  fake.events().handler({ type: "queue", data: { entryId: "y", kind: "update", step: "sign" } });
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(reads(), before + 2);
  store.stop();
});

test("a refusal reaches the screen that waits for an answer", async () => {
  const fake = fakeIo();
  const store = createStore(fake.io);
  store.start();
  await until(() => store.view().status === "ready", "the store is ready");
  const { api } = store.view();
  fake.io.request = async () => ({ status: 409, body: { code: "PULL_NOT_SCANNED", message: "" } });
  await assert.rejects(api.testingOpen(7), { code: "PULL_NOT_SCANNED" });
  assert.equal(store.view().notice ?? "", "", "the screen says it, not the notice too");
  store.stop();
});

test("a job shows from the press on, until the service says how it goes or refuses it", async () => {
  const fake = fakeIo();
  const store = createStore(fake.io);
  const base = fake.io.request;
  let answer;
  fake.io.request = async (method, path, token, body) => {
    if (method === "POST") await new Promise((resolve) => (answer = resolve));
    const reply = await base(method, path, token, body);
    return { ...reply, body: JSON.parse(JSON.stringify(reply.body)) };
  };
  store.start();
  await until(() => store.view().status === "ready", "the store is ready");
  const rows = () => store.view().state.queue.map((job) => [job.entryId, job.kind, job.asked]);
  const installing = store.view().api.install("x");
  assert.deepEqual(rows(), [["x", "install", true]], "at once, before any answer");
  // a state read before the service took the job does not hide it
  fake.events().handler({ type: "catalog", data: null });
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.deepEqual(rows(), [["x", "install", true]]);
  fake.state.queue = [{ entryId: "x", kind: "install", reason: "user", state: "running" }];
  answer();
  await installing;
  await until(() => rows()[0][2] === undefined, "the service's own row");
  assert.equal(rows().length, 1);
  // a refusal (the fake's 409) takes it back
  const undoing = store.view().api.undo("y");
  assert.equal(rows().length, 2);
  await until(() => answer, "the request");
  answer();
  await undoing;
  assert.deepEqual(rows(), [["x", "install", undefined]]);
  assert.equal(store.view().notice, "UNDO_EXPIRED");
  store.stop();
});

test("a failure from while no page listened shows once, and a dismissed one stays dismissed", async () => {
  const kept = {};
  globalThis.localStorage = {
    getItem: (k) => kept[k] ?? null,
    setItem: (k, v) => {
      kept[k] = v;
    }
  };
  try {
    const fake = fakeIo();
    fake.state.failures = {
      a: { kind: "install", code: "INSTALL_UNCONFIRMED" },
      b: { kind: "update", code: "HASH_MISMATCH" }
    };
    const store = createStore(fake.io);
    store.start();
    await until(() => store.view().status === "ready", "the store is ready");
    assert.deepEqual(store.view().failed, fake.state.failures);
    store.view().dismiss("a");
    assert.deepEqual(store.view().failed, { b: { kind: "update", code: "HASH_MISMATCH" } });
    // a failure already gone is dismissed again without a fault
    store.view().dismiss("a");
    store.view().dismiss("none");
    assert.deepEqual(store.view().failed, { b: { kind: "update", code: "HASH_MISMATCH" } });
    store.stop();
    // the next page: a stays dismissed; a new try at it forgets the dismissal
    const again = createStore(fake.io);
    again.start();
    await until(() => again.view().status === "ready", "the store is ready again");
    assert.deepEqual(again.view().failed, { b: { kind: "update", code: "HASH_MISMATCH" } });
    fake
      .events()
      .handler({ type: "queue", data: { entryId: "a", kind: "install", step: "queued" } });
    assert.deepEqual(JSON.parse(kept["tizenshelf.seenFailures"]), {});
    fake
      .events()
      .handler({ type: "queue", data: { entryId: "c", kind: "install", step: "queued" } });
    again.stop();
    // storage that cannot be read shows everything again
    kept["tizenshelf.seenFailures"] = "{";
    const third = createStore(fake.io);
    third.start();
    await until(() => third.view().status === "ready", "the third store is ready");
    assert.equal(third.view().failed.a.code, "INSTALL_UNCONFIRMED");
    third.stop();
    // an empty first state: nothing to show yet
    const request = fake.io.request;
    fake.io.request = async (method, path, ...rest) =>
      path === "/state" ? { status: 200, body: null } : request(method, path, ...rest);
    const fourth = createStore(fake.io);
    fourth.start();
    await until(() => fourth.view().status === "ready", "the fourth store is ready");
    assert.deepEqual(fourth.view().failed, {});
    fourth.stop();
    fake.io.request = request;
  } finally {
    delete globalThis.localStorage;
  }
});

test("the page proves the service before sending the token, and refuses an impostor", async () => {
  const good = fakeIo();
  await connect(good.io);
  const first = good.log.requests.find(([, p]) => p.startsWith("/whoami"));
  assert.equal(first[2], "");
  assert.ok(
    good.log.requests.findIndex(([, p]) => p === "/state") > good.log.requests.indexOf(first)
  );
  const bad = fakeIo({ impostor: true });
  const seen = [];
  const attempt = connect(bad.io, (s) => {
    seen.push(s);
    if (seen.length > 2) throw new Error("stop");
  });
  await assert.rejects(attempt, /stop/);
  assert.ok(seen.includes("impostor"));
  assert.equal(
    bad.log.requests.some(([, p, t]) => p === "/state" || t === "tok"),
    false
  );
});

test("the answer boot.js got proves the service, unless it is for another token", async () => {
  const nonce = "00112233445566778899aabbccddeeff";
  const answer = (token) => ({
    nonce,
    text: JSON.stringify({ proof: createHmac("sha256", token).update(nonce).digest("hex") })
  });
  const asked = async (hello) => {
    const { io, log } = fakeIo();
    await io.startService();
    await connect({ ...io, hello: () => hello });
    return log.requests.map(([, path]) => path.split("?")[0]);
  };
  assert.deepEqual(await asked(answer("tok")), ["/state"]);
  assert.deepEqual(await asked(answer("the token before a restart")), ["/whoami", "/state"]);
});

test("after a service restart the page reads the token again and proves the service again", async () => {
  const f = fakeIo();
  let token = "tok";
  f.io.readToken = async () => token;
  const base = f.io.request;
  f.io.request = async (m, p, t, b) => {
    if (!p.startsWith("/whoami") && t !== token) return { status: 403, body: null };
    return base(m, p, t, b);
  };
  const api = await connect(f.io);
  // The first state() is the answer connect() already has; this one asks the service.
  await api.state();
  // The fake proves with "tok": a restart that changes the token to something the fake cannot prove is an impostor.
  token = "new";
  await assert.rejects(api.state(), (e) => e.code === "IMPOSTOR");
  token = "tok";
  await api.state();
});

/** A service that can be stopped and started again with a new token, as a self-update does. */
function restartable() {
  const fake = fakeIo();
  const svc = { up: true, token: "tok", file: "tok" };
  fake.io.readToken = async () => svc.file;
  fake.io.request = async (method, path, token) => {
    fake.log.requests.push([method, path, token]);
    if (!svc.up) throw new Error("network");
    if (path.startsWith("/whoami")) {
      const nonce = path.split("=")[1];
      return {
        status: 200,
        body: {
          proof: require("node:crypto").createHmac("sha256", svc.token).update(nonce).digest("hex")
        }
      };
    }
    if (token !== svc.token) return { status: 403, body: null };
    return { status: 200, body: path === "/state" ? fake.state : { ok: true } };
  };
  return { fake, svc };
}

test("a service that restarted proves its new token before writing it: no impostor", async () => {
  const { fake, svc } = restartable();
  // the page read the old token; the new service answers already but writes its token just after
  svc.token = "new";
  let reads = 0;
  fake.io.readToken = async () => (++reads === 1 ? "old" : "new");
  const seen = [];
  const api = await connect(fake.io, (s) => seen.push(s));
  assert.deepEqual(seen, []);
  await api.install("x");
  assert.ok(fake.log.requests.some(([, p, t]) => p === "/install" && t === "new"));
  assert.equal(fake.log.requests.filter(([, p, t]) => p !== "/whoami" && t === "old").length, 0);
});

test("a service that stopped for good is started again by the page", async () => {
  const { fake, svc } = restartable();
  const store = createStore(fake.io);
  store.start();
  await until(() => store.view().status === "ready", "the store is ready");
  const before = fake.log.started;
  fake.io.startService = async () => {
    fake.log.started += 1;
    svc.up = true;
  };
  svc.up = false;
  fake.events().onError();
  await until(() => store.view().away === true, "the page says it is away");
  assert.equal(fake.log.started, before, "a restart after an update gets its time");
  await until(() => store.view().away === false, "the store is back");
  assert.equal(fake.log.started, before + 1);
  store.stop();
});

test("while the service restarts after an update the page says it is back in a moment, never a failure", async () => {
  const { fake, svc } = restartable();
  const store = createStore(fake.io);
  store.start();
  await until(() => store.view().status === "ready", "the store is ready");
  const notices = [];
  store.subscribe(() => {
    if (store.view().notice) notices.push(store.view().notice);
  });
  // the update stops the service: the stream breaks and an action finds nobody
  svc.up = false;
  fake.events().onError();
  await until(() => store.view().away === true, "the page says it is away");
  await store.view().api.setPolicy("x", "auto");
  assert.equal(store.view().away, true);
  assert.equal(store.view().status, "ready");
  // the new version starts with a new token
  svc.token = "new";
  svc.file = "new";
  svc.up = true;
  await until(() => store.view().away === false, "the page is back by itself");
  assert.deepEqual(notices, []);
  await store.view().api.install("x");
  assert.ok(fake.log.requests.some(([, p, t]) => p === "/install" && t === "new"));
  // a real refusal is still shown
  fake.io.request = async () => ({ status: 409, body: { code: "UNDO_EXPIRED" } });
  await store.view().api.undo("x");
  assert.equal(store.view().notice, "UNDO_EXPIRED");
  store.stop();
});

test("a service gone for a minute is told as not answering, until it answers again", async (context) => {
  const { fake, svc } = restartable();
  const store = createStore(fake.io);
  store.start();
  await until(() => store.view().status === "ready", "the store is ready");
  router.push("app", { id: "x" });
  const clock = fakeClock(context, ["setTimeout"]);
  const pass = async (ms) => {
    for (let at = 0; at < ms; at += 1000) {
      clock.tick(1000);
      await flush();
    }
  };
  svc.up = false;
  fake.events().onError();
  await pass(50000);
  assert.equal(store.view().status, "ready", "an update's restart is not told as a fault");
  await pass(15000);
  assert.equal(store.view().status, "silent");
  assert.equal(router.back(), false, "Back leaves the store: no page is hidden under the screen");
  // "Try again": the page is back, and says so again after another minute
  store.retry();
  assert.equal(store.view().status, "ready");
  await pass(65000);
  assert.equal(store.view().status, "silent");
  svc.up = true;
  await pass(2000);
  assert.equal(store.view().status, "ready");
  assert.equal(store.view().away, false);
  store.stop();
});

test("a page that was held back asks the service before it says anything", async (context) => {
  const { fake, svc } = restartable();
  const store = createStore(fake.io);
  store.start();
  await until(() => store.view().status === "ready", "the store is ready");
  const seen = [];
  store.subscribe(() => seen.push(store.view().status));
  const clock = fakeClock(context, ["setTimeout"]);
  svc.up = false;
  fake.events().onError();
  clock.tick(1000);
  await flush();
  // behind another app for ten minutes: one long step, not one question
  clock.tick(600000);
  svc.up = true;
  for (let i = 0; i < 3; i += 1) {
    await flush();
    clock.tick(1000);
  }
  await flush();
  assert.equal(store.view().away, false);
  assert.ok(!seen.includes("silent"));
  store.stop();
});

test("a cold start is polled every 100 ms: a service up after 5 s is connected within 6 s", async () => {
  const { io, log } = fakeIo();
  const asked = [];
  const start = io.startService;
  io.startService = () => (asked.push(log.now), start());
  io.readToken = async () => (log.now >= 5000 ? "tok" : null);
  await connect(io);
  assert.ok(log.now >= 5000 && log.now <= 6000, "connected at " + log.now);
  assert.deepEqual(asked, [0, 3000], "at the first failed attempt, and again");
});

test("a TV that lost the request is asked again after 3 s of its time, however long a look takes", async () => {
  const { io, log } = fakeIo();
  const asked = [];
  const start = io.startService;
  // the first request starts nothing (seen on Tizen 6.0)
  io.startService = async () => {
    asked.push(log.now);
    if (asked.length > 1) await start();
  };
  io.readToken = async () => ((log.now += 140), asked.length > 1 ? "tok" : null);
  await connect(io);
  assert.equal(asked.length, 2);
  assert.ok(asked[1] - asked[0] >= 3000 && asked[1] - asked[0] < 3300, "asked at " + asked);
});

test("the time that the TV suspended the page is no wait for the service", async () => {
  const { io, log } = fakeIo();
  io.readToken = async () => (log.now >= 3600000 + 8000 ? "tok" : null);
  const wait = io.wait;
  // another app is in front for an hour, one second after the start
  io.wait = async (ms) => {
    if (log.now === 1000) log.now += 3600000;
    await wait(ms);
  };
  const seen = new Set();
  await connect(io, (status) => seen.add(status));
  assert.deepEqual([...seen], ["starting"]);
});

// boot.js runs once, at load: each case loads a fresh copy against its own fake TV (left in place
// for the probe's callbacks; the tests remove it).
function boot(options) {
  const launched = [];
  const probes = [];
  class Control {
    constructor(...args) {
      this.args = args;
    }
  }
  class Probe {
    constructor() {
      probes.push(this);
    }
    open(method, url) {
      if (options.openThrows) throw new Error("blocked");
      this.url = method + " " + url;
    }
    send() {}
  }
  globalThis.window = {
    addEventListener() {},
    crypto: { getRandomValues: (bytes) => bytes.fill(0xab) },
    tizen: options.noTizen
      ? undefined
      : {
          application: {
            launchAppControl: (control, id, ok, err) => {
              if (options.launchThrows) throw new Error("no such app");
              launched.push([control.args[0], control.args[4][0].args, id]);
              (options.launchFails ? err : ok)();
            }
          },
          ApplicationControl: Control,
          ApplicationControlData: Control
        }
  };
  globalThis.XMLHttpRequest = Probe;
  const scripts = [];
  globalThis.document = {
    addEventListener() {},
    createElement: () => ({}),
    body: { appendChild: (script) => scripts.push(script.src) }
  };
  const file = require.resolve("../build/page/boot.js");
  delete require.cache[file];
  require(file);
  return { launched, probe: probes[0], scripts };
}

afterEach(() => {
  delete globalThis.window;
  delete globalThis.XMLHttpRequest;
  delete globalThis.document;
});

test("from Tizen 6.0 on each install of the store starts its service by the other one of two ids", () => {
  const { serviceId } = require("../build/page/address.js");
  const storage = {};
  const tv = (platform, installed) => {
    globalThis.window = {
      tizen: {
        systeminfo: { getCapability: () => platform },
        application: {
          getCurrentApplication: () => ({ appInfo: { installDate: new Date(installed) } })
        }
      }
    };
    return serviceId();
  };
  globalThis.localStorage = {
    getItem: (key) => storage[key] ?? null,
    setItem: (key, value) => (storage[key] = value)
  };
  try {
    for (const platform of ["3.0", "5.5"]) assert.equal(tv(platform, 1000), "TizenShelf.Svc");
    assert.deepEqual(storage, {});
    for (const platform of ["6.0", "6.5", "10.0"]) {
      assert.deepEqual(
        [1000, 1000, 2000, 2000, 3000].map((installed) => tv(platform, installed)),
        ["A", "A", "B", "B", "A"].map((id) => "TizenShelf.Svc" + id)
      );
      delete storage["tizenshelf.service"];
    }
    globalThis.localStorage.getItem = () => "{damaged";
    assert.equal(tv("6.0", 4000), "TizenShelf.SvcA");
  } finally {
    delete globalThis.localStorage;
  }
  globalThis.window = {};
  assert.equal(serviceId(), "TizenShelf.Svc");
});

test("boot asks the service to start only when nothing answers its first probe", () => {
  const start = [
    ["http://tizen.org/appcontrol/operation/service", ["cmd", ["start"]], "TizenShelf.Svc"]
  ];
  const answered = boot({});
  const nonce = "ab".repeat(16);
  assert.equal(answered.probe.url, "GET http://127.0.0.1:2790/whoami?nonce=" + nonce);
  assert.deepEqual(answered.scripts, ["page.js"]);
  assert.equal(answered.probe.timeout, 1000);
  answered.probe.responseText = "{}";
  answered.probe.onload();
  assert.deepEqual(answered.launched, []);
  assert.deepEqual(globalThis.window.__osHost.hello, { nonce, text: "{}" });

  const refused = boot({});
  refused.probe.onerror();
  assert.deepEqual(refused.launched, start);

  const silent = boot({ launchFails: true });
  silent.probe.ontimeout();
  assert.deepEqual(silent.launched, start);

  // No XMLHttpRequest to ask with: start at once.
  assert.deepEqual(boot({ openThrows: true }).launched, start);
});

test("boot never stops the page: no tizen, or a launch that throws, is ignored", () => {
  assert.doesNotThrow(() => boot({ noTizen: true }).probe.onerror());
  assert.doesNotThrow(() => boot({ openThrows: true, launchThrows: true }));
});

test("a store stopped before the service answers never turns ready nor listens", async () => {
  const fake = fakeIo();
  const store = createStore(fake.io);
  store.start();
  store.stop();
  await flush();
  assert.equal(store.view().status, "starting");
  assert.equal(fake.opens(), 0);
});

test("a failed action's notice shows for 6 s, the page polls /state every 30 s and keeps its snapshot when /state fails", async () => {
  // The long timers are taken over; the store's 150 ms refresh runs for real.
  const real = {
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    setInterval: globalThis.setInterval
  };
  const notices = [];
  const polls = [];
  globalThis.setTimeout = (fn, ms) =>
    ms >= 6000 ? notices.push({ fn, live: true }) : real.setTimeout(fn, ms);
  globalThis.clearTimeout = (id) =>
    typeof id === "number" && notices[id - 1]
      ? (notices[id - 1].live = false)
      : real.clearTimeout(id);
  // a browser's setInterval gives a number, with no unref
  globalThis.setInterval = (fn, ms) =>
    ms === 30000 ? (polls.push(fn), 7) : real.setInterval(fn, ms);
  const fake = fakeIo();
  const down = new Set();
  const base = fake.io.request;
  let stateCalls = 0;
  fake.io.request = async (m, p, t, b) => {
    if (p === "/state") stateCalls += 1;
    if (down.has(p)) throw new Error("network");
    // each /state answer is a snapshot of its own, as over HTTP
    const reply = await base(m, p, t, b);
    return { ...reply, body: JSON.parse(JSON.stringify(reply.body)) };
  };
  const store = createStore(fake.io);
  try {
    store.start();
    await until(() => store.view().status === "ready", "the store is ready");
    // no answer at all, even after proving the service again: the notice has no code to show
    down.add("/install");
    await store.view().api.install("x");
    assert.equal(store.view().notice, "FAILED");
    await store.view().api.undo("x"); // the fake's 409 UNDO_EXPIRED
    assert.equal(store.view().notice, "UNDO_EXPIRED");
    assert.deepEqual(
      notices.map((n) => n.live),
      [false, true],
      "the second failure restarts the 6 s"
    );
    notices[1].fn();
    assert.equal(store.view().notice, "");

    const calls = stateCalls;
    await until(() => stateCalls > calls, "the refresh the failures asked for");
    await flush();
    fake.state.apps = [{ entryId: "polled" }];
    polls[0]();
    await until(() => store.view().state.apps.length === 1, "the poll's snapshot");
    assert.deepEqual(store.view().state.apps, [{ entryId: "polled" }]);
    down.add("/state");
    fake.state.apps = [];
    const before = stateCalls;
    polls[0]();
    await until(() => stateCalls > before, "the poll asks again");
    await flush();
    assert.deepEqual(store.view().state.apps, [{ entryId: "polled" }], "the last snapshot stays");
  } finally {
    store.stop();
    Object.assign(globalThis, real);
  }
});

test("the page's HMAC matches Node's, also for a token longer than a block", async () => {
  const { createHmac } = await import("node:crypto");
  const { hmacSha256Hex } = await import("../build/page/hmac.js");
  for (const key of ["tok", "k".repeat(64), "long".repeat(40)]) {
    const want = createHmac("sha256", key).update("0123456789abcdef").digest("hex");
    assert.equal(hmacSha256Hex(key, "0123456789abcdef"), want, key.length + " chars");
  }
});

test("a refused action is sent once: only a 403 or no answer makes the page prove the service again", async () => {
  const fake = fakeIo();
  const api = await connect(fake.io);
  const before = fake.log.requests.length;
  await assert.rejects(api.undo("x"), (e) => e.code === "UNDO_EXPIRED" && e.status === 409);
  assert.deepEqual(
    fake.log.requests.slice(before).map((r) => r[1]),
    ["/undo"],
    "no second /undo, no new /whoami"
  );
});

test("a refused token stays refused when the TV gives no new one or no service proves it", async () => {
  const fake = fakeIo();
  const api = await connect(fake.io);
  await api.state(); // the answer connect() already had
  const base = fake.io.request;
  let whoami = true;
  fake.io.request = async (m, p, t, b) => {
    if (p.startsWith("/whoami") && !whoami) throw new Error("network");
    return p === "/state" ? { status: 403, body: null } : base(m, p, t, b);
  };
  // no token file any more: read 10 times, a pause between each
  fake.io.readToken = async () => null;
  const reads = fake.log.waits;
  await assert.rejects(api.state(), (e) => e.status === 403 && e.code === "HTTP_403");
  assert.equal(fake.log.waits - reads, 10);
  // a token, but nothing answers /whoami: the 403 stands
  fake.io.readToken = async () => "tok";
  whoami = false;
  await assert.rejects(api.state(), (e) => e.status === 403);
});

test("a /whoami answer with no proof at all is an impostor", async () => {
  const fake = fakeIo();
  await fake.io.startService();
  const base = fake.io.request;
  fake.io.request = async (m, p, t, b) =>
    p.startsWith("/whoami") ? { status: 200, body: null } : base(m, p, t, b);
  const seen = [];
  await assert.rejects(
    connect(fake.io, (s) => {
      seen.push(s);
      throw new Error("stop");
    }),
    /stop/
  );
  assert.deepEqual(seen, ["impostor"]);
});

test("events without a renewer reconnect after a pause; closed in that pause, they stay closed", async () => {
  const { createApi } = await import("../build/page/api.js");
  const fake = fakeIo();
  let resume;
  let pauses = 0;
  fake.io.wait = () => new Promise((r) => ((resume = r), (pauses += 1)));
  const api = createApi(fake.io, "tok");
  const stop = api.events(() => undefined);
  fake.events().onError();
  await until(() => pauses === 1, "the events pause");
  resume();
  await until(() => fake.opens() === 2, "reopened after the pause");
  fake.events().onError();
  await until(() => pauses === 2, "the events pause again");
  stop();
  resume();
  await flush();
  assert.equal(fake.opens(), 2, "closed while waiting: no new stream");
});

test("a service that stays down is polled every 2 s after 20 s and asked to start every 3 s, then every 8 s", async () => {
  const fake = fakeIo();
  fake.io.readToken = async () => null;
  const pauses = [];
  const asked = [];
  fake.io.startService = async () => asked.push(fake.log.now);
  fake.io.wait = async (ms) => {
    pauses.push(ms);
    fake.log.now += ms;
    if (fake.log.now >= 40000) throw new Error("enough");
  };
  await assert.rejects(connect(fake.io), /enough/);
  assert.equal(pauses.filter((ms) => ms === 100).length, 200, "fast for the first 20 s");
  assert.deepEqual(new Set(pauses.slice(200)), new Set([2000]));
  assert.deepEqual(asked, [0, 3000, 6000, 9000, 12000, 15000, 18000, 26000, 34000]);
});

test("the page's own store connects through the browser: token file, /whoami, /state, events", async () => {
  const { createHmac } = await import("node:crypto");
  const { sharedStore } = await import("../build/page/state.js");
  class XHR {
    open(method, url) {
      this.path = url.replace(/^http:\/\/127\.0\.0\.1:2790/, "");
    }
    setRequestHeader() {}
    send() {
      this.status = 200;
      const nonce = this.path.split("nonce=")[1];
      this.responseText = JSON.stringify(
        nonce
          ? { proof: createHmac("sha256", "tok").update(nonce).digest("hex") }
          : { apps: [], queue: [], catalog: null, settings: {}, certificate: {}, health: null }
      );
      this.onload();
    }
  }
  class ES {
    static heard = {};
    constructor(url) {
      ES.url = url;
    }
    addEventListener(type, handler) {
      ES.heard[type] = handler;
    }
    close() {
      ES.closed = true;
    }
  }
  const saved = {
    window: globalThis.window,
    XMLHttpRequest: globalThis.XMLHttpRequest,
    EventSource: globalThis.EventSource
  };
  globalThis.window = {
    crypto: globalThis.crypto || (await import("node:crypto")).webcrypto,
    tizen: { filesystem: { resolve: (path, ok) => ok({ readAsText: (done) => done("tok\n") }) } }
  };
  globalThis.XMLHttpRequest = XHR;
  globalThis.EventSource = ES;
  const store = sharedStore();
  try {
    await until(() => store.view().status === "ready", "the store is ready");
    assert.deepEqual(store.view().state.apps, []);
    assert.equal(ES.url, "http://127.0.0.1:2790/events?token=tok");
    // every event of the service's StoreEvent
    assert.deepEqual(Object.keys(ES.heard).sort(), [
      "catalog",
      "notice",
      "phone",
      "preview",
      "queue",
      "testing",
      "tv"
    ]);
    assert.equal(sharedStore(), store, "one store for the page");
  } finally {
    store.stop();
    assert.equal(ES.closed, true);
    Object.assign(globalThis, saved);
    for (const key of Object.keys(saved)) if (saved[key] === undefined) delete globalThis[key];
  }
});

test("outside a browser the browser io has no token to read", async () => {
  const { browserIo } = await import("../build/page/api.js");
  assert.equal(globalThis.window, undefined);
  assert.equal(await browserIo().readToken(), null);
});

// A service that is never up: the clock moves only when connect() waits.
function silentIo(extra = {}) {
  const fake = fakeIo();
  const clock = { now: 0, started: 0 };
  const io = {
    ...fake.io,
    readToken: async () => null,
    startService: async () => {
      clock.started += 1;
    },
    now: () => clock.now,
    wait: async (ms) => {
      clock.now += ms;
      // A macrotask, so the test's own timers run between the attempts.
      await new Promise((r) => setImmediate(r));
    },
    ...extra
  };
  return { io, clock, fake };
}

test("a service that never answers is called silent after 30 s, and retry starts it over", async () => {
  const { io, clock, fake } = silentIo();
  const seen = [];
  let startedAtRetry = 0;
  await connect(io, (status, retry) => {
    seen.push([status, clock.now]);
    if (status !== "silent") return;
    if (!startedAtRetry) {
      // The first time: OK on the problem screen asks the service again and waits again.
      startedAtRetry = clock.started;
      retry();
      return;
    }
    // The second time: the service comes up.
    io.readToken = async () => "tok";
    void fake.io.startService();
  });
  const silent = seen.filter(([status]) => status === "silent");
  assert.equal(seen[0][0], "starting");
  assert.ok(silent[0][1] >= 30000 && silent[0][1] < 32000, "silent at " + silent[0][1]);
  // The retry started the service at once and the wait over: the next silent is 30 s later.
  assert.equal(seen[seen.length - 1][0], "silent");
  assert.ok(silent[1][1] - silent[0][1] >= 30000);
  assert.ok(clock.started > startedAtRetry);
});

test("the service's port note shows the port problem; an old or broken note does not", async () => {
  const at = (ms) => JSON.stringify({ at: new Date(Date.now() - ms).toISOString() });
  for (const [note, expected] of [
    [at(1000), "port"],
    [at(10 * 60 * 1000), "starting"],
    ["{", "starting"],
    [null, "starting"]
  ]) {
    const { io } = silentIo({ readPortNote: async () => note });
    const seen = [];
    await assert.rejects(
      connect(io, (status) => {
        seen.push(status);
        throw new Error("stop");
      }),
      /stop/
    );
    assert.deepEqual(seen, [expected], String(note));
  }
  // A held port wins over an impostor answering on it: the same problem, in plain words.
  const held = fakeIo({ impostor: true, portNote: at(0) });
  const seen = [];
  await assert.rejects(
    connect(held.io, (status) => {
      seen.push(status);
      throw new Error("stop");
    }),
    /stop/
  );
  assert.deepEqual(seen, ["port"]);
});

test("the store shows a start problem and goes back to starting on retry", async () => {
  const note = JSON.stringify({ at: new Date().toISOString() });
  let held = true;
  const { io, clock } = silentIo({ readPortNote: async () => (held ? note : null) });
  const store = createStore(io);
  // Before connect() waits there is nothing to start over.
  store.retry();
  assert.equal(store.view().status, "starting");
  let changes = 0;
  store.subscribe(() => (changes += 1));
  store.start();
  const until = async (fn) => {
    for (let i = 0; i < 500 && !fn(); i += 1) await new Promise((r) => setTimeout(r, 1));
    assert.ok(fn());
  };
  await until(() => store.view().status === "port");
  // The same status again does not redraw the page.
  const after = changes;
  await until(() => clock.now >= 1000);
  assert.equal(changes, after);
  held = false;
  store.retry();
  assert.equal(store.view().status, "starting");
  await until(() => store.view().status === "silent");
  store.stop();
});

test("retry does nothing once the store is ready", async () => {
  const fake = fakeIo();
  const store = createStore(fake.io);
  store.start();
  await new Promise((r) => setTimeout(r, 20));
  store.retry();
  assert.equal(store.view().status, "ready");
  store.stop();
});

test("a store stopped while it connects stays as it was, and stops waiting", async () => {
  // stopped before the service answered: the answer changes nothing
  const fake = fakeIo();
  await fake.io.startService();
  const quick = createStore(fake.io);
  quick.start();
  quick.stop();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(quick.view().status, "starting");
  // stopped while the service is silent: the polling ends at its next look
  const { io, clock } = silentIo();
  const slow = createStore(io);
  slow.start();
  await new Promise((r) => setTimeout(r, 5));
  slow.stop();
  const at = clock.now;
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(clock.now - at <= 1000, "kept polling: " + (clock.now - at) + " ms");
});

test("an older /state answer never replaces a newer one, and a stopped store reads no more", async () => {
  const fake = fakeIo();
  const store = createStore(fake.io);
  store.start();
  await until(() => store.view().status === "ready", "the store is ready");
  // each /state from here waits for its answer by hand, with the state as it was when asked
  const asked = [];
  const answer = fake.io.request;
  fake.io.request = (method, path, token, body) =>
    path === "/state"
      ? new Promise((resolve) => {
          fake.log.requests.push([method, path]);
          const state = JSON.parse(JSON.stringify(fake.state));
          asked.push(() => resolve({ status: 200, body: state }));
        })
      : answer(method, path, token, body);
  const reads = () => fake.log.requests.filter(([, path]) => path === "/state").length;
  fake.events().handler({ type: "catalog", data: {} });
  await until(() => asked.length === 1, "the first read is asked");
  fake.state.settings = { ...fake.state.settings, quietStart: "22:00" };
  fake.events().handler({ type: "catalog", data: {} });
  await until(() => asked.length === 2, "the second read is asked");
  asked[1]();
  await until(
    () => store.view().state.settings.quietStart === "22:00",
    "the newer answer is shown"
  );
  asked[0]();
  await flush();
  assert.equal(store.view().state.settings.quietStart, "22:00");
  // an action that ends after the store stopped asks for nothing
  let done;
  fake.io.request = (method, path, token, body) =>
    path === "/asked"
      ? new Promise((resolve) => (done = resolve))
      : answer(method, path, token, body);
  const action = store.view().api.asked("x");
  const before = reads();
  store.stop();
  done({ status: 200, body: { ok: true } });
  await action;
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(reads(), before);
});
