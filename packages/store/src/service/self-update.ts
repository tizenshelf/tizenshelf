// SPDX-License-Identifier: GPL-3.0-only
// Updates the store itself: the install runs from a small helper app, because the store cannot outlive the install of its own package.

// The helper stays installed (out of the TV's app list): the store installs it
// once, and again when the store or its certificate changed, in the background
// after a start. Per update the store signs the new package, stages it where the
// TV's installer can read it, writes the plan (which package, which file, which
// sha256, when it expires) with its author signature into the shared folder and
// launches the helper. The helper checks the plan, installs the update, writes a
// result and opens the store. With the plan goes the store as it is installed, packed and signed:
// the helper puts it back when the new store does not start.

import * as crypto from "crypto";
import * as fs from "fs";
import * as net from "net";
import * as path from "path";
import { fromString } from "@tizenshelf/core/dist/buffers";
import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import { checkOnlyManifest, readConfigXml } from "@tizenshelf/core/dist/config-xml";
import { codedError } from "@tizenshelf/core/dist/errors";
import { sha256Hex, verifySha256 } from "@tizenshelf/core/dist/hash";
import { widgetVersionFor } from "@tizenshelf/core/dist/package-id";
import type { SigningIdentity } from "@tizenshelf/core/dist/pkcs12";
import type { PackageResult, SdbOptions } from "@tizenshelf/core/dist/sdb";
import { signCheckedWgt, signFiles, signWgt } from "@tizenshelf/core/dist/sign";
import { checkArchive, inflateEntry, readZip, writeZip } from "@tizenshelf/core/dist/zip";
import { makeFolders } from "@tizenshelf/runtime/build/service/files";
import {
  HELPER_PACKAGE_ID,
  HELPER_PORT,
  PLAN_FILE,
  PLAN_LIFE_MS,
  SIGNATURE_FILE,
  STORE_PACKAGE_ID,
  type RemovePlan,
  type UpdatePlan
} from "../helper/service";
import { entryVersion, laterVersion, outOfDate, type CatalogSync } from "./catalog-sync";
import { download, type Job, type JobResult, type StepEvent } from "./installer";
import { stageFile, unstage } from "./stage";
import { readUntrusted, writeJsonAtomic, readJson } from "./state";

export const STORE_ENTRY_ID = "tizenshelf";
const RESULT_FILE = "/home/owner/share/tizenshelf-updater/result.json";
const PACKAGE_TIMEOUT_MS = 180000;
// A plan with no result this long after it started was abandoned (the helper never ran or died).
const ABANDONED_MS = 60 * 60 * 1000;
// An updater ends itself one to two minutes after the last question to it.
const OLDER_END_S = 150;
// The store's page waits this long for the helper's to cover it (LOST_S in updater/index.ts).
const HELPER_PAGE_S = 40;
// The helper's page has asked for its service by then in each way that it knows, and by both ids. (On
// TVs that work, the service came within 3 s in 143 of 144 updates, and once after 6.)
const HELPER_START_S = 12;
const STAGED_NAME = /^[0-9a-f]{32}\.wgt$/;

export interface SelfUpdateDeps {
  catalog: CatalogSync;
  identity(): SigningIdentity | null;
  sdb: { packageCommand(command: string, options?: SdbOptions): Promise<PackageResult> };
  /** Where the TV's installer can read a package (a folder every app may write to). */
  stageDir: string;
  /**
   * The widget's helper/ folder: config.xml, index.html, page.js, wrt.js, icon.png and service.js.
   * The update screen (updater.js) and the font are the store page's own, one folder up.
   */
  helperDir: string;
  /** The running store's version, from its own config.xml. */
  ownVersion: string;
  /** The language setting: a code of the page's languages, or "auto" for the TV's. */
  language?: () => string;
  now(): Date;
  resultFile?: string;
  /** In the private folder: the plan the store launched, so only its result is believed. */
  pendingFile: string;
  /** In the private folder: which helper is installed (a digest of what it was built from). */
  helperFile: string;
  /** Where the updater answers its page. */
  updaterPort?: number;
  platformVersion?: () => string | null;
  /** Ends the process that runs this service (endStuckHost). */
  endHost?: () => void;
  /** Between two looks for the helper's service. */
  helperLookMs?: number;
  /** Whether the TV has an app installed. */
  installed(appId: string): Promise<boolean>;
  /** Whether the store's own page is on the screen: the helper opens over everything. */
  storeInFront?: () => boolean;
  /** The helper has the store's update: the package this service runs from is about to change. */
  handedOver?: () => void;
  log?: (event: string, detail?: unknown) => void;
}

