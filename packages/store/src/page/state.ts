// SPDX-License-Identifier: GPL-3.0-only
// The store state the screens read: `useStore()`.
//
//   const { status, state, api, jobs } = useStore();
//
// `status` is "starting" until the service answers, then "ready": a restarting service is retried by
// the event stream, the last snapshot stays on screen. On the way it can be "impostor", "port"
// (another program holds the service's port) or "silent" (no answer for 30 s; also a service that
// was ready and has not answered for a minute, until it answers again). `retry()` asks the service
// again. `state` is the /state
// snapshot, refreshed on every event but a job's step (debounced 150 ms); `jobs` maps entryId to the
// live queue step (liveJob) from "queue" events, told to the screens once per frame, so
// progress bars move without a refetch; `api` runs
// actions (install, update, undo...), each followed by a refresh.

import { useEffect, useRef, useState } from "preact/hooks";
import { wireExtras } from "./components/settings-extras";
import {
  BASE,
  browserIo,
  connect,
  type Api,
  type ConnectStatus,
  type Io,
  type StoreEvent,
  type JobView,
  type SettingsView,
  type StoreState,
  type TvAnswer
} from "./api";
import { entryById, iconAddresses, installedApp, refusedForKey, versionOf } from "./entry-info";
import { setIconSources } from "./kit";
import { setArtKeeper, setMade } from "./art";
import { refusal, refusedBy } from "./install-problem";
import { phoneState, phoneTyped, tellShowing, untouched } from "./phone-link";
import { router } from "./router";
import { SELF } from "./updater-host";

export interface LiveJob {
  kind: string;
  /** The service's step, "queued" while other jobs go first, "ready" before the first step. */
  step: string;
  /** Asked for just now, not confirmed by the service yet. */
  asked?: true;
  /** How much of the whole job is done, 0 to 1; null for a removal, of which nobody knows. */
  share: number | null;
}

/** The download is this much of a job; the file is checked and signed at its end. */
const DOWNLOAD = 0.6;
/** It is whole only once the app is there. */
const NEARLY = 0.99;
/**
 * A job at the step that the service told. Its share never goes below the one it had `before`; a
 * new job is queued first, and begins at 0.
 */
export function liveJob(
  entryId: string,
  now: { kind: string; step: string; percent?: number; asked?: true },
  before?: LiveJob
): LiveJob {
  const { kind, step, asked } = now;
  // (these install a file that the TV has already)
  const start = kind === "undo" || kind === "repair" || entryId.startsWith("dev-") ? 0 : DOWNLOAD;
  const part = (now.percent ?? 0) / 100;
  const share =
    step === "queued" || step === "ready"
      ? 0
      : step === "download"
        ? DOWNLOAD * part
        : step === "install"
          ? start + (1 - start) * part
          : start;
  return {
    kind: kind,
    step: step,
    asked: asked,
    share:
      kind === "remove"
        ? null
        : Math.min(NEARLY, Math.max(step === "queued" ? 0 : (before?.share ?? 0), share))
  };
}

/** The last job of an app, when it failed: what it was ("install", "remove"...) and why. */
export interface Failure {
  kind: string;
  code: string;
}
export interface StoreView {
  status: ConnectStatus | "ready";
  state: StoreState | null;
  jobs: Record<string, LiveJob>;
  /** Null until ready. */
  api: Api | null;
  /** The service stopped answering after it was ready (it restarts after an update, for one):
   * the page says it is back in a moment and asks again until it answers. */
  away?: boolean;
  /** The service is another version than this page: the TV kept it across the store's update. */
  restart?: boolean;
  /** The error code of the last failed action, shown for a few seconds; "" when none. */
  notice?: string;
  /** Entry id to its last job's failure, until another job for it starts or the person dismisses
   * it. */
  failed?: Record<string, Failure>;
  /** Counts the service's "testing" events: Api.testing() has something new. */
  testingTold?: number;
  /** How many times a phone had paired when the page first read the state. */
  pairedAtStart?: number;
  /** Hides a failure for good: it is not shown again when the page next connects. */
  dismiss: (entryId: string) => void;
}

/**
 * The store's version when its catalog entry says what is new in it and the page has not shown
 * that yet; else "". The entry is of the newest version: it is about this one only once the
 * store runs it.
 */
