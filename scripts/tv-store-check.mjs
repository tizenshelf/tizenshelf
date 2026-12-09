// Laptop-side check of the store service on a TV (not part of `npm run check`).
//
//   node scripts/tv-store-check.mjs <tv-ip> [--entry path/to/tizentube.json]
//        [--laptop-ip <ip>] [--agent <dir with .token>] [--keep]
//   node scripts/tv-store-check.mjs --dry-run
//   node scripts/tv-store-check.mjs <tv-ip> --agent <dir> --look --entries <dir of entry files>
//
// What it does, in order:
//   1. Makes a throwaway catalog (signed by a local Sigstore) holding TizenTube, and builds the
//      store as a TEST build that trusts that root and reads the catalog from this laptop.
//      The test build mirrors one status line per service event to
//      /home/owner/share/tizenshelf/test-status/TizenShelf.jsonl (no secrets).
//   2. Signs the store with the laptop's TizenBrew Installer identity, installs it through
//      the dev agent as TizenShelf, hands the store that same certificate the way the installer
//      does (tv-handoff.mjs: served from this laptop, pointer and descriptor written to the TV's
//      staging folder) and starts it with `0 debug`; the store takes the certificate at start.
//   3. Drives the store's API from the page through DevTools (Runtime.evaluate): reads the
//      token from the store's private folder, starts the service, refreshes the catalog,
//      installs TizenTube, then publishes a second version, updates, undoes and removes it.
//      After every job it reads the job's result and stops with its code when the job failed.
//   4. Site modifications: starts the packed TizenTube normally (its runtime relaunches itself
//      with DevTools), reads that DevTools port from the test-status mirror (test builds publish it), reloads the
//      YouTube page over CDP (Page.reload) and checks that TizenTube's globals are there again
//      afterwards, which only happens if the runtime's own CDP session survived the reload. An
//      app the TV does not list is never launched.
//   5. Reads the notice file and the health rows, prints the test-status lines, uninstalls
//      TizenTube and the store (unless --keep).
//
// --look shows the store on the TV with a full catalog instead of running the cycle: the catalog
// holds every entry in --entries plus one with a long name (tv-look.mjs). The store is installed,
// handed its certificate, started with `0 debug` and its catalog refreshed; the DevTools port is
// printed, and the catalog is served until SIGINT or SIGTERM, which close the store and uninstall
// it and every app it installed meanwhile. It installs no app itself.
//
// --dry-run builds, signs and serves nothing to a TV: it checks the catalog, the test build,
// the signature and the certificate handoff (against the built store service, on this laptop),
// then stops. Needs a built repo (`npm run build`). It installs and
// removes apps, so run it only on a TV set aside for tests.
//
// The dev agent is not part of this repository: a small service on the TV that listens on
// port 2799 and runs package commands (install, launch, debug, read a file) for a caller that
// sends the token from <dir>/.token in the x-agent-token header. Pass that dir with --agent.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildWidget } from "../packages/store/scripts/build-widget.mjs";
import { readLocalIdentity, signLocal } from "../packages/store/scripts/sign-local.mjs";
import { dryHandoff, offerCertificate, SDK_TOOLS } from "./tv-handoff.mjs";
import { lookEntries } from "./tv-look.mjs";

const require = createRequire(import.meta.url);
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const core = require(path.join(root, "packages", "core", "dist", "index.js"));
const tools = require(path.join(root, "packages", "catalog-tools", "dist", "index.js"));

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const dryRun = flag("--dry-run");
const look = flag("--look");
const lookDir = option("--entries", "");
if (look && !lookDir) {
  console.error("--look needs --entries <dir of catalog entry files>");
  process.exit(2);
}
const tv = args.find((arg) => /^\d+\.\d+\.\d+\.\d+$/.test(arg));
if (!dryRun && !tv) {
  console.error("Usage: node scripts/tv-store-check.mjs <tv-ip> | --dry-run");
  process.exit(2);
}
const entryPath = option(
  "--entry",
  path.join(root, "..", "tizenshelf-catalog", "apps", "tizentube.json")
);
const agentDir = option("--agent", "");
const STORE_PACKAGE = "TizenShelf";
const STORE_APP = STORE_PACKAGE + ".App";
const STORE_SERVICE = STORE_PACKAGE + ".Svc";
const TEST_STATUS = "/home/owner/share/tizenshelf/test-status/" + STORE_PACKAGE + ".jsonl";
const NOTICE = "/home/owner/share/tizenshelf/updates.json";