export interface UpdateResult {
  ok: boolean;
  code: string | null;
  version: string;
  planId: string;
  /** The catalog's name of the version that was installed (from the pending record). */
  entryVersion: string;
}

export interface SelfUpdate {
  /** What the queue runs for the store's own entry; `cancel` stops the download step. */
  run(job: Job, report: (event: StepEvent) => void, cancel?: Promise<unknown>): Promise<JobResult>;
  /** The signed helper package, of version `counter` (exposed for tests). */
  buildHelper(identity: SigningIdentity, counter: number): Buffer;
  /**
   * The helper's result, deleted once read; null when there is none, or when it is not the
   * result of the update this store launched (any app can write that file, so it is data).
   */
  collectResult(): UpdateResult | null;
  /**
   * Whether the helper has a plan of this store and has not said that it failed. An hour after its
   * start a plan counts as abandoned. (One that went well ends this service.)
   */
  underWay(): boolean;
  /**
   * Once no update is under way: deletes what an abandoned plan staged, and installs the helper
   * when it is missing or was built from another store or certificate, so an update need not.
   */
  prepare(): Promise<void>;
}

interface Pending {
  planId?: unknown;
  kind?: unknown;
  version?: unknown;
  entryVersion?: unknown;
  stagedPath?: unknown;
  previousPath?: unknown;
  /** This version of the store took the update's good result. */
  taken?: unknown;
}

function scriptLiteral(value: string): string {
  // Plain words both, but the literal is built the careful way anyway.
  return JSON.stringify(value).replace(/</g, "\\u003c");
}

function certificatePem(der: Buffer): string {
  const lines = der.toString("base64").match(/.{1,64}/g) ?? [];
  return "-----BEGIN CERTIFICATE-----\n" + lines.join("\n") + "\n-----END CERTIFICATE-----\n";
}

// A file in the shared folder: created fresh with an exclusive open (which refuses a link planted
// there) and renamed over the target, which replaces a link instead of following it.
function writeShared(file: string, data: string): void {
  makeFolders(path.dirname(file));
  const temporary = file + ".new-" + crypto.randomBytes(4).toString("hex");
  fs.writeFileSync(temporary, data, { mode: 384, flag: "wx" });
  fs.renameSync(temporary, file);
}

/** The helper's shared folder: its result, and the plan and its signature the store writes. */
interface SharedFiles {
  result: string;
  plan: string;
  signature: string;
}

function readPending(deps: SelfUpdateDeps): Pending | null {
  return readJson<Pending | null>(deps.pendingFile, null);
}

/** The plan that is still on its way; null for one that ended well. */
function openPlan(deps: SelfUpdateDeps): Pending | null {
  const pending = readPending(deps);
  return pending?.taken === true ? null : pending;
}

function forgetPending(deps: SelfUpdateDeps): void {
  try {
    fs.unlinkSync(deps.pendingFile);
  } catch {
    // The next start finds it done.
  }
}

/** Deletes the staged packages a plan names, if they are ones this store stages. */
function unstagePlan(deps: SelfUpdateDeps, pending: Pending): void {
  const prefix = deps.stageDir + "/";
  [pending.stagedPath, pending.previousPath].forEach(function (staged) {
    if (
      typeof staged === "string" &&
      staged.startsWith(prefix) &&
      STAGED_NAME.test(staged.slice(prefix.length))
    ) {
      unstage(staged);
    }
  });
}

