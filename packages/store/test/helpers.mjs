import { fileURLToPath } from "node:url";
import crypto from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { entry } from "../../catalog-tools/test/helpers.mjs";
import { file, tarGz } from "../../core/test/tar-helper.mjs";
import { makeTpk } from "../../core/test/tpk-helper.mjs";
import { tempDir as madeDir } from "../../core/test/temp-dir.mjs";

const require = createRequire(import.meta.url);
const tools = require("@tizenshelf/catalog-tools");

export const NOW = new Date("2026-12-01T12:00:00Z");
export const MIRRORS = ["https://m.example/", "https://m.example/"];

export function tempDir(prefix = "os-store-") {
  return madeDir(prefix);
}

/**
 * A signed catalog on disk, signed by a local Sigstore of its own; `root` is that Sigstore's
 * trusted root, which the store trusts in place of the real one. `entries` maps an id to its fields and its
 * rollout stamp; `fetch` serves the site from memory the way a mirror would.
 */
export async function catalogSite(entries, options = {}) {
  const dir = tempDir("os-site-");
  const sigstore = tools.localSigstore();
  const site = path.join(dir, "site");
  const apps = path.join(dir, "apps");
  mkdirSync(apps);
  const rollout = {};
  for (const [id, fields] of Object.entries(entries)) {
    const { stamp, ...rest } = fields;
    writeFileSync(path.join(apps, id + ".json"), JSON.stringify(entry(id, rest)));
    rollout[id] = stamp ?? { approvedBy: "human", mergedAt: "2026-12-01T00:00:00Z" };
  }
  let revocationsPath;
  if (options.revocations) {
    revocationsPath = path.join(dir, "revocations.json");
    writeFileSync(revocationsPath, JSON.stringify(options.revocations));
  }
  let communityPath;
  if (options.community) {
    communityPath = path.join(dir, "community.json");
    writeFileSync(communityPath, JSON.stringify(options.community));
  }
  await tools.publish({
    entriesDir: apps,
    siteDir: site,
    now: NOW,
    signer: sigstore.signer,
    trust: sigstore.trust,
    rollout,
    revocationsPath,
    communityPath
  });
  const root = sigstore.trustedRoot;
  const requests = [];
  const fetch = (url) => {
    requests.push(url);
    if (options.fail)
      return Promise.reject(Object.assign(new Error("offline"), { code: "FETCH_FAILED" }));
    try {
      return Promise.resolve(readFileSync(path.join(site, url.slice("https://m.example/".length))));
    } catch {
      return Promise.resolve(null);
    }
  };
  return { dir, site, root, fetch, requests };
}

// ---- installs: a module tarball, a signing identity, the real runtime and a fake TV ----

const core = require("@tizenshelf/core");
const { runtimeFiles } = require("@tizenshelf/runtime");

export const runtime = runtimeFiles();

export function testIdentity() {
  const dir = path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    "..",
    "..",
    "core",
    "test",
    "fixtures"
  );
  const { password } = JSON.parse(readFileSync(path.join(dir, "identities.json"), "utf8"));
  return {
    author: core.readPkcs12(readFileSync(path.join(dir, "author-forge.p12")), password),
    distributor: core.readPkcs12(readFileSync(path.join(dir, "distributor-forge.p12")), password)
  };
}

/** A catalog entry for a TizenBrew app module and the tarball its artifact is. */
export function moduleArtifact(id, version = "1.0.0") {
  const data = tarGz(
    file(
      "package/package.json",
      JSON.stringify({
        name: id,
        version,
        appName: "Demo",
        packageType: "app",
        appPath: "app/index.html"
      })
    ),
    file("package/app/index.html", "<html><body>" + id + " " + version + "</body></html>")
  );
  const listed = core.validateEntry({
    id,
    name: "Demo",
    summary: "A demo.",
    category: "tools",
    kind: "tizenbrew-app",
    source: { type: "npm", package: id, version, maintainers: ["a"] },
    artifact: {
      url: "https://example.invalid/" + id + ".tgz",
      sha256: crypto.createHash("sha256").update(data).digest("hex"),
      size: data.length
    },
    author: { name: "A", confirmed: true },
    badge: "reviewed",
    privileges: [],
    hosts: [],
    minTizen: "5.5",
    debugStart: false,
    rollout: { approvedBy: "human", mergedAt: "2026-12-01T00:00:00Z" }
  });
  return { entry: listed, data };
}