const started = Date.now();
const step = (name, detail) =>
  console.log(`[${((Date.now() - started) / 1000).toFixed(1)}s] ${name}`, detail ?? "");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const work = mkdtempSync(path.join(os.tmpdir(), "tizenshelf-store-check-"));

function laptopAddress() {
  const given = option("--laptop-ip");
  if (given) return given;
  for (const list of Object.values(os.networkInterfaces())) {
    for (const item of list ?? [])
      if (item.family === "IPv4" && !item.internal) return item.address;
  }
  throw new Error("No network address found; pass --laptop-ip");
}

// ---- 1. the throwaway catalog and the test build ----

// A local Sigstore stands in for Fulcio and Rekor: the test build trusts its root instead.
const sigstore = tools.localSigstore();
const siteDir = path.join(work, "site");

const address = dryRun ? "127.0.0.1" : laptopAddress();
const server = http.createServer((request, response) => {
  const url = decodeURIComponent((request.url ?? "/").split("?")[0]);
  try {
    const file = url.startsWith("/site/")
      ? path.join(siteDir, url.slice("/site/".length))
      : url === "/" + STORE_PACKAGE + ".wgt"
        ? path.join(work, "TizenShelf.signed")
        : null;
    if (!file || path.relative(work, file).startsWith("..")) throw new Error("no such file");
    const data = readFileSync(file);
    response.writeHead(200, {
      "content-type": "application/octet-stream",
      "content-length": data.length
    });
    response.end(data);
  } catch {
    response.writeHead(404);
    response.end();
  }
});
await new Promise((resolve) => server.listen(0, dryRun ? "127.0.0.1" : "0.0.0.0", resolve));
const base = `http://${address}:${server.address().port}`;

// --look: every entry in the folder and the long one; else the one entry the cycle installs
const catalog = look
  ? lookEntries(lookDir, core)
  : [core.validateEntry(JSON.parse(readFileSync(entryPath, "utf8")))];
const baseEntry = catalog[0];
const ENTRY_ID = baseEntry.id;
const APP_PACKAGE = core.packageIdFor(ENTRY_ID);
async function publishVersion(label) {
  const entry = {
    ...baseEntry,
    source: {
      ...baseEntry.source,
      version: label ? baseEntry.source.version + "-" + label : baseEntry.source.version
    }
  };
  const entries = path.join(work, "entries");
  mkdirSync(entries, { recursive: true });
  for (const item of [entry].concat(catalog.slice(1)))
    writeFileSync(path.join(entries, item.id + ".json"), JSON.stringify(item));
  await tools.publish({
    entriesDir: entries,
    siteDir,
    now: new Date(),
    signer: sigstore.signer,
    trust: sigstore.trust,
    rollout: Object.fromEntries(
      catalog.map((item) => [item.id, { approvedBy: "human", mergedAt: "2026-12-01T00:00:00Z" }])
    )
  });
  return entry.source.version;
}
const firstVersion = await publishVersion("");
step(
  "test catalog published",
  look
    ? { entries: catalog.length, ids: catalog.map((item) => item.id) }
    : { entry: ENTRY_ID, version: firstVersion, package: APP_PACKAGE }
);
const testConfig = path.join(work, "test-config.json");
writeFileSync(
  testConfig,
  JSON.stringify({ mirrors: [base + "/site/", base + "/site/"], root: sigstore.trustedRoot })
);

const built = await buildWidget({
  outDir: path.join(work, "out"),
  env: { TIZENSHELF_TEST_BUILD: "1", TIZENSHELF_TEST_CONFIG: testConfig }
});
// the identity the test build is signed with is the one the store is handed (its device ids fit
// the TV the build is for)
const identity = readLocalIdentity();
await signLocal(built.file, path.join(work, "TizenShelf.signed"), identity);
const signed = core.zip
  .readZip(readFileSync(path.join(work, "TizenShelf.signed")))
  .map((entry) => entry.name);
