// SPDX-License-Identifier: GPL-3.0-only
// Updates the store itself: the install runs from a small helper app, because the store cannot outlive the install of its own package.

// The store signs the new package, stages it where the TV's installer can read
// it, builds the helper package with the plan inside it (which package, which
// file, which sha256, and a token for the helper's page), installs the helper
// and launches it. The helper installs the update, writes a result, opens the
// store and removes itself. The same flow the Nuvio updater runs on the TV.

import * as crypto from "crypto";
import * as fs from "fs";
import { fromString } from "@tizenshelf/core/dist/buffers";
import { readConfigXml } from "@tizenshelf/core/dist/config-xml";
import { codedError } from "@tizenshelf/core/dist/errors";
import { sha256Hex, verifySha256 } from "@tizenshelf/core/dist/hash";
import { widgetVersionFor } from "@tizenshelf/core/dist/package-id";
import type { SigningIdentity } from "@tizenshelf/core/dist/pkcs12";
import type { PackageResult, SdbOptions } from "@tizenshelf/core/dist/sdb";
import { signCheckedWgt, signWgt } from "@tizenshelf/core/dist/sign";
import { checkArchive, inflateEntry, readZip, writeZip } from "@tizenshelf/core/dist/zip";
import { HELPER_PACKAGE_ID, STORE_PACKAGE_ID, type UpdatePlan } from "../helper/service";
import { entryVersion, type CatalogSync } from "./catalog-sync";
import type { Job, JobResult, StepEvent } from "./installer";
import { stageFile, unstage } from "./stage";
import { readUntrusted, writeJsonAtomic, readJson } from "./state";

export const STORE_ENTRY_ID = "tizenshelf";
export const RESULT_FILE = "/home/owner/share/tizenshelf-updater/result.json";
const PACKAGE_TIMEOUT_MS = 180000;
// A plan with no result this long after it started was abandoned (the helper never ran or died).
const ABANDONED_MS = 60 * 60 * 1000;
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
  /** The language setting: a code of the page's languages, or "auto" for the TV's. */
  language?: () => string;
  now(): Date;
  resultFile?: string;
  /** In the private folder: the plan the store launched, so only its result is believed. */
  pendingFile: string;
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
  /** What the queue runs for the store's own entry. */
  run(job: Job, report: (event: StepEvent) => void): Promise<JobResult>;
  /** The signed helper package for a plan (exposed for tests). */
  buildHelper(plan: UpdatePlan, identity: SigningIdentity): Buffer;
  /**
   * The helper's result, deleted once read; null when there is none, or when it is not the
   * result of the update this store launched (any app can write that file, so it is data).
   */
  collectResult(): UpdateResult | null;
  /**
   * Once no update is under way: deletes what an abandoned plan staged, and removes the helper if
   * it is still installed (a failed update leaves it, and a successful one may not have removed
   * itself). `installed` tells whether the TV has an app.
   */
  cleanup(installed: (appId: string) => Promise<boolean>): Promise<void>;
}

interface Pending {
  planId?: unknown;
  version?: unknown;
  entryVersion?: unknown;
  stagedPath?: unknown;
}

function scriptLiteral(value: string): string {
  // Plain words both, but the literal is built the careful way anyway.
  return JSON.stringify(value).replace(/</g, "\\u003c");
}