/**
 * The store as it is installed, packed from its widget folder and signed: the helper puts it back
 * when the update does not start. Null when the folder cannot be read.
 */
function packInstalled(
  deps: SelfUpdateDeps,
  identity: SigningIdentity
): { signed: Buffer; version: string } | null {
  const files = new Map<string, Buffer>();
  const walk = function (folder: string, prefix: string): void {
    fs.readdirSync(folder)
      .sort()
      .forEach(function (name) {
        const file = folder + "/" + name;
        if (fs.statSync(file).isDirectory()) walk(file, prefix + name + "/");
        else files.set(prefix + name, fs.readFileSync(file));
      });
  };
  try {
    walk(path.dirname(deps.helperDir), "");
    const config = files.get("config.xml");
    if (!config) return null;
    const version = readConfigXml(config.toString("utf8")).version;
    return { signed: signFiles(files, identity), version: version };
  } catch (error) {
    deps.log?.("self-update-no-previous", String(error));
    return null;
  }
}

function packageCommand(deps: SelfUpdateDeps, line: string): Promise<void> {
  return deps.sdb.packageCommand(line, { timeoutMs: PACKAGE_TIMEOUT_MS }).then(function (result) {
    if (!result.ok) {
      throw codedError(result.code ?? "INSTALL_FAILED", result.line || "The TV refused");
    }
  });
}

// A launch is not a package command: the helper coming to the front pauses this service and can
// cut the answer short, and `was_execute` prints no "spend time" line. Once sdbd took the command
// the helper has the plan; only a failure the TV printed means it did not start.
function launchHelper(deps: SelfUpdateDeps): Promise<void> {
  const line = "0 was_execute " + HELPER_PACKAGE_ID + ".App";
  return deps.sdb.packageCommand(line, { timeoutMs: PACKAGE_TIMEOUT_MS }).then(function (result) {
    const failed = /launch failed|not installed|error/i.test(result.output || "");
    if (result.ok || (result.accepted && !failed)) {
      endStuckHost(deps);
      return;
    }
    throw codedError(
      result.code && result.code !== "INSTALL_FAILED" ? result.code : "LAUNCH_FAILED",
      result.line || "The TV did not start the updater"
    );
  });
}

/** Whether an updater has its port. It is only looked at, not asked: a question keeps it. */
function updaterRuns(deps: SelfUpdateDeps): Promise<boolean> {
  return new Promise(function (resolve) {
    const socket = net.connect(deps.updaterPort ?? HELPER_PORT, "127.0.0.1");
    socket.on("error", function () {
      resolve(false);
    });
    socket.on("connect", function () {
      socket.destroy();
      resolve(true);
    });
  });
}

/**
 * Waits until no updater answers. Tizen 6.0 keeps a service loaded when its package is replaced: a
 * plan sent meanwhile meets the older updater, which may take no second one.
 */
function olderEnded(deps: SelfUpdateDeps): Promise<void> {
  return new Promise(function (resolve) {
    let looks = 0;
    const look = function (): void {
      looks += 1;
      void updaterRuns(deps).then(function (runs) {
        if (runs && looks < OLDER_END_S) setTimeout(look, 1000);
        else resolve();
      });
    };
    look();
  });
}

/**
 * Tizen 6.0 runs all web services in one process, which ends itself after 31 s without a service. One
 * that is started in the last half second of that runs on in there, and the TV starts no other one
 * until it restarts: the helper's neither. Only code in that process can end it. The next service
 * then gets a new one, and the helper's page is still asking for its own.
 *
 * From in here, a slow TV looks the same, and other apps can have services in its process. Those end
 * too, as when the TV restarts: nothing that they saved is lost, and each is back when its app is
 * closed and opened again.
 */