step("store built (test build) and signed", {
  files: signed.length,
  signed: signed.includes("signature1.xml") && signed.includes("author-signature.xml")
});
if (dryRun) {
  step("certificate handoff against the built service", await dryHandoff(identity));
  step("dry run done, nothing sent to a TV", work);
  server.close();
  process.exit(0);
}

// ---- the dev agent ----

if (!agentDir) {
  console.error("Pass --agent <dir with the dev agent's .token> to reach the TV");
  process.exit(2);
}
const agentToken = readFileSync(path.join(agentDir, ".token"), "utf8").trim();
async function agent(route, body = {}, timeoutMs = 300000) {
  const response = await fetch(`http://${tv}:2799/${route}`, {
    method: "POST",
    headers: { "x-agent-token": agentToken },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs)
  });
  return response.json();
}
async function readRemote(file) {
  const answer = await agent("read", { path: file }, 15000).catch(() => ({}));
  return answer.data ? Buffer.from(answer.data, "base64").toString("utf8") : null;
}
// The platform's own way to close an app (the dev agent cannot while it runs a debug launch).
async function closeApp(appId) {
  await fetch(`http://${tv}:8001/api/v2/applications/${appId}`, { method: "DELETE" }).catch(
    () => null
  );
  await sleep(1500);
}
// `0 debug` fails while sdbd is busy with another client (it serves one session at a time):
// close the app, wait a little longer each time, and ask again.
async function debugPort(appId) {
  let answer;
  for (let i = 0; i < 6; i += 1) {
    answer = await agent("debug", { appId }, 60000).catch((error) => ({ error: String(error) }));
    const match = /port[^0-9]*(\d+)/i.exec(answer.output ?? "");
    if (match) return Number(match[1]);
    step("debug retry (sdbd busy?)", answer.error ?? answer.output);
    await closeApp(appId);
    await sleep(2500 + i * 1500);
  }
  throw new Error("no debug port for " + appId + " after 6 tries: " + JSON.stringify(answer));
}

// The TV's own list of apps: an app it does not list is never launched (the TV shows a system
// error for it).
async function listed(appId) {
  const answer = await fetch(`http://${tv}:8001/api/v2/applications/${appId}`, {
    signal: AbortSignal.timeout(10000)
  })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null);
  return answer?.id === appId;
}

// The packages that stay on the TV after the end, and whether the TV stopped answering.
const left = [];
let silent = false;
/**
 * Uninstalls a package and says when the TV does not say it is gone: what stays behind on the TV
 * must not read like a step that worked. (A package that was not there is gone too.) Once the TV
 * does not answer at all, the next packages are not asked for again: they are left installed.
 */
async function uninstall(name, packageId, appId = packageId + ".App") {
  let answered = !silent;
  const answer = silent
    ? {}
    : await agent("uninstall", { packageId }).catch((e) => {
        answered = false;
        return { error: String(e) };
      });
  const status = silent
    ? 0
    : await fetch(`http://${tv}:8001/api/v2/applications/${appId}`, {
        signal: AbortSignal.timeout(10000)
      }).then(
        (r) => r.status,
        () => 0
      );
  const refused = answer.error || answer.result?.ok === false;
  if (!answered && status === 0) {
    silent = true;
    left.push(packageId);
    step(`${name}: no answer from the TV`);
    process.exitCode = 1;
  } else if (status === 200 || (refused && status !== 404)) {
    left.push(packageId);
    step(`${name}: STILL INSTALLED, remove ${packageId} on the TV`, answer);
    process.exitCode = 1;
  } else step(name, answer);
}

// Every wait has a limit and says what it was waiting for.
async function waitFor(label, seconds, check) {
  const deadline = Date.now() + seconds * 1000;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`timed out after ${seconds} s waiting for ${label}`);
    await sleep(1000);
  }
}
function withTimeout(promise, ms, label) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`timed out after ${ms / 1000} s: ${label}`)), ms);
    })
  ]).finally(() => clearTimeout(timer));
}

// ---- DevTools ----

async function pagesOn(port) {
  const list = await fetch(`http://${tv}:${port}/json`, { signal: AbortSignal.timeout(1500) })
    .then((r) => r.json())
    .catch(() => []);
  return Array.isArray(list) ? list.filter((item) => item.type === "page") : [];
}