export function createSelfUpdate(deps: SelfUpdateDeps): SelfUpdate {
  const resultFile = deps.resultFile ?? RESULT_FILE;
  /** Deletes the staged update a plan names, if it is one this store stages. */
  const unstagePlan = function (pending: Pending): void {
    const staged = pending.stagedPath;
    const prefix = deps.stageDir + "/";
    if (
      typeof staged === "string" &&
      staged.startsWith(prefix) &&
      STAGED_NAME.test(staged.slice(prefix.length))
    ) {
      unstage(staged);
    }
  };
  const readPending = function (): Pending | null {
    return readJson<Pending | null>(deps.pendingFile, null);
  };
  const forgetPending = function (): void {
    try {
      fs.unlinkSync(deps.pendingFile);
    } catch {
      // The next start finds it done.
    }
  };
  const helperFile = function (name: string): Buffer {
    return fs.readFileSync(deps.helperDir + "/" + name);
  };

  const buildHelper = function (plan: UpdatePlan, identity: SigningIdentity): Buffer {
    // A new version each minute, so a helper left by a failed attempt is replaced, not refused.
    const counter = 1 + (Math.floor(deps.now().getTime() / 60000) % 65535);
    const config = helperFile("config.xml")
      .toString("utf8")
      .replace("@@VERSION@@", widgetVersionFor(counter));
    const page = helperFile("page.js")
      .toString("utf8")
      .replace('var TOKEN = ""; // @@TOKEN@@', "var TOKEN = " + scriptLiteral(plan.token) + ";")
      .replace(
        'var LANGUAGE = "auto"; // @@LANGUAGE@@',
        () => "var LANGUAGE = " + scriptLiteral(deps.language ? deps.language() : "auto") + ";"
      );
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
        { name: "service/plan.json", data: fromString(JSON.stringify(plan)) }
      ]),
      identity
    );
  };

  const command = function (line: string): Promise<void> {
    return deps.sdb.packageCommand(line, { timeoutMs: PACKAGE_TIMEOUT_MS }).then(function (result) {
      if (!result.ok) {
        throw codedError(result.code ?? "INSTALL_FAILED", result.line || "The TV refused");
      }
    });
  };
  // A launch is not a package command: the helper coming to the front pauses this service and can
  // cut the answer short, and `was_execute` prints no "spend time" line. Once sdbd took the command
  // the helper has the plan; only a failure the TV printed means it did not start.
  const launch = function (line: string): Promise<void> {
    return deps.sdb.packageCommand(line, { timeoutMs: PACKAGE_TIMEOUT_MS }).then(function (result) {
      const failed = /launch failed|not installed|error/i.test(result.output || "");
      if (result.ok || (result.accepted && !failed)) return;
      throw codedError(
        result.code && result.code !== "INSTALL_FAILED" ? result.code : "LAUNCH_FAILED",
        result.line || "The TV did not start the updater"
      );
    });
  };

  const update = function (job: Job, report: (event: StepEvent) => void): Promise<void> {
    if (job.kind !== "update") {
      return Promise.reject(codedError("UNSUPPORTED", "The store can only update itself"));
    }
    const entry = deps.catalog.entry(STORE_ENTRY_ID);
    if (!entry)
      return Promise.reject(codedError("UNKNOWN_ENTRY", "The catalog has no store update"));
    if (!deps.catalog.usable()) {
      return Promise.reject(
        codedError(
          "CATALOG_EXPIRED",
          "The catalog is out of date: connect the TV to the internet first"
        )
      );
    }
    report({ step: "download", bytes: 0, total: entry.artifact.size });
    return deps.catalog.artifact(entry).then(function (data) {
      report({ step: "download", bytes: data.length, total: entry.artifact.size });
      report({ step: "verify" });
      verifySha256(data, entry.artifact.sha256);
      return checkArchive(data).then(function () {
        const config = readZip(data).filter(function (item) {
          return item.name === "config.xml";
        });
        if (!config.length) throw codedError("SELF_UPDATE_INVALID", "The update has no config.xml");
        const read = readConfigXml(inflateEntry(config[0]).toString("utf8"));
        if (read.packageId !== STORE_PACKAGE_ID) {
          throw codedError("SELF_UPDATE_INVALID", "The update is not for the store");
        }
        report({ step: "sign" });
        const identity = deps.identity();
        if (!identity) {
          throw codedError("NO_IDENTITY", "The TV has no certificate to sign the update with yet");
        }
        return signCheckedWgt(data, identity).then(function (signed) {
          // Random names, exclusive create, deleted as soon as they have done their work.
          const stagedUpdate = stageFile(deps.stageDir, signed);
          let stagedHelper: string | null = null;
          const plan: UpdatePlan = {
            planId: String(deps.now().getTime()) + "-" + crypto.randomBytes(4).toString("hex"),
            packageId: STORE_PACKAGE_ID,
            appId: STORE_PACKAGE_ID + ".App",
            stagedPath: stagedUpdate,
            stagedSha256: sha256Hex(signed),
            token: crypto.randomBytes(16).toString("hex"),
            version: read.version
          };
          const tidy = function (error: unknown): never {
            // Only a launch that failed gets here: once the helper started it owns the staged
            // update and deletes it itself, so it is never removed under it.
            unstage(stagedUpdate);
            if (stagedHelper !== null) unstage(stagedHelper);
            throw error;
          };
          try {
            stagedHelper = stageFile(deps.stageDir, buildHelper(plan, identity));
          } catch (error) {
            return tidy(error);
          }
          const helperPath = stagedHelper;
          // The result of this plan, and of no other, is what the store believes later.
          writeJsonAtomic(deps.pendingFile, {
            planId: plan.planId,
            version: plan.version,
            entryVersion: entryVersion(entry),
            stagedPath: stagedUpdate
          });
          report({ step: "install", percent: 0 });
          return command("0 vd_appinstall " + HELPER_PACKAGE_ID + " " + helperPath)
            .then(function () {
              unstage(helperPath);
              // The helper takes over: the store is stopped by the install it starts.
              return launch("0 was_execute " + HELPER_PACKAGE_ID + ".App");
            })
            .then(function () {
              report({ step: "install", percent: 100 });
            })
            .catch(tidy);
        });
      });
    });
  };

  return {
    run: function (job, report) {
      return update(job, report).then(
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
    buildHelper: buildHelper,
    collectResult: function () {
      const raw = readUntrusted(resultFile, 4096);
      // Whatever it was (a link, a FIFO, a bad file), it is removed: it must not block the next start.
      try {
        fs.unlinkSync(resultFile);
      } catch {
        // Not there.
      }
      const pending = readPending();
      if (raw === null) return null;
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(raw.toString("utf8")) as Record<string, unknown>;
      } catch {
        deps.log?.("self-update-result-ignored", "not json");
        return null;
      }
      const valid =
        typeof parsed.planId === "string" &&
        /^[A-Za-z0-9._-]{1,80}$/.test(parsed.planId) &&
        typeof parsed.version === "string" &&
        /^[0-9A-Za-z.+-]{1,40}$/.test(parsed.version) &&
        typeof parsed.ok === "boolean";
      if (
        !valid ||
        !pending ||
        pending.planId !== parsed.planId ||
        pending.version !== parsed.version ||
        typeof pending.entryVersion !== "string"
      ) {
        deps.log?.("self-update-result-ignored", "not the result of this store's update");
        return null;
      }
      // In ms after the plan, the part of the update the store does not see: the helper service's
      // start, install start and end, its page's script start, its module load, its first state
      // answer, then each way the page started it ("launch:ms").
      const planAt = Number((parsed.planId as string).split("-")[0]);
      const after = function (at: unknown): string {
        const ms = typeof at === "number" ? Math.round(at - planAt) : -1;
        return String(ms >= 0 && ms < 600000 ? ms : -1);
      };
      deps.log?.(
        "self-update-times",
        [
          parsed.startedAt,
          parsed.installAt,
          parsed.at,
          parsed.pageAt,
          parsed.moduleAt,
          parsed.answeredAt
        ]
          .map(after)
          .concat(
            (typeof parsed.tried === "string" ? parsed.tried : "")
              .split(",")
              .filter(Boolean)
              .slice(0, 12)
              .map(function (start) {
                const match = /^([a-z-]{1,12})\.([0-9]{1,15})$/.exec(start);
                return match ? match[1] + ":" + after(Number(match[2])) : "?";
              })
          )
          .join(" ")
      );
      forgetPending();
      // The helper is done with it either way: a failed update is tried again from the store.
      unstagePlan(pending);
      return {
        ok: parsed.ok === true,
        // Shown in the health check: only a plain code like the store's own is kept.
        code:
          typeof parsed.code === "string" && /^[A-Z0-9_]{1,40}$/.test(parsed.code)
            ? parsed.code
            : null,
        version: parsed.version as string,
        planId: parsed.planId as string,
        entryVersion: pending.entryVersion
      };
    },
    cleanup: function (installed) {
      const pending = readPending();
      if (pending) {
        const started = Number(String(pending.planId).split("-")[0]);
        // A plan without a result may still be running: the helper is left alone for now.
        if (deps.now().getTime() - started < ABANDONED_MS) return Promise.resolve();
        unstagePlan(pending);
        forgetPending();
      }
      return installed(HELPER_PACKAGE_ID + ".App").then(function (there) {
        // An update that started meanwhile owns the helper.
        if (!there || readPending()) return;
        return command("0 vd_appuninstall " + HELPER_PACKAGE_ID);
      });
    }
  };
}