function endStuckHost(deps: SelfUpdateDeps): void {
  // (6.5 has one process for all of them too, and does not get stuck)
  if (deps.platformVersion?.() !== "6.0") return;
  let looks = 0;
  let covered = 0;
  const look = function (): void {
    void updaterRuns(deps).then(function (runs) {
      if (runs || !underWay(deps)) return;
      looks += 1;
      // (the helper's page covers the store when it is loaded, and asks for its service then)
      if (!deps.storeInFront?.()) covered += 1;
      if (covered === HELPER_START_S) {
        deps.log?.("self-update-host-stuck");
        deps.endHost?.();
      } else if (looks < HELPER_PAGE_S + HELPER_START_S) {
        setTimeout(look, deps.helperLookMs ?? 1000);
      }
    });
  };
  look();
}

interface Helper {
  /** The signed helper package, of version `counter`. */
  build: (identity: SigningIdentity, counter: number) => Buffer;
  /** Installs the helper unless the one installed was built from the same files and certificate. */
  ensure: (identity: SigningIdentity) => Promise<void>;
  /** The helper did not do its work: the next `ensure` removes it and installs it again. */
  distrust: () => void;
}

function createHelper(deps: SelfUpdateDeps): Helper {
  const helperFile = function (name: string): Buffer {
    return fs.readFileSync(deps.helperDir + "/" + name);
  };
  const language = function (): string {
    return deps.language ? deps.language() : "auto";
  };
  // What the helper is built from: its files, the page's language and the author certificate. A
  // helper built from anything else is installed again.
  const helperKey = function (identity: SigningIdentity): string {
    const hash = crypto.createHash("sha256");
    ["config.xml", "index.html", "page.js", "wrt.js", "service.js", "../updater.js"].forEach(
      function (name) {
        hash.update(helperFile(name));
      }
    );
    hash.update(language());
    hash.update(identity.author.chain[0]);
    return hash.digest("hex");
  };
  const helperRecord = function (): { key?: unknown; counter?: unknown } | null {
    return readJson<{ key?: unknown; counter?: unknown } | null>(deps.helperFile, null);
  };
  const helperReady = function (key: string): Promise<boolean> {
    if (helperRecord()?.key !== key) return Promise.resolve(false);
    return deps.installed(HELPER_PACKAGE_ID + ".App");
  };

  const build = function (identity: SigningIdentity, counter: number): Buffer {
    const token = crypto.randomBytes(16).toString("hex");
    const config = helperFile("config.xml")
      .toString("utf8")
      .replace("@@VERSION@@", widgetVersionFor(counter));
    const page = helperFile("page.js")
      .toString("utf8")
      .replace('var TOKEN = ""; // @@TOKEN@@', "var TOKEN = " + scriptLiteral(token) + ";")
      .replace(
        'var LANGUAGE = "auto"; // @@LANGUAGE@@',
        () => "var LANGUAGE = " + scriptLiteral(language()) + ";"
      );
    const keys = { token: token, certificate: certificatePem(identity.author.chain[0]) };
    return signWgt(
      writeZip([
        { name: "config.xml", data: fromString(config) },
        { name: "index.html", data: helperFile("index.html") },
        { name: "page.js", data: fromString(page) },
        { name: "updater.js", data: helperFile("../updater.js") },
        { name: "overpass.woff2", data: helperFile("../overpass.woff2") },
        { name: "wrt.js", data: helperFile("wrt.js") },
        { name: "icon.png", data: helperFile("icon.png") },
        { name: "service/service.js", data: helperFile("service.js") },
        { name: "service/keys.json", data: fromString(JSON.stringify(keys)) }
      ]),
      identity
    );
  };

  // Each build gets the next version (kept in the record, so it only goes up). A helper the TV
  // will not replace (another author after a certificate renewal, a higher version left by an
  // older store) is removed and the new one installed again.
  const install = function (identity: SigningIdentity, key: string): Promise<void> {
    const record = helperRecord();
    const last = record?.counter;
    // (the key is written when an install has ended)
    const unsure = record !== null && record.key === undefined;
    const counter = typeof last === "number" && last >= 1 && last < 65535 ? last + 1 : 1;
    const staged = stageFile(deps.stageDir, build(identity, counter));
    writeJsonAtomic(deps.helperFile, { counter: counter });
    const installStaged = function (): Promise<void> {
      return packageCommand(deps, "0 vd_appinstall " + HELPER_PACKAGE_ID + " " + staged);
    };
    const uninstall = function (): Promise<void> {
      return packageCommand(deps, "0 vd_appuninstall " + HELPER_PACKAGE_ID);
    };
    // The TV keeps the empty files of an install that was cut off, also under the next one, and says
    // that it went well. Only an uninstall deletes them, and it needs an installed app.
    const clear = function (there: boolean): Promise<void> {
      if (!unsure) return Promise.resolve();
      return (there ? Promise.resolve() : installStaged()).then(uninstall);
    };
    return deps
      .installed(HELPER_PACKAGE_ID + ".App")
      .then(clear)
      .then(installStaged)
      .then(undefined, function (error: unknown) {
        return deps.installed(HELPER_PACKAGE_ID + ".App").then(function (there) {
          if (!there) throw error;
          return uninstall().then(installStaged);
        });
      })
      .then(
        function () {
          unstage(staged);
          return olderEnded(deps);
        },
        function (error: unknown) {
          unstage(staged);
          throw error;
        }
      )
      .then(function () {
        writeJsonAtomic(deps.helperFile, { key: key, counter: counter });
      });
  };

  // One install at a time: the one after a start and an update's own may meet.
  let helperJob: Promise<void> | null = null;
  const ensure = function (identity: SigningIdentity): Promise<void> {
    if (helperJob) return helperJob;
    const key = helperKey(identity);
    const job = helperReady(key).then(function (ready) {
      if (!ready) return install(identity, key);
    });
    helperJob = job;
    const done = function (): void {
      helperJob = null;
    };
    job.then(done, done);
    return job;
  };

  const distrust = function (): void {
    try {
      writeJsonAtomic(deps.helperFile, { counter: helperRecord()?.counter });
    } catch {
      // A full disk: nothing can be installed now either.
    }
  };

  return { build: build, ensure: ensure, distrust: distrust };
}