// A test build's runtime publishes the DevTools port it opened in the test-status mirror (the TV's
// sdb shell will not list sockets). The newest "devtools" line of the package is the one.
async function mirroredPorts(packageId) {
  const text = await readRemote(`/home/owner/share/tizenshelf/test-status/${packageId}.jsonl`);
  const ports = [];
  for (const line of (text ?? "").trim().split("\n")) {
    try {
      const item = JSON.parse(line);
      if (item.e === "devtools" && Number.isInteger(item.port)) ports.push(item.port);
    } catch {
      // A half-written line.
    }
  }
  return ports.reverse();
}

async function findPage(packageId, wanted, seconds = 60) {
  return waitFor(
    `a DevTools page of ${packageId} (ports come from the test-status mirror)`,
    seconds,
    async () => {
      for (const port of await mirroredPorts(packageId)) {
        const target = (await pagesOn(port)).find(wanted);
        if (target) return { port, target };
      }
      return null;
    }
  );
}

async function openPage(port, wanted) {
  let target;
  for (let i = 0; i < 40 && !target; i += 1) {
    target = (await pagesOn(port)).find(wanted);
    if (!target) await sleep(500);
  }
  if (!target) throw new Error("no page on port " + port);
  return connectPage(port, target);
}

async function connectPage(port, target) {
  const client = await core.connectWebSocket(
    target.webSocketDebuggerUrl.replace(/^ws:\/\/[^/]+/, `ws://${tv}:${port}`)
  );
  let id = 0;
  const waiting = new Map();
  const events = [];
  let closed = false;
  client.onMessage((text) => {
    const message = JSON.parse(text);
    if (message.id !== undefined && waiting.has(message.id)) {
      waiting.get(message.id)(message);
      waiting.delete(message.id);
    } else if (message.method) {
      events.push(message.method);
    }
  });
  client.onClose(() => (closed = true));
  const send = (method, params = {}) =>
    withTimeout(
      new Promise((resolve, reject) => {
        id += 1;
        waiting.set(id, (message) =>
          message.error ? reject(new Error(message.error.message)) : resolve(message.result)
        );
        if (!client.send(JSON.stringify({ id, method, params })))
          reject(new Error("the DevTools session is closed"));
      }),
      30000,
      "DevTools " + method
    );
  const evaluate = async (expression) => {
    const result = await send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true
    });
    if (result.exceptionDetails)
      throw new Error(result.exceptionDetails.exception?.description ?? "evaluation failed");
    return result.result.value;
  };
  return {
    send,
    evaluate,
    events,
    closed: () => closed,
    close: () => client.close(),
    url: target.url
  };
}

// What the page does for this check: read the token from the store's private folder,
// start the service, and call the API on the loopback (127.0.0.1 first, then localhost).
const PAGE_HELPER = `(function () {
  if (window.__osCheck) return "ready";
  var bases = ["http://127.0.0.1:2790", "http://localhost:2790"], base = null;
  function readToken() {
    return new Promise(function (resolve, reject) {
      // File.resolve throws NotFoundError at once while the service has not written the token:
      // uncaught in this callback it would leave the promise pending until the 30 s DevTools timeout.
      tizen.filesystem.resolve("wgt-private", function (dir) {
        try {
          dir.resolve("token").readAsText(function (text) { resolve(text.trim()); }, reject);
        } catch (error) {
          reject(error);
        }
      }, reject, "r");
    });
  }
  function startService() {
    var control = new tizen.ApplicationControl("http://tizen.org/appcontrol/operation/service", null, null, null,
      [new tizen.ApplicationControlData("cmd", ["start"])]);
    tizen.application.launchAppControl(control, "${STORE_SERVICE}", function () {}, function () {});
  }
  function request(root, token, method, route, body) {
    return fetch(root + route, { method: method, headers: { "X-TizenShelf-Token": token, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body) })
      .then(function (r) { return r.text().then(function (t) { return { status: r.status, body: t ? JSON.parse(t) : null, base: root }; }); });
  }
  function call(method, route, body) {
    return readToken().then(function (token) {
      var roots = base ? [base] : bases;
      return roots.reduce(function (chain, root) {
        return chain.then(function (done) {
          if (done) return done;
          return request(root, token, method, route, body).then(function (r) { base = root; return r; }, function () { return null; });
        });
      }, Promise.resolve(null)).then(function (r) { if (!r) throw new Error("the API did not answer on " + roots.join(" or ")); return r; });
    });
  }
  // Before the token goes anywhere: the service must prove it holds it (HMAC-SHA256 of a nonce).
  function hex(buffer) {
    return Array.prototype.map.call(new Uint8Array(buffer), function (b) { return (b < 16 ? "0" : "") + b.toString(16); }).join("");
  }
  function prove() {
    if (!window.crypto || !window.crypto.subtle) return Promise.resolve("no-subtle");
    var nonce = hex(window.crypto.getRandomValues(new Uint8Array(16)));
    return readToken().then(function (token) {
      var encoder = new TextEncoder();
      return window.crypto.subtle.importKey("raw", encoder.encode(token), { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
        .then(function (key) { return window.crypto.subtle.sign("HMAC", key, encoder.encode(nonce)); })
        .then(function (mac) {
          return fetch(bases[0] + "/whoami?nonce=" + nonce).then(function (r) { return r.json(); }).then(function (answer) {
            return answer.proof === hex(mac) ? "proved" : "IMPOSTOR";
          });
        });
    });
  }
  window.__osCheck = { call: call, startService: startService, prove: prove };
  return "installed";
})()`;