export function newToShow(state: StoreState): string {
  const entry = entryById(state, SELF);
  const running = installedApp(state, SELF)?.version.replace(/^v/, "");
  if (!entry?.changes || running !== versionOf(entry)) return "";
  return running === state.settings.newShown ? "" : running;
}

/**
 * The one invitation to scan the phone's code is still to come: after first run, or at a later
 * start when there was no phone page then.
 */
export const invites = (state: StoreState | null): boolean =>
  state?.phone != null && state.settings.phoneInvited === false;

/** This page's version, from the TV's record of the package ("" outside a TV). */
function pageVersion(): string {
  try {
    const host = window as unknown as {
      tizen?: { application: { getAppInfo(): { version: string } } };
    };
    return host.tizen?.application.getAppInfo().version ?? "";
  } catch {
    return "";
  }
}

// Right after an update the old service can still answer, for a moment before it ends. Tizen 6.0
// keeps it loaded, and one before 0.9.0 does not end itself: it offers the same update again until
// the TV restarts, and the page says so instead. (Page and service come from one package: any
// other version is a service the TV kept, no order needed.)
function oldService(state: StoreState): boolean {
  const own = state.apps.find((app) => app.entryId === SELF);
  const page = pageVersion();
  // `version`, not `widget`: after a downgrade `widget` stays the higher one (own-version.ts)
  const service = (own?.version ?? "").replace(/^v/, "");
  return !!service && !!page && service !== page;
}

/** The step that ends the refusal, over whatever is open. */
function toTvStep(): void {
  if (!["tv", "first-run"].includes(router.current().name)) router.push("tv");
}

/** What an answer of the service says of itself. */
function answer(last: StoreState | null, now: StoreState): Pick<StoreView, "away" | "restart"> {
  // (one answer from the old service can be its last: a restart is needed when the next is old too)
  return { away: false, restart: last !== null && oldService(last) && oldService(now) };
}

export interface Store {
  view(): StoreView;
  subscribe(listener: () => void): () => void;
  start(): void;
  stop(): void;
  /** After a problem screen's OK: the wait, and the service, start over. */
  retry(): void;
}

const READS: (keyof Api)[] = [
  "state",
  "events",
  "health",
  "retryCatalog",
  "tv",
  "keepArt",
  "look",
  "testing",
  "showing"
];
const JOBS: (keyof Api)[] = ["install", "update", "undo", "remove"];
/** Those that the TV refuses while it does not take the store's connection. */
const INSTALLS: (keyof Api)[] = ["install", "update"];
/** How often a service that was there is asked in vain, once a second, before the page says so. */
const AWAY_TRIES = 60;
/** No answer at all (no HTTP status): the service is not there, which is not the action's fault. */
const unanswered = (error: unknown): boolean =>
  (Object(error) as { status?: unknown }).status === undefined;

/** Calls `tell` once in the next frame, however often it is asked before that. */
function oncePerFrame(tell: () => void): () => void {
  let waiting = false;
  const run = (): void => {
    waiting = false;
    tell();
  };
  return () => {
    if (waiting) return;
    waiting = true;
    // (tests run without a window)
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(run);
    else setTimeout(run, 16);
  };
}

/** How often a TV that refuses the store is asked again. */
const TV_MS = 5000;
// The screen that calls these waits for the answer: a refusal reaches it as a rejection, and it
// says why. The other calls return nothing, and their refusal is the notice.
const ANSWERED: (keyof Api)[] = ["qr", "devtools", "testingOpen", "testingAnswer"];
/** The longest text a phone sends (service/api.ts, LETTERS_MAX). */
const LETTERS_MAX = 40;

// Failures the person dismissed, by entry id to code. A failure stays in the service's state until
// the app's next job, so without this one dismissed would come back every time the page connects.
const SEEN = "tizenshelf.seenFailures";
function seenFailures(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(SEEN) ?? "{}") as Record<string, string>;
  } catch {
    return {};
  }
}
function keepSeen(seen: Record<string, string>): void {
  try {
    localStorage.setItem(SEEN, JSON.stringify(seen));
  } catch {
    // no storage (tests, a full disk): it shows again at the next connect
  }
}

/**
 * Nobody tells the page of a job that ends while the events are broken: only what the next state
 * lists is still under way. (The store's own update goes on without the service, on its own screen.)
 */
function mayHaveEnded(jobs: StoreView["jobs"], ended: Record<string, true>): void {
  Object.keys(jobs).forEach((id) => {
    if (id !== SELF) ended[id] = true;
  });
}