/** The store's version in a downloaded package; throws when it is not the store's package. */
function storeVersionIn(data: Buffer): string {
  const entries = readZip(data);
  const config = entries.filter(function (item) {
    return item.name === "config.xml";
  });
  if (!config.length) throw codedError("SELF_UPDATE_INVALID", "The update has no config.xml");
  checkOnlyManifest(
    entries.map(function (item) {
      return item.name;
    })
  );
  const read = readConfigXml(inflateEntry(config[0]).toString("utf8"));
  if (read.packageId !== STORE_PACKAGE_ID) {
    throw codedError("SELF_UPDATE_INVALID", "The update is not for the store");
  }
  return read.version;
}

function newPlan(
  createdAt: number,
  stagedPath: string,
  signed: Buffer,
  version: string
): UpdatePlan {
  return {
    planId: String(createdAt) + "-" + crypto.randomBytes(4).toString("hex"),
    packageId: STORE_PACKAGE_ID,
    appId: STORE_PACKAGE_ID + ".App",
    stagedPath: stagedPath,
    stagedSha256: sha256Hex(signed),
    version: version,
    createdAt: createdAt,
    expires: createdAt + PLAN_LIFE_MS
  };
}

/** Writes the plan with its author signature into the shared folder and launches the helper. */
function sendPlan(
  deps: SelfUpdateDeps,
  shared: SharedFiles,
  plan: UpdatePlan | RemovePlan,
  identity: SigningIdentity
): Promise<void> {
  // Signed with the author key the helper carries the certificate of.
  const text = JSON.stringify(plan);
  writeShared(shared.plan, text);
  writeShared(
    shared.signature,
    crypto.createSign("sha256").update(text).sign(identity.author.keyPem, "base64")
  );
  return launchHelper(deps);
}

/**
 * Stages the signed update, writes the plan with its author signature into the shared folder and
 * launches the helper, which takes over: the store is stopped by the install it starts.
 */