// Makes the page ready and the service answer, from a cold start: a debug launch can replace the first
// document right after attach (inject until the helper stays), a service that is not running yet is
// started by app control and asked again every few seconds, and the service must prove it holds the
// token before anything else is sent. Gives up with a message after 90 seconds.
async function attach(page) {
  await waitFor("the page helper to stay in the page", 30, async () => {
    await page.evaluate(PAGE_HELPER).catch(() => null);
    await sleep(1500);
    return (await page.evaluate("typeof window.__osCheck === 'object'").catch(() => false)) || null;
  });
  let tries = 0;
  const state = await waitFor(
    "the store service to answer (it is started by app control)",
    90,
    async () => {
      // A service not running yet needs starting again now and then (an acknowledged start may not have run).
      if (tries % 4 === 0)
        await page.evaluate("window.__osCheck.startService(), 'started'").catch(() => null);
      tries += 1;
      return page
        .evaluate("window.__osCheck.call('GET', '/state').catch(function (e) { return null; })")
        .catch(() => null);
    }
  );
  const proof = await page.evaluate(
    "window.__osCheck.prove().catch(function (e) { return 'error ' + e; })"
  );
  step("service identity", proof);
  if (proof === "IMPOSTOR") throw new Error("another program answers on the store's port");
  return state;
}

/** Installs the store, hands it the certificate and opens its page; the cycle and --look share it. */
async function startStore(results) {
  step("agent ping", await agent("ping", {}, 10000));
  results.install = await agent("install", {
    packageId: STORE_PACKAGE,
    url: `${base}/${STORE_PACKAGE}.wgt`
  });
  step("store installed", results.install);
  if (results.install.error || !(await listed(STORE_APP)))
    throw new Error("the store did not install: " + JSON.stringify(results.install));

  // The certificate, as the installer hands it over: the store takes it when its service starts.
  const offer = await offerCertificate({
    identity,
    host: address,
    tvIp: tv,
    write: async (name, text) => {
      const answer = await agent(
        "write",
        { path: SDK_TOOLS + name, data: Buffer.from(text).toString("base64") },
        15000
      );
      if (!answer.ok) throw new Error("could not write " + name + ": " + JSON.stringify(answer));
    }
  });
  step("certificate offered", { port: offer.server.port });

  const storePort = await debugPort(STORE_APP);
  const page = await openPage(storePort, () => true);
  step("store page open", page.url);
  const state = await attach(page);
  results.api = { base: state.base, apps: state.body.apps.map((app) => app.entryId) };
  step("API answers", results.api);
  // a store that kept a certificate from an earlier run does not look for the handoff
  const handed = state.body.certificate?.present
    ? "already had one"
    : await withTimeout(offer.outcome, 150000, "the store taking its certificate");
  await offer.server.close();
  step("certificate handoff", handed);
  if (handed !== "acked" && handed !== "already had one")
    throw new Error("the handoff ended " + handed + ": the store has no certificate");
  return { page, storePort };
}