/** A catalog entry for a native app and the .tpk its artifact is; `app` and `files` as in makeTpk. */
export function nativeArtifact(id, version = "1.0.0", { app = {}, files = {}, listed = {} } = {}) {
  const pkg = app.pkg ?? "org.example." + id;
  const data = makeTpk({ pkg, version, ...app }, files);
  const { entry: base } = moduleArtifact(id, version);
  return {
    data,
    entry: core.validateEntry({
      ...base,
      kind: "tpk",
      package: pkg,
      source: {
        type: "github-release",
        repo: "example/" + id,
        ownerId: 1,
        tag: "v" + version,
        asset: id + ".tpk"
      },
      artifact: {
        url: "https://example.invalid/" + id + ".tpk",
        sha256: crypto.createHash("sha256").update(data).digest("hex"),
        size: data.length
      },
      privileges: ["http://tizen.org/privilege/internet"],
      hosts: ["*"],
      minTizen: "7.0",
      ...listed
    })
  };
}

/** A catalog with the given artifacts; entries can be swapped to publish an "update". */
export function fakeCatalog(...artifacts) {
  const byId = new Map(artifacts.map((item) => [item.entry.id, item]));
  const catalog = {
    byId,
    entry: (id) => byId.get(id)?.entry ?? null,
    installable: (id) => byId.get(id)?.entry ?? null,
    knownEntry: (id) => byId.get(id)?.entry ?? null,
    expired: false,
    stale: false,
    usable: () => !catalog.expired,
    late: () => false,
    clockWrong: () => false,
    fresh: () => !catalog.stale,
    listed: (id) => byId.get(id)?.entry ?? null,
    names: (packageId) => [...byId.keys()].some((id) => core.packageIdFor(id) === packageId),
    revokedVersions: new Set(),
    revoked: (entry, version) => catalog.revokedVersions.has(entry.id + "@" + version),
    withdrawn: (id, version) => (catalog.revokedVersions.has(id + "@" + version) ? "broken" : null),
    refuses: () => null,
    artifact: async (entry, onBytes) => {
      const found = byId.get(entry.id);
      if (!found) throw Object.assign(new Error("no such file"), { code: "NOT_FOUND" });
      // arrives in a hundred pieces, as a download over the network does
      for (let i = 1; onBytes && i <= 100; i++) onBytes(Math.floor((found.data.length * i) / 100));
      return found.data;
    },
    publish: (item) => byId.set(item.entry.id, item)
  };
  return catalog;
}

/** What sdbd answers to `0 vd_applist`, as a TV with Tizen 9 writes it. */
export const appList = (...ids) =>
  "\r\nget app list...\r\napps count: " +
  ids.length +
  "\r\n" +
  ids
    .map((id) => `--------------app_tizen_id                          =${id}-------------\r\n`)
    .join("");