function handOver(
  deps: SelfUpdateDeps,
  helper: Helper,
  shared: SharedFiles,
  entry: CatalogEntry,
  update: { signed: Buffer; version: string; identity: SigningIdentity; reason: Job["reason"] },
  report: (event: StepEvent) => void
): Promise<void> {
  // A random name, exclusive create; the helper deletes it once it is installed.
  const stagedUpdate = stageFile(deps.stageDir, update.signed);
  const plan = newPlan(deps.now().getTime(), stagedUpdate, update.signed, update.version);
  const previous = packInstalled(deps, update.identity);
  if (previous) {
    plan.previousPath = stageFile(deps.stageDir, previous.signed);
    plan.previousSha256 = sha256Hex(previous.signed);
    plan.previousVersion = previous.version;
  }
  // The result of this plan, and of no other, is what the store believes later.
  writeJsonAtomic(deps.pendingFile, {
    planId: plan.planId,
    version: plan.version,
    entryVersion: entryVersion(entry),
    stagedPath: stagedUpdate,
    previousPath: plan.previousPath
  });
  report({ step: "install", percent: 0 });
  return Promise.resolve(update.identity)
    .then(helper.ensure)
    .then(function () {
      // (the person may have left the store during the download)
      if (update.reason === "quiet-hours" && !deps.storeInFront?.()) {
        throw codedError("BUSY_APP_RUNNING", "Something else is on the TV");
      }
      return sendPlan(deps, shared, plan, update.identity);
    })
    .then(function () {
      if (deps.handedOver) deps.handedOver();
      report({ step: "install", percent: 100 });
    })
    .then(undefined, function (error: unknown) {
      // The helper did not start (its install, the plan or the launch failed): once it
      // started it owns the staged update and deletes it itself, never removed under it.
      unstagePlan(deps, { stagedPath: stagedUpdate, previousPath: plan.previousPath });
      forgetPending(deps);
      throw error;
    });
}

/** Downloads, checks and signs the store's update, then hands it to the helper. */
function updateStore(
  deps: SelfUpdateDeps,
  helper: Helper,
  shared: SharedFiles,
  job: Job,
  report: (event: StepEvent) => void,
  cancel?: Promise<unknown>
): Promise<void> {
  if (job.kind !== "update") {
    return Promise.reject(codedError("UNSUPPORTED", "The store can only update itself"));
  }
  const entry = deps.catalog.entry(STORE_ENTRY_ID);
  if (!entry) return Promise.reject(codedError("UNKNOWN_ENTRY", "The catalog has no store update"));
  if (!deps.catalog.usable()) {
    return Promise.reject(
      outOfDate(deps.catalog, "The catalog is out of date: connect the TV to the internet first")
    );
  }
  return download(deps.catalog, entry, report, cancel).then(function (data) {
    report({ step: "verify" });
    verifySha256(data, entry.artifact.sha256);
    return checkArchive(data).then(function () {
      const version = storeVersionIn(data);
      // The helper installs only a newer store: a plan it must refuse would end in a failed update.
      if (!laterVersion(version, deps.ownVersion)) {
        throw codedError("SELF_UPDATE_NOT_NEWER", "The store is already at this version or newer");
      }
      report({ step: "sign" });
      const identity = deps.identity();
      if (!identity) {
        throw codedError("NO_IDENTITY", "The TV has no certificate to sign the update with yet");
      }
      return signCheckedWgt(data, identity).then(function (signed) {
        const update = { signed: signed, version: version, identity: identity, reason: job.reason };
        return handOver(deps, helper, shared, entry, update, report);
      });
    });
  });
}

type HelperResult = Record<string, unknown> & { planId: string; version: string; ok: boolean };

function wellFormed(parsed: Record<string, unknown>): parsed is HelperResult {
  return (
    typeof parsed.planId === "string" &&
    /^[A-Za-z0-9._-]{1,80}$/.test(parsed.planId) &&
    typeof parsed.version === "string" &&
    /^[0-9A-Za-z.+-]{1,40}$/.test(parsed.version) &&
    typeof parsed.ok === "boolean"
  );
}