async function main() {
  const results = {};
  const { page, storePort } = await startStore(results);

  const api = async (method, route, body) =>
    page.evaluate(
      `window.__osCheck.call(${JSON.stringify(method)}, ${JSON.stringify(route)}, ${JSON.stringify(body ?? null)} || undefined)`
    );
  const waitIdle = (label) =>
    waitFor("the store's queue to finish (" + label + ")", 180, async () => {
      const { body } = await api("GET", "/state");
      return body.queue.length === 0 ? body : null;
    });
  const appState = (body) => body.apps.find((app) => app.entryId === ENTRY_ID);
  // A job that failed stops the check with its code: nothing after it would mean anything.
  const jobOk = (label, answer, body) => {
    const failed = body.failures?.[ENTRY_ID];
    if (answer.status !== 200 || failed)
      throw new Error(
        label + " failed: " + (failed ? failed.code : "HTTP " + String(answer.status))
      );
  };

  results.refresh = await api("POST", "/catalog/refresh");
  step("catalog refresh", results.refresh.status);
  const afterRefresh = (await api("GET", "/state")).body;
  results.catalogEntries = afterRefresh.catalog?.entries.map((entry) => entry.id) ?? [];
  step("catalog", results.catalogEntries);

  results.installApp = await api("POST", "/install", { entryId: ENTRY_ID });
  const afterInstall = await waitIdle("install");
  jobOk("install", results.installApp, afterInstall);
  const installed = appState(afterInstall);
  step("install", {
    status: results.installApp.status,
    record: installed && [installed.status, installed.counter]
  });

  // Site modifications: start the packed app (its runtime opens DevTools by itself) and reload its page over CDP.
  await closeApp(APP_PACKAGE + ".App");
  if (!(await listed(APP_PACKAGE + ".App")))
    throw new Error("the TV does not list " + APP_PACKAGE + " after the install: not launched");
  await agent("launch", { appId: APP_PACKAGE + ".App" });
  const found = await findPage(APP_PACKAGE, (item) => /youtube\.com/.test(item.url));
  const site = await connectPage(found.port, found.target);
  const globals =
    "['__spatialNavigation__','navigate','isPipPlaying','queuedVideos'].filter(function (n) { return typeof window[n] !== 'undefined'; }).join()";
  const before = await waitFor("TizenTube's globals in the YouTube page", 60, () =>
    site.evaluate(globals).catch(() => "")
  );
  await site.send("Page.enable");
  await site.send("Page.reload");
  await sleep(8000);
  const survived = !site.closed();
  const after = survived ? await site.evaluate(globals).catch(() => "") : "";
  results.reload = { before, after, sessionSurvived: survived };
  step("reload over CDP", results.reload);
  site.close();
  await closeApp(APP_PACKAGE + ".App");
  page.close();

  // A second version, then update, undo and remove, through the store (the page is reopened).
  const nextVersion = await publishVersion("check2");
  step("second version published", nextVersion);
  const again = await openPage(storePort, () => true);
  await attach(again);
  const call = async (method, route, body) =>
    again.evaluate(
      `window.__osCheck.call(${JSON.stringify(method)}, ${JSON.stringify(route)}, ${JSON.stringify(body ?? null)} || undefined)`
    );
  const waitIdleOn = (label) =>
    waitFor("the store's queue to finish (" + label + ")", 180, async () => {
      const { body } = await call("GET", "/state");
      return body.queue.length === 0 ? body : null;
    });
  await call("POST", "/catalog/refresh");
  const offered = appState((await call("GET", "/state")).body);
  results.updateOffered = offered?.updateVersion ?? null;
  step("update offered", results.updateOffered);
  results.update = await call("POST", "/update", { entryId: ENTRY_ID });
  let updated = await waitIdleOn("update");
  jobOk("update", results.update, updated);
  const afterUpdate = appState(updated);
  step("update", {
    status: results.update.status,
    counter: afterUpdate?.counter,
    previous: Boolean(afterUpdate?.previous)
  });

  results.undo = await call("POST", "/undo", { entryId: ENTRY_ID });
  updated = await waitIdleOn("undo");
  jobOk("undo", results.undo, updated);
  const afterUndo = appState(updated);
  step("undo", {
    status: results.undo.status,
    counter: afterUndo?.counter,
    version: afterUndo?.version
  });

  results.remove = await call("POST", "/remove", { entryId: ENTRY_ID });
  updated = await waitIdleOn("remove");
  jobOk("remove", results.remove, updated);
  step("remove", { status: results.remove.status, gone: !appState(updated) });

  results.health = (await call("GET", "/health")).body;
  step(
    "health",
    results.health.map(
      (row) =>
        `${row.id}:${row.ok ? "ok" : "NOT OK (" + [row.code, ...Object.values(row.args ?? {})].join(" ") + ")"}`
    )
  );
  again.close();

  results.notice = await readRemote(NOTICE);
  step("notice file", results.notice);
  const status = await readRemote(TEST_STATUS);
  step("test-status lines", status ? status.trim().split("\n").length : "none");
  if (status) console.log(status.trim().split("\n").slice(-25).join("\n"));

  const ok =
    results.refresh.status === 200 &&
    results.catalogEntries.includes(ENTRY_ID) &&
    installed?.status === "installed" &&
    results.reload.sessionSurvived &&
    results.reload.after !== "" &&
    results.update.status === 200 &&
    afterUpdate?.counter === 2 &&
    results.undo.status === 200 &&
    afterUndo?.counter === 3 &&
    results.remove.status === 200 &&
    !appState(updated) &&
    results.notice !== null &&
    results.health.length === 6;
  console.log(ok ? "PASS: every step ok" : "CHECK: see the numbers above (every step must be ok)");
}