export function createStore(io: Io): Store {
  const dismiss = (entryId: string): void => {
    // (a second press, or one after the next job of the app took the failure away)
    if (!view.failed?.[entryId]) return;
    const failed = { ...view.failed };
    const seen = seenFailures();
    seen[entryId] = failed[entryId].code;
    keepSeen(seen);
    delete failed[entryId];
    set({ failed: failed });
  };
  let view: StoreView = { status: "starting", state: null, jobs: {}, api: null, dismiss: dismiss };
  const listeners: (() => void)[] = [];
  let unsubscribe: (() => void) | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  let noticeTimer: ReturnType<typeof setTimeout> | null = null;
  let poll: ReturnType<typeof setInterval> | null = null;
  let tvTimer: ReturnType<typeof setInterval> | null = null;
  let again = (): void => {
    // Nothing to start over before connect() first waits.
  };
  // Jobs the person asked for that the service has not answered yet, by entry id: every screen shows
  // them from the key press on. On a TV the answer and the state read after it take long enough to
  // wonder whether the press counted.
  const asking: Record<string, JobView> = {};
  // Settings the person changed and the service has not answered yet: a press shows at once, and
  // the next press starts from it.
  const changing: Partial<SettingsView>[] = [];
  const withAsked = (state: StoreState): StoreState => {
    const queue = state.queue.filter((job) => !job.asked);
    const waiting = Object.keys(asking).filter((id) => !queue.some((job) => job.entryId === id));
    return {
      ...state,
      queue: queue.concat(waiting.map((id) => asking[id])),
      settings: changing.reduce<SettingsView>(
        (saved, patch) => ({ ...saved, ...patch }),
        state.settings
      )
    };
  };
  const ask = (kind: string, entryId: string): void => {
    if (!view.state || view.state.queue.some((job) => job.entryId === entryId)) return;
    asking[entryId] = {
      entryId: entryId,
      kind: kind,
      reason: "user",
      state: view.state.queue.length ? "queued" : "running",
      asked: true
    };
    const failed = { ...view.failed };
    delete failed[entryId];
    set({ state: withAsked(view.state), failed: failed });
  };
  /** The service answered: its state, or its refusal, takes over. */
  const answered = (entryId: string, refused: boolean): void => {
    if (!(entryId in asking)) return;
    delete asking[entryId];
    if (refused && view.state) set({ state: withAsked(view.state) });
  };
  const change = (patch: Partial<SettingsView>): void => {
    changing.push(patch);
    if (!view.state) return;
    // (told without a new state: its pictures and failures are the same)
    view = { ...view, state: withAsked(view.state) };
    set({});
  };
  const changed = (patch: Partial<SettingsView>): void => {
    changing.splice(changing.indexOf(patch), 1);
    // (a state still on its way can be from before the change: the read that follows replaces it)
    asked += 1;
  };
  // An update the TV refused for the app's key is a question the page asks, not a failure. What
  // failed because the TV took no installs is over once it takes them.
  const realFailures = (patch: Partial<StoreView>): Record<string, Failure> => {
    const failed = { ...(patch.failed ?? view.failed) };
    const over = refusal(view.state) !== null && patch.state?.tv?.takes === true;
    const seen = seenFailures();
    Object.keys(failed).forEach((id) => {
      const past = over && refusedBy(failed[id].code);
      if (past) seen[id] = failed[id].code;
      if (past || refusedForKey(patch.state ?? null, id)) delete failed[id];
    });
    if (over) keepSeen(seen);
    return failed;
  };
  const set = (patch: Partial<StoreView>): void => {
    if (patch.state && oldService(patch.state)) {
      const apps = patch.state.apps.map((app) =>
        app.entryId === SELF ? { ...app, updateVersion: null, ask: null } : app
      );
      patch = { ...patch, state: { ...patch.state, apps: apps } };
    }
    if (patch.away === false && view.status === "silent") patch = { ...patch, status: "ready" };
    if (patch.state) patch = { ...patch, failed: realFailures(patch) };
    if (patch.state && view.pairedAtStart === undefined)
      patch = { ...patch, pairedAtStart: patch.state.phone?.paired ?? 0 };
    view = { ...view, ...patch };
    if (patch.state) {
      const st = patch.state;
      // pinned, neither kept nor given up: on its way
      const waiting = (st.catalog?.entries ?? [])
        .concat(st.catalog?.community ?? [])
        .filter((e) => e.icon && st.icons?.[e.id] === undefined)
        .map((e) => e.id);
      setIconSources(iconAddresses(BASE + "/icon/", st.icons), waiting);
      setMade(st.made);
      phoneState(st.queue, st.phone ?? null);
      watchTv();
    }
    listeners.slice().forEach((listener) => {
      listener();
    });
  };
  /** The answer of a question or an event, at once: the state read after it can take a while. */
  const heardTv = (tv: TvAnswer | null): void => {
    if (stopped || !view.state || JSON.stringify(tv) === JSON.stringify(view.state.tv)) return;
    // (a state still on its way can be from before the answer)
    asked += 1;
    set({ state: { ...view.state, tv: tv } });
    openRefused(view.state);
  };
  // A TV that refuses the store is asked again and again while the page shows: what tells the
  // person about it goes away by itself.
  const watchTv = (): void => {
    if (refusal(view.state) === null) {
      if (tvTimer !== null) clearInterval(tvTimer);
      tvTimer = null;
      return;
    }
    if (tvTimer !== null) return;
    let asking = false;
    tvTimer = setInterval(() => {
      if (asking || !view.api || (typeof document !== "undefined" && document.hidden)) return;
      asking = true;
      const done = (): void => {
        asking = false;
      };
      view.api.tv().then(heardTv).then(done, done);
    }, TV_MS);
    // (as the poll of the state: Node must not wait for it)
    (tvTimer as unknown as { unref?: () => void }).unref?.();
  };
  const notify = (code: string): void => {
    set({ notice: code });
    if (noticeTimer !== null) clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => {
      set({ notice: "" });
    }, 6000);
  };
  // jobs that ended since the state was last read
  const ended: Record<string, true> = {};
  let show = "";
  // First run opens once, at the first state read, while the person has not finished it (also
  // after an update from a store that never asked: its settings file reads as not finished).
  // Else a TV that refuses the store opens the step that ends it (`openRefused`). Else What is new
  // opens, once for each version. A fresh install has nothing new: first run marks its version as
  // shown too.
  let started = false;
  let told = false;
  // (the service may learn it a moment after the page starts, or know an answer that is old by
  // now; nothing opens under the hands of a person who has begun to use the store)
  const openRefused = (state: StoreState): boolean => {
    if (!started || !refusal(state) || router.current().name !== "home" || !untouched())
      return false;
    router.go("first-run", { tv: "1" });
    return true;
  };
  const firstRun = (api: Api, state: StoreState | null): void => {
    // (the old service does not know what is new; the new one does once it has read its catalog)
    if (told || !state || oldService(state)) return;
    const done = state.settings.firstRunDone;
    started = true;
    told = !done || state.catalog !== null;
    if (router.current().name !== "home" || (done && !untouched())) return;
    if ((done && openRefused(state)) || !told) return;
    const fresh = newToShow(state);
    if (fresh) void api.setSettings({ newShown: fresh }).then(undefined, () => undefined);
    if (!done) router.go("first-run");
    else if (fresh) router.go("whats-new");
    else if (invites(state)) router.go("invite");
  };
  // The newest /state read: two can be on their way, and an older answer that comes last is dropped.
  let asked = 0;
  const refresh = (api: Api, wait = 150): void => {
    // (a stopped store's action can still end, and asks for nothing more)
    if (stopped || timer !== null) return;
    timer = setTimeout(() => {
      timer = null;
      const read = (asked += 1);
      api.state().then(
        (state) => {
          if (stopped || read !== asked) return;
          // an ended job's last step goes with the state that was read after its end
          const jobs = { ...view.jobs };
          Object.keys(ended).forEach((id) => {
            delete jobs[id];
            delete ended[id];
          });
          set({ state: withAsked(state), jobs: jobs, ...answer(view.state, state) });
          firstRun(api, state);
          openRefused(state);
          // an entry a computer sent is shown at once: the developer looks at the TV
          if (show && state.previews?.some((e) => e.id === show)) router.push("app", { id: show });
          show = "";
        },
        (error: unknown) => {
          // Service restarting: keep the last snapshot and ask again until it answers.
          if (!stopped && unanswered(error)) away(api);
        }
      );
    }, wait);
  };
  // A service that restarts itself answers again in a second or two. One that crashed does not:
  // the page starts it, and again every 10 seconds.
  let tries = 0;
  const away = (api: Api): void => {
    if (!view.away) {
      tries = 0;
      set({ away: true, notice: "" });
    }
    if (timer !== null) return;
    tries += 1;
    if (tries % 10 === 3) io.startService().catch(() => undefined);
    // (counted in questions, not in time: a TV suspends the page behind another app)
    if (tries === AWAY_TRIES) {
      // (nothing under that screen: Back leaves the store, as at a start)
      router.go("home");
      set({ status: "silent" });
    }
    timer = setTimeout(() => {
      timer = null;
      refresh(api, 0);
    }, 1000);
  };
  const onEvent = (api: Api, event: StoreEvent): void => {
    const sent = event.data as { id?: string; open?: boolean } | null;
    if (event.type === "preview" && sent?.open) show = sent.id ?? "";
    const typed = event.type === "phone" ? (event.data as { search?: unknown }).search : undefined;
    if (typeof typed === "string") {
      phoneTyped(typed.slice(0, LETTERS_MAX));
      return;
    }
    if (event.type === "testing") {
      set({ testingTold: (view.testingTold ?? 0) + 1 });
      // (the list, the computers and the log are not in the state)
      const what = (event.data as { what?: string }).what;
      if (what !== "answer" && what !== "adopted") return;
    }
    if (event.type === "tv") heardTv(event.data as TvAnswer | null);
    if (event.type === "queue") {
      const data = event.data as {
        entryId: string;
        kind: string;
        step: string;
        percent?: number;
        code?: string;
      };
      answered(data.entryId, false);
      const jobs = { ...view.jobs };
      const failed = { ...view.failed };
      const end = data.step === "done" || data.step === "failed" || data.step === "cancelled";
      // (an ended job keeps its last step until the state is read again: no flash of the old button)
      if (!end) {
        jobs[data.entryId] = liveJob(data.entryId, data, jobs[data.entryId]);
        delete ended[data.entryId];
      } else if (data.entryId in jobs) ended[data.entryId] = true;
      if (data.step === "failed")
        failed[data.entryId] = { kind: data.kind, code: data.code ?? "INSTALL_FAILED" };
      else delete failed[data.entryId];
      const seen = seenFailures();
      if (data.entryId in seen) {
        // a new try: its own failure, if any, is new
        delete seen[data.entryId];
        keepSeen(seen);
      }
      // The view is current at once; the screens hear of it once per frame, however many steps
      // came in it. The state is read again for a job it does not list yet and at a job's end;
      // a step in between is all in `jobs`.
      view = { ...view, jobs: jobs, failed: failed };
      soon();
      const listed = view.state?.queue.some((j) => j.entryId === data.entryId);
      if (listed && !end) return;
    }
    // (a kept picture is shown at once: a burst of them arrives within a few tens of ms)
    refresh(api, event.type === "catalog" ? 30 : 150);
  };
  const soon = oncePerFrame(() => {
    set({});
  });
  return {
    view: () => view,
    subscribe: function (listener) {
      listeners.push(listener);
      return function () {
        const at = listeners.indexOf(listener);
        if (at >= 0) listeners.splice(at, 1);
      };
    },
    start: function () {
      stopped = false;
      void connect(io, (status, retry) => {
        // A stopped store's wait ends here: connect() would otherwise poll a silent service forever.
        if (stopped) throw new Error("stopped");
        again = retry;
        if (view.status !== "ready" && view.status !== status) set({ status: status });
      }).then(
        (api) => {
          if (stopped) return;
          return api
            .state()
            .catch(() => null)
            .then((state) => {
              // Actions refresh right after they return, so the screen shows their result.
              const wrapped: Api = { ...api };
              const keys = Object.keys(api) as (keyof Api)[];
              keys.forEach((key) => {
                if (READS.includes(key)) return;
                const original = api[key] as (...args: unknown[]) => Promise<unknown>;
                (wrapped as unknown as Record<string, unknown>)[key] = (
                  ...args: unknown[]
                ): Promise<unknown> => {
                  const job = JOBS.includes(key);
                  const refused = INSTALLS.includes(key) ? refusal(view.state) : null;
                  if (refused) {
                    // (the update screen reads why in the notice)
                    notify(refused.code);
                    toTvStep();
                    return Promise.resolve();
                  }
                  if (job) ask(key, args[0] as string);
                  const patch =
                    key === "setSettings" ? (args[0] as Partial<SettingsView>) : undefined;
                  if (patch) change(patch);
                  return original(...args).then(
                    (result) => {
                      if (job) answered(args[0] as string, false);
                      if (patch) changed(patch);
                      refresh(api);
                      return result;
                    },
                    (error: unknown) => {
                      if (job) answered(args[0] as string, true);
                      if (patch) changed(patch);
                      if (ANSWERED.includes(key)) {
                        refresh(api);
                        throw error;
                      }
                      const code = (error as { code?: string }).code ?? "FAILED";
                      if (!unanswered(error)) {
                        refresh(api);
                        notify(code);
                        if (refusedBy(code) && INSTALLS.includes(key)) toTvStep();
                        return;
                      }
                      // No answer: a failure only if the service is there; else it is restarting.
                      if (stopped) return;
                      const read = (asked += 1);
                      return api.state().then(
                        (state) => {
                          if (!stopped && read === asked)
                            set({ state: withAsked(state), ...answer(view.state, state) });
                          notify(code);
                        },
                        () => {
                          if (!stopped) away(api);
                        }
                      );
                    }
                  );
                };
              });
              unsubscribe = api.events(
                onEvent.bind(null, api),
                () => {
                  // the stream broke: the service may be gone; /state says whether it is
                  mayHaveEnded(view.jobs, ended);
                  refresh(api);
                  tellShowing(null);
                },
                () => {
                  // a job that ended after the state was read and before this told nobody its end
                  if (view.state?.queue.length) refresh(api);
                }
              );
              tellShowing(api.showing);
              wireExtras(wrapped);
              // what the page draws once from a kept picture, the store keeps for the next start
              setArtKeeper((name, data) => {
                api.keepArt(name, data).catch(() => undefined);
              });
              // A failure while no page listened (closed, the phone's install, a night update) is
              // shown once now, unless the person already dismissed it.
              const failed: Record<string, Failure> = {};
              const seen = seenFailures();
              const failures = state?.failures ?? {};
              Object.keys(failures).forEach((id) => {
                if (seen[id] !== failures[id].code) failed[id] = failures[id];
              });
              firstRun(wrapped, state);
              set({
                status: "ready",
                state: state,
                api: wrapped,
                failed: { ...failed, ...view.failed }
              });
              // A failed first /state is retried here.
              poll = setInterval(() => {
                refresh(api);
              }, 30000);
              // Node (tests) must not wait for it; browsers have no unref.
              (poll as unknown as { unref?: () => void }).unref?.();
            });
        },
        () => {
          // stopped while waiting for the service
        }
      );
    },
    retry: function () {
      if (view.status === "ready") return;
      if (view.away) {
        tries = 0;
        io.startService().catch(() => undefined);
        set({ status: "ready" });
        return;
      }
      again();
      set({ status: "starting" });
    },
    stop: function () {
      stopped = true;
      if (unsubscribe) unsubscribe();
      if (timer !== null) clearTimeout(timer);
      if (noticeTimer !== null) clearTimeout(noticeTimer);
      if (poll !== null) clearInterval(poll);
      if (tvTimer !== null) clearInterval(tvTimer);
    }
  };
}