/** Whether the result is of the plan this store launched. */
function ofPendingPlan(
  parsed: HelperResult,
  pending: Pending | null
): pending is Pending & { entryVersion: string } {
  return (
    pending?.planId === parsed.planId &&
    pending.version === parsed.version &&
    typeof pending.entryVersion === "string"
  );
}

// In ms after the plan, the part of the update the store does not see: the helper service's
// start, install start and end, its page's script start, its module load, its first state
// answer, then each way the page started it ("launch:ms").
function helperTimes(parsed: HelperResult): string {
  const planAt = Number(parsed.planId.split("-")[0]);
  const after = function (at: unknown): string {
    const ms = typeof at === "number" ? Math.round(at - planAt) : -1;
    return String(ms >= 0 && ms < 600000 ? ms : -1);
  };
  const tried = (typeof parsed.tried === "string" ? parsed.tried : "")
    .split(",")
    .filter(Boolean)
    .slice(0, 12)
    .map(function (start) {
      const match = /^([a-z-]{1,12})\.([0-9]{1,15})$/.exec(start);
      return match ? match[1] + ":" + after(Number(match[2])) : "?";
    });
  return [
    parsed.startedAt,
    parsed.installAt,
    parsed.at,
    parsed.pageAt,
    parsed.moduleAt,
    parsed.answeredAt
  ]
    .map(after)
    .concat(tried)
    .join(" ");
}

function parseResult(deps: SelfUpdateDeps, raw: Buffer): Record<string, unknown> | null {
  try {
    return JSON.parse(raw.toString("utf8")) as Record<string, unknown>;
  } catch {
    deps.log?.("self-update-result-ignored", "not json");
    return null;
  }
}

function collectResult(deps: SelfUpdateDeps, resultFile: string): UpdateResult | null {
  const raw = readUntrusted(resultFile, 4096);
  // Whatever it was (a link, a FIFO, a bad file), it is removed: it must not block the next start.
  try {
    fs.unlinkSync(resultFile);
  } catch {
    // Not there.
  }
  const pending = readPending(deps);
  if (raw === null) return null;
  const parsed = parseResult(deps, raw);
  if (parsed === null) return null;
  // (a plan that ended well has one more thing to say, to the store that was put back)
  const over =
    pending?.taken === true && (parsed.ok === true || pending.version === deps.ownVersion);
  if (!wellFormed(parsed) || !ofPendingPlan(parsed, pending) || over) {
    deps.log?.("self-update-result-ignored", "not the result of this store's update");
    return null;
  }
  if (pending.kind === "remove") {
    // The store is still here: its removal failed. The person can try again from Settings.
    deps.log?.("self-remove-result", { ok: parsed.ok, code: parsed.code });
    forgetPending(deps);
    return null;
  }
  deps.log?.("self-update-times", helperTimes(parsed));
  // Where the helper installed the update from: its private copy, or the shared file.
  if (parsed.installFrom === "private" || parsed.installFrom === "shared") {
    deps.log?.("self-update-from", parsed.installFrom);
  }
  // The helper is done with it either way: a failed update is tried again from the store.
  unstagePlan(deps, pending);
  forgetPending(deps);
  if (parsed.ok) {
    // A store that starts too late is put back all the same, and the one before it must know this
    // plan by then, or it takes the same version again by itself.
    const { planId, version, entryVersion } = pending;
    try {
      writeJsonAtomic(deps.pendingFile, { planId, version, entryVersion, taken: true });
    } catch {
      // A full disk: the store before it then only says that it is older.
    }
  }
  return {
    ok: parsed.ok,
    // Shown in the health check: only a plain code like the store's own is kept.
    code:
      typeof parsed.code === "string" && /^[A-Z0-9_]{1,40}$/.test(parsed.code) ? parsed.code : null,
    version: parsed.version,
    planId: parsed.planId,
    entryVersion: pending.entryVersion
  };
}