// --look: the store with the catalog, until the person looking stops it
let lookPage = null;
// (taken from the start: a stop while the store is being set up cleans up once it is)
// A second signal while the store is being closed and uninstalled does not cut that short; a
// closed terminal (SIGHUP) stops it the same way.
let stopping = false;
const stopped = new Promise((resolve) => {
  if (!look) return;
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"])
    process.on(signal, () => {
      step(stopping ? signal + ": already closing the store" : signal + ": closing the store");
      stopping = true;
      resolve();
    });
});
async function lookAround() {
  const { page, storePort } = await startStore({});
  lookPage = page;
  const refresh = await page.evaluate("window.__osCheck.call('POST', '/catalog/refresh')");
  step("catalog refresh", refresh.status);
  step("store DevTools", `http://${tv}:${storePort} (the page is ${page.url})`);
  // the process to signal, by number: a signal to the shell or the tool that started it does
  // not reach this process, which then keeps serving with the store on the TV
  step(
    "serving the catalog: Ctrl+C (SIGINT) or SIGTERM to process " +
      String(process.pid) +
      " closes the store and uninstalls it"
  );
  // found a moment after the catalog came; a later update gives them a version
  for (const end = Date.now() + 10000; !stopping && Date.now() < end; await sleep(1000)) {
    const state = await page.evaluate("window.__osCheck.call('GET', '/state')").catch(() => null);
    for (const app of state?.body?.apps ?? [])
      if (app.version === "" && !there.includes(app.entryId)) there.push(app.entryId);
  }
  step("already on the TV, kept", there);
  await stopped;
}
// The apps that were on the TV before the store, which finds them: they stay.
const there = [];
// The apps the store installed while someone looked: each goes with the store.
async function lookInstalled() {
  const state = await lookPage
    ?.evaluate("window.__osCheck.call('GET', '/state')")
    .catch(() => null);
  // (one without a version was found on the TV, not installed; the store itself goes last)
  return (state?.body?.apps ?? []).filter(
    (app) => app.version !== "" && app.entryId !== "tizenshelf" && !there.includes(app.entryId)
  );
}

try {
  await (look ? lookAround() : main());
} finally {
  if (look) {
    for (const app of await lookInstalled()) {
      const packageId = core.packageIdFor(app.entryId);
      await uninstall("uninstall " + packageId, packageId, app.appId);
    }
    lookPage?.close();
    await closeApp(STORE_APP);
    await uninstall("uninstall the store", STORE_PACKAGE);
  } else if (!flag("--keep")) {
    await uninstall("uninstall TizenTube", APP_PACKAGE);
    await closeApp(STORE_APP);
    await uninstall("uninstall the store", STORE_PACKAGE);
  }
  if (left.length)
    console.log(
      (silent ? "the TV did not answer: is it on? " : "") + "Left installed: " + left.join(", ")
    );
  server.close();
}
