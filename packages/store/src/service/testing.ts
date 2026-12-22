// SPDX-License-Identifier: GPL-3.0-only
// The place "Testing": the apps that wait for a review, the ones tried on this TV, and the
// computers that may send one. It is off until the setting `testing` is on; while it is off
// nothing here reads a file, sets a timer or asks the network.
//
// Where the apps come from, in this order (docs/architecture.md):
//   1. the list of waiting apps, fetched when the store's page opens, at most every 5 minutes;
//   2. the last list, with its age;
//   3. without any list, the names that GitHub's API gives.
// A computer and the apps already on the TV need none of them.

import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import { codedError } from "@tizenshelf/core/dist/errors";
import type { Fetch } from "@tizenshelf/core/dist/tuf-verify";
import type { Refusal, TestingState, WaitingRow } from "../page/state-types";
import type { StoreEvent } from "./api";
import type { AppsStore } from "./apps";
import { entryVersion, type CatalogSync } from "./catalog-sync";
import { createComputers, type Computers } from "./computers";
import { createGithubPulls } from "./github-pulls";
import { apartFrom, trialEntry, type TrialEntry, type Trials } from "./trials";
import type { Queue } from "./queue";
import type { SettingsStore } from "./settings";
import { createWaitingList, strangersEntry, type Row } from "./waiting-list";

/** Entries looked at stay in memory, the newest first: each has pictures to fetch. */
const MAX_OPENED = 8;
const PULL_ID = /^try_(\d{1,8})$/;

export interface TestingDeps {
  /** `<private>/testing` */
  dir: string;
  fetch: Fetch;
  now: () => Date;
  settings: Pick<SettingsStore, "get">;
  apps: AppsStore;
  catalog: Pick<CatalogSync, "listed" | "revoked">;
  trials: Trials;
  queue: Pick<Queue, "active">;
  platformVersion: () => string | null;
  emit: (event: StoreEvent) => void;
  log: (event: string, detail?: unknown) => void;
}

export interface Testing {
  on: () => boolean;
  computers: Computers;
  /** What /testing answers. */
  view: () => TestingState;
  /** The page opened, or asks for the list. */
  refresh: () => Promise<void>;
  /** The setting was turned on or off. */
  turned: () => void;
  /** Shows the app of a pull request, as the list has it now; resolves with its entry id. */
  open: (pull: number) => Promise<{ id: string }>;
  /** Shows an entry that a computer sent. */
  fromComputer: (entry: unknown) => string;
  /** Forgets the entries that were only looked at. */
  close: () => void;
  /** The entries looked at and those of the tried apps. */
  entries: () => TrialEntry[];
  /** The waiting pull requests by name, for Settings > For developers. */
  pulls: () => { number: number; title: string; user: string }[];
  /** The entry of an app to try, or null. */
  entry: (entryId: string) => TrialEntry | null;
  /** Throws why the app cannot be tried. */
  check: (entry: TrialEntry) => void;
  /** The person read what became of the pull request, and keeps the app. */
  keep: (entryId: string) => void;
  /** Tried apps that the catalog lists now become the store's own. Runs when Testing is off too. */
  adopt: () => void;
  picture: (sha256: string) => Buffer | null;
}

type Card = Pick<NonNullable<WaitingRow["card"]>, "clamav" | "virustotal">;

function versionBelow(have: string, needs: string): boolean {
  const a = have.split(".").map(Number);
  const b = needs.split(".").map(Number);
  return a[0] !== b[0] ? a[0] < b[0] : (a[1] || 0) < (b[1] || 0);
}