/**
 * Hands the store's removal to the helper: it uninstalls the store, then itself. The helper is
 * installed first only when it is missing or older than this store (as for an update): one built
 * before removal plans existed would refuse the plan.
 */
function removeStore(deps: SelfUpdateDeps, helper: Helper, shared: SharedFiles): Promise<void> {
  const identity = deps.identity();
  if (!identity) {
    return Promise.reject(codedError("NO_IDENTITY", "The TV has no certificate to sign with yet"));
  }
  const createdAt = deps.now().getTime();
  const plan: RemovePlan = {
    kind: "remove",
    planId: String(createdAt) + "-" + crypto.randomBytes(4).toString("hex"),
    packageId: STORE_PACKAGE_ID,
    appId: STORE_PACKAGE_ID + ".App",
    version: deps.ownVersion,
    createdAt: createdAt,
    expires: createdAt + PLAN_LIFE_MS
  };
  // While it is pending, prepare() leaves the helper alone: nothing installs during a removal.
  writeJsonAtomic(deps.pendingFile, {
    planId: plan.planId,
    kind: "remove",
    version: plan.version,
    entryVersion: plan.version
  });
  return helper
    .ensure(identity)
    .then(function () {
      return sendPlan(deps, shared, plan, identity);
    })
    .then(
      function () {
        if (deps.handedOver) deps.handedOver();
      },
      function (error: unknown) {
        forgetPending(deps);
        throw error;
      }
    );
}

/** Whether the pending plan started less than an hour ago. */
function recent(deps: SelfUpdateDeps, pending: Pending): boolean {
  const started = Number(String(pending.planId).split("-")[0]);
  return deps.now().getTime() - started < ABANDONED_MS;
}

function underWay(deps: SelfUpdateDeps): boolean {
  const pending = openPlan(deps);
  if (!pending || !recent(deps, pending)) return false;
  const raw = readUntrusted(deps.resultFile ?? RESULT_FILE, 4096);
  const result = raw && parseResult(deps, raw);
  return !(result && wellFormed(result) && ofPendingPlan(result, pending) && !result.ok);
}

export function createSelfUpdate(deps: SelfUpdateDeps): SelfUpdate {
  const resultFile = deps.resultFile ?? RESULT_FILE;
  // The plan and its signature are beside the result, in the helper's shared folder.
  const shared: SharedFiles = {
    result: resultFile,
    plan: path.join(path.dirname(resultFile), path.basename(PLAN_FILE)),
    signature: path.join(path.dirname(resultFile), path.basename(SIGNATURE_FILE))
  };
  const helper = createHelper(deps);

  return {
    run: function (job, report, cancel) {
      // The store cannot remove itself while it runs: the helper removes it, then itself.
      const work =
        job.kind === "remove"
          ? removeStore(deps, helper, shared)
          : updateStore(deps, helper, shared, job, report, cancel);
      return work.then(
        function () {
          return { entryId: job.entryId, kind: job.kind, ok: true };
        },
        function (error: unknown) {
          const coded = error as { code?: unknown; message?: unknown };
          return {
            entryId: job.entryId,
            kind: job.kind,
            ok: false,
            code: typeof coded.code === "string" ? coded.code : "INSTALL_FAILED",
            message: typeof coded.message === "string" ? coded.message : "The update failed"
          };
        }
      );
    },
    buildHelper: helper.build,
    collectResult: function () {
      return collectResult(deps, shared.result);
    },
    underWay: function () {
      return underWay(deps);
    },
    prepare: function () {
      const pending = openPlan(deps);
      if (pending) {
        // A plan without a result may still be running: the helper is left alone for now.
        if (recent(deps, pending)) return Promise.resolve();
        unstagePlan(deps, pending);
        forgetPending(deps);
        helper.distrust();
      }
      const identity = deps.identity();
      return identity ? helper.ensure(identity) : Promise.resolve();
    }
  };
}