let shared: Store | null = null;
/** The page's one store, started on first use. */
export function sharedStore(io?: Io): Store {
  if (!shared) {
    shared = createStore(io ?? browserIo());
    shared.start();
  }
  return shared;
}

/** Puts `store` in the shared one's place (the screen checker's next render; the page never does). */
export function replaceShared(store: Store): void {
  shared = store;
}

/** `hidden`: the screen is kept drawn but not shown; it draws again, once, when it shows. */
export function useStore(store: Store = sharedStore(), hidden = false): StoreView {
  const [view, setView] = useState(store.view());
  useEffect(() => {
    if (hidden) return;
    setView(store.view());
    // Under the update screen the page is not drawn: it renders again when the screen leaves.
    // (some checks render without a window)
    const page = (typeof window === "undefined" ? {} : window) as Partial<Window> & {
      __osCovered?: boolean;
    };
    const show = (): void => {
      if (!page.__osCovered) setView(store.view());
    };
    page.addEventListener?.("uncovered", show);
    const off = store.subscribe(show);
    return () => {
      off();
      page.removeEventListener?.("uncovered", show);
    };
  }, [store, hidden]);
  // (what changed while it was hidden is in its first frame, not in the one after)
  const was = useRef(hidden);
  const shows = was.current && !hidden;
  was.current = hidden;
  return shows ? store.view() : view;
}