export function createTesting(d: TestingDeps): Testing {
  const list = createWaitingList({
    dir: d.dir,
    fetch: d.fetch,
    now: d.now,
    log: d.log
  });
  const github = createGithubPulls({ fetch: d.fetch, now: d.now });
  const tell = function (what: string): void {
    d.emit({ type: "testing", data: { what: what } });
  };
  const computers = createComputers({
    file: d.dir + "/computers.json",
    now: d.now,
    changed: function () {
      tell("computer");
    }
  });
  let opened: TrialEntry[] = [];
  /** The card of an entry that GitHub's API gave, by entry id. */
  const cards = new Map<string, Card>();

  const isOn = function (): boolean {
    return d.settings.get().testing;
  };
  const hasJob = function (entryId: string): boolean {
    return d.queue.active(entryId) !== null;
  };
  const needOn = function (): void {
    if (!isOn()) throw codedError("TESTING_OFF", "Testing is off in Settings");
  };
  const fromRow = function (row: Row): TrialEntry | null {
    return (
      row.entry && trialEntry(row.entry, { pull: row.pull, author: row.author, commit: row.commit })
    );
  };
  const refusalOf = function (entry: CatalogEntry | null, card: Card | null): Refusal | null {
    if (!entry) return { code: "TRIAL_BLOCKED" };
    // A result that is missing is not a clean one.
    if (card?.clamav !== "clean" || (card.virustotal?.malicious ?? 0) > 0) {
      return { code: "TRIAL_VIRUS" };
    }
    const have = d.platformVersion();
    if (have !== null && versionBelow(have, entry.minTizen)) {
      return { code: "TRIAL_NEEDS_TIZEN", args: { needs: entry.minTizen, has: have } };
    }
    if (d.catalog.revoked(entry, entryVersion(entry))) return { code: "TRIAL_WITHDRAWN" };
    return null;
  };
  const show = function (entry: TrialEntry, fromPc: boolean): void {
    opened = [entry]
      .concat(
        opened.filter(function (other) {
          return other.id !== entry.id;
        })
      )
      .slice(0, MAX_OPENED);
    d.emit({ type: "preview", data: { id: entry.id, open: fromPc } });
  };
  const lookedAt = function (entryId: string): TrialEntry | null {
    return (
      opened.find(function (entry) {
        return entry.id === entryId;
      }) ?? null
    );
  };
  const entryOf = function (entryId: string): TrialEntry | null {
    if (!isOn()) return null;
    const pull = PULL_ID.exec(entryId);
    // what the person looked at, until they look again: a new build is not slipped in
    const row = pull ? list.row(Number(pull[1])) : null;
    return lookedAt(entryId) ?? (row && fromRow(row));
  };
  // A pull request that left the list was approved or closed: GitHub is asked once for each.
  const askAnswers = function (): Promise<unknown> {
    const about = list.about();
    if (!about || about.left > 0) return Promise.resolve();
    return d.apps
      .list()
      .filter(function (record) {
        const trial = record.trial;
        return trial?.pull !== undefined && !trial.answer && !list.row(trial.pull);
      })
      .reduce(function (chain: Promise<unknown>, record) {
        return chain.then(function () {
          return github.answerTo(Number(record.trial?.pull)).then(
            function (answer) {
              const now = d.apps.get(record.entryId);
              if (!answer || !now?.trial) return;
              d.apps.put({ ...now, trial: { ...now.trial, answer: answer } });
              tell("answer");
            },
            function (error: unknown) {
              d.log("trial-answer-failed", String(error));
            }
          );
        });
      }, Promise.resolve());
  };
  const refresh = function (): Promise<void> {
    if (!isOn()) return Promise.resolve();
    const attempt = list.refresh();
    if (list.loading()) tell("list");
    return attempt
      .then(function (fresh) {
        if (!isOn()) return undefined;
        tell("list");
        if (fresh) {
          void askAnswers();
          return undefined;
        }
        return list.about()
          ? undefined
          : github.refresh().then(
              function () {
                tell("list");
              },
              function (error: unknown) {
                d.log("github-names-failed", String(error));
              }
            );
      })
      .then(function () {
        if (!isOn()) return;
        void list.pictures().then(function (some) {
          if (some) tell("list");
        });
      });
  };

  return {
    on: isOn,
    computers: computers,
    view: function () {
      const on = isOn();
      const about = on ? list.about() : null;
      const names = on && !about ? github.pulls() : [];
      const rows: WaitingRow[] = names.map(function (pull) {
        return {
          pull: pull.number,
          title: pull.title,
          author: pull.user,
          opened: "",
          draft: false,
          commit: "",
          change: "new",
          card: null,
          app: null,
          picture: null,
          blocked: null
        };
      });
      const state = about
        ? about.old
          ? "old"
          : "ok"
        : list.loading()
          ? "loading"
          : names.length
            ? "names"
            : "offline";
      return {
        on: on,
        list: {
          state: state,
          made: about ? about.made : null,
          checked: about ? about.checked : null,
          left: about ? about.left : 0
        },
        rows: (about ? list.rows() : rows).map(function (row) {
          const { entry, ...shown } = row as Row;
          return {
            ...shown,
            entryId: "try_" + String(row.pull),
            // (a name alone says nothing yet: opening it does)
            refused: about ? refusalOf(entry, row.card) : null
          };
        }),
        pictures: on ? list.kept() : [],
        apps: d.apps
          .list()
          .filter(function (record) {
            return record.dev === true;
          })
          .map(function (record) {
            const pull = record.trial?.pull;
            const row = on && pull !== undefined ? list.row(pull) : null;
            const sha = row?.entry?.artifact.sha256;
            return {
              entryId: record.entryId,
              update: sha !== undefined && sha !== record.trial?.sha256,
              apart: record.trial && apartFrom(record, d.catalog.listed(record.trial.id))
            };
          }),
        computer: {
          open: on && computers.isOpen(),
          ended: on && computers.ended(),
          ask: on ? computers.question() : null,
          known: on ? computers.list() : []
        },
        log: on ? computers.lines() : []
      };
    },
    refresh: refresh,
    turned: function () {
      if (isOn()) {
        void refresh();
        return;
      }
      opened = [];
      computers.open(false);
      tell("list");
    },
    open: function (pull) {
      return Promise.resolve().then(function () {
        needOn();
        const row = list.row(pull);
        if (row) {
          const entry = fromRow(row);
          if (!entry) throw codedError("TRIAL_BLOCKED", "That pull request has no app to try");
          show(entry, false);
          return { id: entry.id };
        }
        if (list.about())
          throw codedError("TRIAL_GONE", "That pull request does not wait any more");
        return github.entryOf(pull).then(function (found) {
          let checked: CatalogEntry;
          try {
            checked = strangersEntry(found.entry);
          } catch (error) {
            throw codedError("PREVIEW_INVALID", (error as Error).message);
          }
          const entry = trialEntry(checked, {
            pull: pull,
            author: found.author,
            commit: found.commit
          });
          cards.set(entry.id, found);
          show(entry, false);
          return { id: entry.id };
        });
      });
    },
    fromComputer: function (value) {
      needOn();
      let entry: TrialEntry;
      try {
        entry = trialEntry(strangersEntry(value), { author: "" });
      } catch (error) {
        throw codedError("PREVIEW_INVALID", (error as Error).message);
      }
      show(entry, true);
      return entry.id;
    },
    close: function () {
      opened = [];
      d.emit({ type: "preview", data: { id: null, open: false } });
    },
    entries: function () {
      if (!isOn()) return [];
      const tried = d.apps
        .list()
        .map(function (record) {
          return record.trial && !lookedAt(record.entryId) ? entryOf(record.entryId) : null;
        })
        .filter(function (entry): entry is TrialEntry {
          return entry !== null;
        });
      return opened.concat(tried);
    },
    pulls: function () {
      if (!isOn()) return [];
      if (!list.about()) return github.pulls();
      return list.rows().map(function (row) {
        return { number: row.pull, title: row.title, user: row.author };
      });
    },
    entry: entryOf,
    check: function (entry) {
      const pull = entry.trial.pull;
      // An app from a computer is the person's own: no scan has seen it.
      const row = pull === undefined ? null : list.row(pull);
      const card = pull === undefined ? { clamav: "clean", virustotal: null } : null;
      const refusal = refusalOf(entry, card ?? row?.card ?? cards.get(entry.id) ?? null);
      if (!refusal) return;
      const error = codedError(refusal.code, "That app cannot be tried");
      throw Object.assign(error, { args: refusal.args });
    },
    keep: function (entryId) {
      const record = d.apps.get(entryId);
      if (!record?.trial) throw codedError("NOT_INSTALLED", "That app is not tried here");
      d.apps.put({ ...record, trial: { ...record.trial, kept: true } });
      tell("answer");
    },
    adopt: function () {
      d.trials.adopt(hasJob, function (from, to) {
        d.log("trial-adopted", { from: from, to: to });
        opened = opened.filter(function (entry) {
          return entry.id !== from;
        });
        d.emit({ type: "testing", data: { what: "adopted", from: from, id: to } });
      });
    },
    picture: function (sha256) {
      return isOn() ? list.picture(sha256) : null;
    }
  };
}
