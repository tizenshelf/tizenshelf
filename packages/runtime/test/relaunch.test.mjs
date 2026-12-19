import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test, { afterEach } from "node:test";
import { startServer } from "../../core/test/ws-server.mjs";

const require = createRequire(import.meta.url);
const { createRelauncher } = require("../build/service/relaunch.js");
const { connectWebSocket } = require("@tizenshelf/core/dist/websocket");

const SCRIPT = "window.__mod = 1;";

// Every fake page opened by a test is closed after it, even when the test fails halfway:
// a server left open keeps the whole test run (and so the coverage step) from ever ending.
const opened = [];
afterEach(async () => {
  while (opened.length)
    await opened
      .pop()
      .close()
      .catch(() => undefined);
});

// A fake page: records every DevTools command and answers it (options.silent: answers none), can
// simulate reloads, and a fake sdb and app list around it.
async function setup(options = {}) {
  const commands = [];
  let connection;
  const server = await startServer({
    onConnection: (value) => {
      connection = value;
      value.on("message", (text) => {
        const command = JSON.parse(text);
        commands.push(command);
        const state = command.method === "Runtime.evaluate" && options.readyStates?.shift();
        const result = state ? { result: { type: "string", value: state } } : {};
        if (!options.silent) value.send(JSON.stringify({ id: command.id, result }));
      });
      // DevTools closes when the app ends.
      value.on("close", () => (launched = options.appOutlivesDevTools ?? false));
    }
  });
  opened.push(server);
  const logs = [];
  const sdbCalls = [];
  const failures = [];
  let jsonTries = 0;
  let listCalls = 0;
  let launched = false;
  const deps = {
    appId: "TsAAAAAAAA.App",
    platformVersion: options.platformVersion ?? "9.0",
    config: {
      websiteURL: "https://site.invalid/tv",
      userAgent: options.userAgent ?? null,
      evaluateScriptOnDocumentStart: options.atStart ?? true
    },
    readScript: () => SCRIPT,
    sdbShell: async (command, sdbOptions) => {
      sdbCalls.push([command, sdbOptions]);
      if (options.sdbError) throw Object.assign(new Error("sdb down"), { code: options.sdbError });
      const output = options.sdbOutput ?? "launching... debug port: 33001\n";
      launched = /port/.test(output);
      return output;
    },
    listRunningApps: async () => {
      listCalls += 1;
      options.peek?.("list", launched);
      if (options.listError) throw new Error("no list");
      // Running until it has left (`runningFor` looks), then again once sdbd started it, unless
      // it ended (`endsAfterDebug`).
      if (launched)
        return options.endsAfterDebug || options.stillRunning?.() === false
          ? []
          : ["TsAAAAAAAA.App"];
      return listCalls <= (options.runningFor ?? 0) ? ["TsAAAAAAAA.App"] : [];
    },
    getJson: async (url) => {
      jsonTries += 1;
      options.peek?.("json", launched);
      assert.equal(url, "http://127.0.0.1:33001/json");
      if (jsonTries <= (options.jsonFailures ?? 0)) throw new Error("not yet");
      if (jsonTries <= (options.jsonNotList ?? 0)) return { not: "a list" };
      return (
        options.targets ?? [
          { type: "background_page", webSocketDebuggerUrl: "ws://127.0.0.1:1/ignored" },
          { type: "page", url: "file:///index.html", webSocketDebuggerUrl: server.url }
        ]
      );
    },
    connect: connectWebSocket,
    sleep: async () => undefined,
    log: (event, detail) => logs.push([event, detail]),
    onPort: options.onPort,
    onFailure: (reason) => failures.push(reason),
    onIdle: () => logs.push(["idle", failures.length])
  };
  const relauncher = createRelauncher(deps);
  const commandsNamed = (method) => commands.filter((command) => command.method === method);
  // Waits for a condition, and says what it waited for when it never comes (ten seconds).
  const until = async (condition, what = "the condition") => {
    for (let i = 0; i < 1000; i += 1) {
      if (condition()) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error("timed out waiting for " + what);
  };
  // Waits until the page stops receiving commands (no fixed pause: a busy machine is slower, not wrong).
  const settled = async () => {
    let last = -1;
    let quiet = 0;
    for (let i = 0; i < 1000 && quiet < 6; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
      quiet = commands.length === last ? quiet + 1 : 0;
      last = commands.length;
    }
    if (quiet < 6) throw new Error("timed out waiting for the page to go quiet");
  };
  return {
    relauncher,
    commands,
    commandsNamed,
    logs,
    sdbCalls,
    failures,
    server,
    settled,
    until,
    connection: () => connection,
    counts: () => ({ json: jsonTries, list: listCalls })
  };
}

test("a relaunch debug-starts the app once, injects at document start and navigates", async () => {
  const t = await setup();
  await t.relauncher.request();
  await t.settled();
  assert.equal(t.sdbCalls.length, 1);
  assert.equal(t.sdbCalls[0][0], "0 debug TsAAAAAAAA.App");
  assert.match(String(t.sdbCalls[0][1].doneMarker), /port/i);
  assert.deepEqual(
    t.commands.map((command) => command.method),
    ["Page.enable", "Page.addScriptToEvaluateOnNewDocument", "Runtime.evaluate", "Page.navigate"]
  );
  // the page DevTools drives ends the TV's launch screen before the site replaces it
  assert.match(
    t.commandsNamed("Runtime.evaluate")[0].params.expression,
    /window\.screen\.show\(\)/
  );
  // and the navigation waits for that call's answer
  const quiet = await setup({ silent: true });
  await quiet.relauncher.request();
  await quiet.settled();
  assert.equal(quiet.commandsNamed("Runtime.evaluate").length, 1);
  assert.equal(quiet.commandsNamed("Page.navigate").length, 0);
  await quiet.server.close();
  assert.equal(t.commandsNamed("Page.addScriptToEvaluateOnNewDocument")[0].params.source, SCRIPT);
  assert.equal(t.commandsNamed("Page.navigate")[0].params.url, "https://site.invalid/tv");
  await t.server.close();
});

test("the site opens only once the app's own page has loaded", async () => {
  const t = await setup({ readyStates: ["interactive", "complete"], atStart: false });
  await t.relauncher.request();
  await t.settled();
  assert.equal(t.commandsNamed("Page.navigate").length, 0);
  const load = () =>
    t.connection().send(JSON.stringify({ method: "Page.loadEventFired", params: {} }));
  load();
  await t.settled();
  assert.equal(t.commandsNamed("Page.navigate").length, 1);
  assert.equal(scriptRuns(t), 0, "the module's script is for the site, not for the app's page");
  load();
  await t.settled();
  assert.equal(scriptRuns(t), 1);
});

test("only Tizen 3.0 gets a last argument with the DevTools start", async () => {
  for (const [platformVersion, command] of [
    ["3.0", "0 debug TsAAAAAAAA.App 0"],
    ["4.0", "0 debug TsAAAAAAAA.App"]
  ]) {
    const t = await setup({ platformVersion });
    await t.relauncher.request();
    assert.equal(t.sdbCalls[0][0], command);
  }
});

test("a page that asks while the app has yet to leave is told to leave; the one sdbd started, to attach", async () => {
  const told = [];
  const t = await setup({
    runningFor: 2,
    jsonFailures: 1,
    peek: (stage, launched) => told.push([stage, launched, t.relauncher.pageAsks()])
  });
  assert.equal(t.relauncher.pageAsks(), null);
  await t.relauncher.request();
  await t.settled();
  assert.deepEqual(told.slice(0, 3), [
    ["list", false, "leave"],
    ["list", false, "leave"],
    ["list", false, "leave"]
  ]);
  assert.deepEqual(
    told.slice(3).map(([, , asks]) => asks),
    told.slice(3).map(() => "attach")
  );
  assert.equal(t.relauncher.isAttached(), true);
  assert.equal(t.relauncher.pageAsks(), "attach");
  await t.server.close();
});

test("a cancelled start: before sdbd nothing starts; after it, its page is told to leave; once told to attach it goes on", async () => {
  // cancelled while the app leaves
  let early;
  early = await setup({
    runningFor: 1,
    peek: (stage) => stage === "list" && early.relauncher.cancel()
  });
  await early.relauncher.request();
  assert.deepEqual([early.sdbCalls.length, early.failures], [0, []]);
  assert.equal(early.relauncher.isBusy(), false);
  await early.server.close();
  // cancelled once sdbd started it: the page that asks is told to leave, and nothing attaches
  const told = [];
  let late;
  let left = false;
  late = await setup({
    peek: (stage) => {
      if (stage !== "json") return;
      late.relauncher.cancel();
      told.push(late.relauncher.pageAsks());
      left = true;
    },
    stillRunning: () => !left
  });
  await late.relauncher.request();
  assert.deepEqual(told, ["leave"]);
  assert.deepEqual([late.sdbCalls.length, late.commands.length, late.failures], [1, 0, []]);
  assert.equal(late.relauncher.isBusy(), false);
  await late.server.close();
  // a page already told to attach: the start goes on
  let attached;
  attached = await setup({
    peek: (stage) => {
      if (stage !== "json") return;
      attached.relauncher.pageAsks();
      attached.relauncher.cancel();
    }
  });
  await attached.relauncher.request();
  await attached.settled();
  assert.equal(attached.commandsNamed("Page.navigate").length, 1);
  assert.equal(attached.relauncher.pageAsks(), "attach");
  await attached.server.close();
});

test("a second request while one is under way is ignored and logged", async () => {
  const t = await setup();
  const first = t.relauncher.request();
  const second = t.relauncher.request();
  await Promise.all([first, second]);
  await t.relauncher.request();
  await t.settled();
  assert.equal(t.sdbCalls.length, 1);
  assert.equal(t.logs.filter(([event]) => event === "relaunch-ignored").length, 2);
  assert.equal(t.relauncher.isBusy(), true);
  // Each ignored request tells its page, so no page waits on "Starting" forever.
  assert.deepEqual(t.failures, ["BUSY", "BUSY"]);
  assert.equal(t.commandsNamed("Page.navigate").length, 1);
  // The shared-folder-visible log never names the debug port.
  assert.equal(JSON.stringify(t.logs).includes("33001"), false);
  await t.server.close();
});

const scriptRuns = (t) =>
  t.commandsNamed("Runtime.evaluate").filter((command) => command.params.expression === SCRIPT)
    .length;

test("a script registered for new documents is not injected again after reloads or in-site navigation", async () => {
  const t = await setup({ atStart: true });
  await t.relauncher.request();
  await t.settled();
  for (let i = 0; i < 3; i += 1)
    t.connection().send(JSON.stringify({ method: "Page.loadEventFired", params: {} }));
  await t.settled();
  assert.equal(t.commandsNamed("Page.addScriptToEvaluateOnNewDocument").length, 1);
  assert.equal(scriptRuns(t), 0);
  await t.server.close();
});

test("the site opens again when the TV loads the app's own page again, and only then", async () => {
  const t = await setup();
  await t.relauncher.request();
  await t.settled();
  const navigated = (url, parentId) =>
    t
      .connection()
      .send(
        JSON.stringify({ method: "Page.frameNavigated", params: { frame: { url, parentId } } })
      );
  navigated("file:///index.html");
  navigated("https://site.invalid/tv");
  navigated("file:///frame.html", "1");
  navigated("https://site.invalid/two");
  await t.settled();
  assert.equal(t.commandsNamed("Page.navigate").length, 1);
  navigated("file:///index.html");
  await t.settled();
  assert.equal(t.commandsNamed("Page.navigate").length, 2);
});

test("without document-start injection the script runs once per load, reloads included", async () => {
  const t = await setup({ atStart: false });
  await t.relauncher.request();
  await t.settled();
  assert.equal(t.commandsNamed("Page.addScriptToEvaluateOnNewDocument").length, 0);
  for (let i = 0; i < 3; i += 1)
    t.connection().send(JSON.stringify({ method: "Page.loadEventFired", params: {} }));
  await t.settled();
  assert.equal(scriptRuns(t), 3);
  await t.server.close();
});

test("a user agent is set before the navigation", async () => {
  const t = await setup({ userAgent: "Mozilla/5.0 (Test)" });
  await t.relauncher.request();
  await t.settled();
  const methods = t.commands.map((command) => command.method);
  assert.ok(methods.indexOf("Network.setUserAgentOverride") < methods.indexOf("Page.navigate"));
  assert.equal(
    t.commandsNamed("Network.setUserAgentOverride")[0].params.userAgent,
    "Mozilla/5.0 (Test)"
  );
  await t.server.close();
});

test("the relaunch waits until the app has left, and the attach retries while the app runs", async () => {
  const t = await setup({ runningFor: 3, jsonFailures: 4 });
  await t.relauncher.request();
  await t.settled();
  assert.equal(t.counts().list, 4 + 4, "4 looks until it left, one before each attach retry");
  assert.equal(t.counts().json, 5);
  assert.equal(t.commandsNamed("Page.navigate").length, 1);
  await t.server.close();
});

test("the relaunch waits as long as the page takes to leave, and an answer that is not a list is retried", async () => {
  const t = await setup({ runningFor: 500, jsonNotList: 2 });
  await t.relauncher.request();
  await t.settled();
  assert.equal(t.counts().list, 501 + 2);
  assert.equal(t.sdbCalls.length, 1);
  assert.equal(t.counts().json, 3);
  assert.equal(t.commandsNamed("Page.navigate").length, 1);
  await t.server.close();
});

test("an app list the TV refuses is a failure; an app that ends before DevTools has it was left", async () => {
  const noList = await setup({ listError: true });
  await noList.relauncher.request();
  assert.deepEqual(noList.failures, ["APP_LIST"]);
  assert.equal(noList.sdbCalls.length, 0);
  await noList.server.close();
  // Back on its start screen: nothing comes back over where the person went.
  const ended = await setup({ jsonFailures: 1, endsAfterDebug: true });
  await ended.relauncher.request();
  assert.deepEqual(ended.failures, []);
  assert.ok(ended.logs.some(([e, d]) => e === "relaunch-failed" && d.reason === "APP_ENDED"));
  assert.equal(ended.relauncher.isBusy(), false);
  await ended.server.close();
});

test("an sdb failure is logged, reported once, and a new request is allowed", async () => {
  const t = await setup({ sdbError: "SDB_UNREACHABLE" });
  await t.relauncher.request();
  assert.deepEqual(t.failures, ["SDB_UNREACHABLE"]);
  assert.deepEqual(t.logs.at(-1), ["idle", 1], "over once the failure was told");
  assert.equal(t.relauncher.isBusy(), false);
  assert.ok(t.logs.some(([event]) => event === "relaunch-failed"));
  await t.relauncher.request();
  assert.equal(t.sdbCalls.length, 2);
  await t.server.close();
});

test("an answer without a port is a failure", async () => {
  const noPort = await setup({ sdbOutput: "debug refused\n" });
  await noPort.relauncher.request();
  assert.deepEqual(noPort.failures, ["SDB_NO_PORT"]);
  await noPort.server.close();
});

test("a session that closes before the page loaded, the app still running, is a failure; else not", async () => {
  const early = await setup({ appOutlivesDevTools: true });
  await early.relauncher.request();
  await early.settled();
  early.connection().close();
  await early.until(() => !early.relauncher.isBusy(), "the relauncher to see DevTools close");
  await early.until(() => early.failures.length > 0, "the failure");
  assert.deepEqual(early.failures, ["CDP_CLOSED"]);
  await early.server.close();
  // Back on the start screen ends the app before the site loaded: it was left, nothing comes back
  let left = false;
  const ended = await setup({ appOutlivesDevTools: true, stillRunning: () => !left });
  await ended.relauncher.request();
  await ended.settled();
  left = true;
  ended.connection().close();
  await ended.until(
    () => ended.logs.some(([event]) => event === "cdp-close-before-load"),
    "the relauncher to look at the app"
  );
  assert.deepEqual(ended.failures, []);
  await ended.server.close();
  const late = await setup();
  await late.relauncher.request();
  await late.settled();
  late.connection().send(JSON.stringify({ method: "Page.loadEventFired", params: {} }));
  await late.until(() => late.logs.some(([event]) => event === "page-load"), "the page to load");
  late.connection().close();
  await late.until(() => !late.relauncher.isBusy(), "the relauncher to see DevTools close");
  assert.deepEqual(late.failures, []);
  assert.deepEqual(late.logs.at(-1), ["idle", 0]);
  await late.server.close();
});

test("when DevTools closes, the next request is accepted", async () => {
  const t = await setup();
  await t.relauncher.request();
  await t.settled();
  t.connection().close();
  // The close arrives when the machine gets to it, not after a fixed pause.
  await t.until(() => !t.relauncher.isBusy(), "the relauncher to see DevTools close");
  assert.equal(t.relauncher.isBusy(), false);
  await t.relauncher.request();
  assert.equal(t.sdbCalls.length, 2);
  await t.server.close();
});

test("a message that is not JSON, and a command error, are tolerated and logged", async () => {
  const t = await setup();
  await t.relauncher.request();
  await t.settled();
  t.connection().send("not json");
  t.connection().send(JSON.stringify({ id: 2, error: { message: "boom" } }));
  t.connection().send(JSON.stringify({ error: {} }));
  await t.until(
    () => t.logs.some(([event, detail]) => event === "cdp-error" && detail.message === "boom"),
    "the relauncher to log the DevTools error"
  );
  assert.ok(t.logs.some(([event, detail]) => event === "cdp-error" && detail.message === "boom"));
  await t.until(
    () => t.logs.some(([event, detail]) => event === "cdp-error" && detail.id === null),
    "the error without an id or message"
  );
  assert.ok(t.logs.some(([e, d]) => e === "cdp-error" && d.id === null && d.message === ""));
  await t.server.close();
});

test("the DevTools port is reported to a test build's hook", async () => {
  const ports = [];
  const t = await setup({ onPort: (port) => ports.push(port) });
  await t.relauncher.request();
  await t.settled();
  assert.equal(ports.length, 1);
  assert.equal(ports[0], 33001);
  await t.server.close();
});