/** A TV's installer and app list: records commands, prints percent lines, can be told to fail. */
export function fakeTv() {
  const tv = {
    commands: [],
    installed: new Map(),
    running: new Set(),
    failNext: null,
    cutShort: false,
    closeBeforeResult: false,
    timeoutAfterInstall: false,
    /** `appuninstall` ends without a word, as Tizen 10 does now and then. */
    silentRemoval: false,
    stagedPaths: [],
    staged: [],
    sdb: {
      packageCommand: async (command, options) => {
        tv.commands.push(command);
        const [, verb, packageId, staged] = command.split(" ");
        if (verb === "vd_appinstall") {
          tv.staged.push(readFileSync(staged));
          tv.stagedPaths.push(staged);
          if (options?.onOutput) {
            options.onOutput("installing[10]\n");
            options.onOutput("installing[55]\ninstalling[9");
            options.onOutput("0]\n");
          }
          if (tv.failNext) {
            const code = tv.failNext;
            tv.failNext = null;
            return { ok: false, code, line: "install failed", output: "", accepted: true };
          }
          // the TV takes a package over an app only from the author who signed that one
          const own = testIdentity().author.chain[0];
          const other = [...tv.certs].some(
            ([id, cert]) =>
              (id === packageId || id.startsWith(packageId + ".")) &&
              tv.installed.has(id) &&
              !cert.equals(own)
          );
          if (other) {
            return {
              ok: false,
              code: "INSTALL_REFUSED_AUTHOR",
              line: "",
              output: "",
              accepted: true
            };
          }
          const native = core.tpk.signedTpk(readFileSync(staged));
          if (native) {
            if (tv.cutShort)
              return { ok: false, code: "SDB_CLOSED", line: "cut", output: "", accepted: true };
            tv.installed.set(native.appId, { version: native.version, packageId });
            return tv.timeoutAfterInstall
              ? { ok: false, code: "SDB_TIMEOUT", line: "slow", output: "", accepted: true }
              : { ok: true, code: null, line: "", output: "", accepted: true };
          }
          const config = core.zip
            .readZip(readFileSync(staged))
            .find((e) => e.name === "config.xml");
          const xml = core.zip.inflateEntry(config).toString("utf8");
          const version = /<widget[^>]* version="([^"]+)"/.exec(xml)[1];
          // the TV knows the app by the application id in its config.xml
          const appId = /<tizen:application[^>]* id="([^"]+)"/.exec(xml)?.[1] ?? packageId + ".App";
          if (tv.cutShort)
            return { ok: false, code: "SDB_CLOSED", line: "cut", output: "", accepted: true };
          const trial = / key="tizenshelf\.trial" value="([^"]*)"/.exec(xml)?.[1];
          tv.installed.set(appId, trial ? { version, trial } : { version });
          // sdbd ended the shell before the result line, while the TV went on installing.
          if (tv.closeBeforeResult) {
            return {
              ok: false,
              code: "INSTALL_FAILED",
              line: "no result from the TV",
              output: "",
              accepted: true,
              noResult: true
            };
          }
          if (tv.timeoutAfterInstall) {
            return { ok: false, code: "SDB_TIMEOUT", line: "slow", output: "", accepted: true };
          }
        } else if (verb === "vd_appuninstall") {
          tv.installed.delete(packageId + ".App");
          tv.certs.delete(packageId + ".App");
        } else if (verb === "appuninstall") {
          for (const [id, info] of tv.installed) {
            if (info.packageId !== packageId) continue;
            tv.installed.delete(id);
            tv.certs.delete(id);
          }
          if (tv.silentRemoval) {
            return {
              ok: false,
              code: "INSTALL_FAILED",
              line: "no result from the TV",
              output: "",
              accepted: true,
              noResult: true
            };
          }
        }
        return { ok: true, code: null, line: "", output: "", accepted: true };
      }
    },
    sdbShell: async (command) => {
      if (command.startsWith("0 was_kill ")) tv.running.delete(command.slice(11));
      return command === "0 vd_applist"
        ? appList("TizenShelf.App", ...tv.installed.keys())
        : "0 getduid\nABCDEF123456XYZ\n";
    },
    isRunning: async (appId) => tv.running.has(appId),
    endApp: async (appId) => tv.running.delete(appId),
    /** The person looks at the store, not at another app. */
    storeInFront: false,
    /** What signed an app, when the TV says it: application id to certificate. */
    certs: new Map(),
    authorCert: (appId) => tv.certs.get(appId) ?? null,
    appInfoError: null,
    appInfo: async (appId) => {
      if (tv.appInfoError) throw tv.appInfoError;
      return tv.installed.get(appId) ?? null;
    }
  };
  return tv;
}

export function installerDeps(overrides = {}) {
  const dir = tempDir("os-installer-");
  const tv = overrides.tv ?? fakeTv();
  return {
    dir,
    tv,
    deps: {
      identity: () => testIdentity(),
      runtime: () => runtime,
      sdb: tv.sdb,
      isRunning: tv.isRunning,
      endApp: tv.endApp,
      storeInFront: () => tv.storeInFront,
      appInfo: tv.appInfo,
      stageDir: path.join(dir, "stage"),
      packagesDir: path.join(dir, "packages"),
      now: () => NOW,
      ...overrides.deps
    }
  };
}

/**
 * A clock of the test's own in place of the timers that `names` names (CI also runs these tests on
 * Node 18, whose test runner has none): `tick` moves it on and runs what is due, in its order.
 */
export function fakeClock(t, names) {
  let now = 0;
  let timers = [];
  const set = (repeats) => (fn, ms) => {
    const timer = { fn, at: now + ms, every: repeats ? ms : 0, unref() {} };
    timers.push(timer);
    return timer;
  };
  const clear = (timer) => (timers = timers.filter((other) => other !== timer));
  const fakes = {
    setTimeout: set(false),
    clearTimeout: clear,
    setInterval: set(true),
    clearInterval: clear
  };
  for (const name of names) {
    t.mock.method(globalThis, name, fakes[name]);
    const clearName = name.replace("set", "clear");
    t.mock.method(globalThis, clearName, fakes[clearName]);
  }
  return {
    tick(ms) {
      const end = now + ms;
      for (;;) {
        const next = timers.filter((timer) => timer.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!next) break;
        now = next.at;
        if (next.every) next.at += next.every;
        else clear(next);
        next.fn();
      }
      now = end;
    }
  };
}
