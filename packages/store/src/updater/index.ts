// SPDX-License-Identifier: GPL-3.0-only
// The store's side of the update screen, as updater.js: loaded by boot.js when the store updates
// itself, when it opens after it did, when an app's offer opened it, or when there is an update to
// ask about (ask.ts). In the updater app, which
// has no store, it only lends its screen and words (helper/page.js).

import { isRightToLeft, say, wordsFor, type Words } from "@tizenshelf/runtime/build/page/words";
import { BASE } from "../page/address";
import type { StoreView, Store } from "../page/state";
import { failWords } from "./fail-words";
import {
  asked,
  hostWindow,
  onOpened,
  SELF,
  UPDATING,
  type Asked,
  type Host
} from "../page/updater-host";
import { createAsker, type Asker } from "./ask";
import { createScreen, prepare, type Spot, type UpdateScreen } from "./screen";

/** Every language's words, as JSON (the build puts them in). */
declare const TIZENSHELF_WORDS: Record<string, string>;

const NAME = "TizenShelf";
// The steps that have a tile each, in order, and their words.
const SELF_STEPS = ["download", "verify", "sign", "install"];
const APP_STEPS = ["download", "verify", "pack", "sign", "install"];
// How long an update may be missing (the updater app never came, the service lost the job) before
// the screen says so.
const LOST_S = 40;
// An app that asked for its update needs a moment to close.
const CLOSE_TRIES = 15;
const CLOSE_MS = 500;
const START_LIMIT_MS = 60000;
// The store's own screen is built this long after its card came in, when the page is idle.
const HOLD_MS = 1000;
// By then the screen's ground hides the veil the card left.
const VEIL_MS = 600;

interface TizenApps {
  application: {
    getCurrentApplication(): { appInfo: { version: string } };
    getAppInfo(id: string): { name: string };
  };
}

const tizenApps = (): TizenApps => (window as unknown as { tizen: TizenApps }).tizen;

function ownVersion(): string {
  try {
    return tizenApps().application.getCurrentApplication().appInfo.version;
  } catch {
    return "";
  }
}

/** The mark in the page's top bar, as the frame's own pixels; null where there is none. */
function barMark(): { element: HTMLElement; spot: Spot } | null {
  const element = document.querySelector("#os-bar .os-mark");
  if (!element) return null;
  const box = element.getBoundingClientRect();
  if (box.width === 0 || box.bottom < 0) return null;
  const k = Math.min(window.innerWidth / 1920, window.innerHeight / 1080) || 1;
  return {
    element: element as HTMLElement,
    spot: { x: box.left / k, y: box.top / k, size: box.width / k }
  };
}

type Bar = ReturnType<typeof barMark>;

/** What the update screen shows now; one for the page's life. */
interface Shown {
  screen: UpdateScreen | null;
  /** Set for as long as a screen follows a job. */
  stop: (() => void) | null;
  /**
   * The screen for the store's own update, built out of sight while its card asks: Update now then
   * only brings it in.
   */
  held: { screen: UpdateScreen; tag: string; bar: Bar } | null;
}

const language = (): string => document.documentElement.lang || "en";

function stopFollowing(u: Shown): void {
  if (u.stop) u.stop();
  u.stop = null;
}

function close(u: Shown): void {
  stopFollowing(u);
  if (u.screen) u.screen.remove();
  u.screen = null;
}

function backToPage(u: Shown): void {
  stopFollowing(u);
  const leaving = u.screen;
  u.screen = null;
  if (leaving) leaving.leave(null);
}

function forget(): void {
  try {
    localStorage.removeItem(UPDATING);
  } catch {
    // no storage: nothing was kept
  }
}

/** Follows the job of `id`: a tile for each step that ended; then `end` with its failure, or null. */
function follow(
  u: Shown,
  store: Store,
  id: string,
  steps: string[],
  words: (step: string) => string,
  end: (code: string | null) => void
): void {
  let seen = false;
  let lost = 0;
  const before = store.view().failed?.[id];
  const finish = (code: string | null): void => {
    stopFollowing(u);
    end(code);
  };
  const look = (): void => {
    const view = store.view();
    const job = view.jobs[id] as StoreView["jobs"][string] | undefined;
    const failure = view.failed?.[id];
    if (job) {
      seen = true;
      const step = steps.indexOf(job.step);
      if (step >= 0 && u.screen) {
        u.screen.tiles(step);
        u.screen.line(words(job.step));
      }
    } else if (seen || (failure && failure !== before)) finish(failure?.code ?? null);
    // (the second: a job that failed before a frame was drawn is in no view)
  };
  const timer = setInterval(() => {
    const listed = store.view().state?.queue.some((job) => job.entryId === id);
    lost = listed ? 0 : lost + 1;
    if (lost > LOST_S) finish("LOST");
  }, 1000);
  const off = store.subscribe(look);
  u.stop = () => {
    clearInterval(timer);
    off();
  };
  look();
}

function failed(u: Shown, w: Words, code: string, self: boolean, again: () => void): void {
  // (an update that the store refused has no job: it would count as lost, a second failure)
  stopFollowing(u);
  forget();
  if (u.screen)
    u.screen.fail(failWords(w, code, self), say(w, "updater.failed"), [
      { label: say(w, "start.retry"), act: again },
      {
        label: say(w, "updater.store"),
        act: () => {
          backToPage(u);
        }
      }
    ]);
}

/** Asks the store for the update. The page's store turns a refusal into its notice. */
function begin(u: Shown, store: Store, id: string, refused: (code: string) => void): void {
  const own = u.screen;
  void store
    .view()
    .api?.update(id)
    .then(() => {
      const code = store.view().notice;
      // (a notice of something before stays a while: if the job comes, it was not about this)
      if (code)
        setTimeout(() => {
          if (u.screen === own && u.stop && !(id in store.view().jobs)) refused(code);
        }, CLOSE_MS);
    });
}

// ---- the store updates itself ----

function selfScreen(tag: string, bar: Bar, hold: boolean): UpdateScreen {
  const w = wordsFor(TIZENSHELF_WORDS, tag);
  return createScreen({
    title: say(w, "updater.title", NAME),
    // (until its job says which step it is on)
    line: say(w, "updater.ready"),
    note: say(w, "updater.dark"),
    landed: 0,
    rightToLeft: isRightToLeft(tag),
    from: bar?.spot,
    hold: hold
  });
}

function hold(u: Shown): void {
  if (u.held || u.screen) return;
  const tag = language();
  const bar = barMark();
  u.held = { screen: selfScreen(tag, bar, true), tag: tag, bar: bar };
}

function dropHeld(u: Shown): void {
  if (u.held) u.held.screen.remove();
  u.held = null;
}

/** The new store opens with the update screen: it keeps the version that is being replaced. */
function keepUpdating(tag: string): void {
  const version = ownVersion();
  if (!version) return;
  try {
    localStorage.setItem(UPDATING, JSON.stringify({ version: version, language: tag }));
  } catch {
    // no storage: the new store starts as usual
  }
}

/** The updater app is coming up. If this page is still in front much later, it did not. */
function awaitHelper(u: Shown, retry: (code: string) => void): void {
  if (u.screen) u.screen.tiles(4);
  // Back in front after it, it failed: this page is the store again.
  const shown = (): void => {
    if (document.hidden) return;
    backToPage(u);
    forget();
  };
  document.addEventListener("visibilitychange", shown);
  let waited = 0;
  const timer = setInterval(() => {
    if (!document.hidden) waited += 1;
    if (waited <= LOST_S) return;
    stopFollowing(u);
    retry("LOST");
  }, 1000);
  u.stop = () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", shown);
  };
}

/** The screen follows the store's own job; `ask`: this asks the service for it too. */
function updateSelf(u: Shown, store: Store, again: boolean, ask = false): void {
  const tag = language();
  const w = wordsFor(TIZENSHELF_WORDS, tag);
  const ready = !again && u.held?.tag === tag ? u.held : null;
  if (!ready) dropHeld(u);
  u.held = null;
  const bar = ready ? ready.bar : again ? null : barMark();
  close(u);
  u.screen = ready ? ready.screen : selfScreen(tag, bar, false);
  u.screen.start();
  if (bar) {
    const element = bar.element;
    element.style.visibility = "hidden";
    setTimeout(() => {
      element.style.visibility = "";
    }, 400);
  }
  keepUpdating(tag);
  const retry = (code: string): void => {
    failed(u, w, code, true, () => {
      updateSelf(u, store, true, true);
    });
  };
  follow(
    u,
    store,
    SELF,
    SELF_STEPS,
    (step) => say(w, step === "install" ? "updater.ready" : "app.step." + step),
    (code) => {
      if (code !== null) retry(code);
      else awaitHelper(u, retry);
    }
  );
  if (ask) begin(u, store, SELF, retry);
}

// ---- the new store opens after an update ----

/** The version and language the updating store kept; empty when it kept none. */
function keptUpdate(): { version?: unknown; language?: unknown } {
  try {
    return JSON.parse(localStorage.getItem(UPDATING) ?? "{}") as {
      version?: unknown;
      language?: unknown;
    };
  } catch {
    return {};
  }
}

/** Once the store's first screen is there, says the update is done and goes to the top bar. */
function landWhenReady(
  u: Shown,
  host: Host,
  started: UpdateScreen,
  w: Words,
  version: string
): void {
  let waited = 0;
  const timer = setInterval(() => {
    waited += 100;
    const status = host.store ? host.store.view().status : "starting";
    if (document.querySelector("#root .os-scr")) {
      clearInterval(timer);
      const label = (w["app.version"] ?? "") + " " + version;
      started.done(say(w, "updater.done", NAME), label, () => {
        const bar = barMark();
        if (bar) bar.element.style.visibility = "hidden";
        u.screen = null;
        started.leave(bar?.spot ?? null, () => {
          if (bar) bar.element.style.visibility = "";
        });
      });
    } else if (waited > START_LIMIT_MS || (status !== "starting" && status !== "ready")) {
      clearInterval(timer);
      close(u);
    }
  }, 100);
}

/** Draws on from where the updater app stopped; false when no update just ended. */
function resume(u: Shown, host: Host): boolean {
  const kept = keptUpdate();
  const version = ownVersion();
  // the same version as before: the update did not happen, or not yet (watch() finds out)
  if (typeof kept.version !== "string" || !version || kept.version === version) return false;
  forget();
  const tag = typeof kept.language === "string" ? kept.language : language();
  const w = wordsFor(TIZENSHELF_WORDS, tag);
  const started = createScreen({
    title: say(w, "updater.title", NAME),
    line: say(w, "updater.opening", NAME),
    landed: 5,
    rightToLeft: isRightToLeft(tag)
  });
  u.screen = started;
  landWhenReady(u, host, started, w, version);
  return true;
}

// ---- an app's offer opened the store ----

/** An app's update that the app itself asked for. */
interface AppUpdate {
  request: Asked;
  /** Only an app's own word starts its update; anything else leads to the app's page. */
  own: boolean;
  name: string;
  tag: string;
  w: Words;
  /** Known once the store has its state. */
  id: string;
  icon: string | undefined;
  /** Tries while the app that asked is still closing. */
  tries: number;
  host: Host;
}

/** `known`: there is an update. Until the store knows that, the screen says nothing. */
function showAppScreen(u: Shown, app: AppUpdate, known: boolean): void {
  app.tag = language();
  app.w = wordsFor(TIZENSHELF_WORDS, app.tag);
  close(u);
  u.screen = createScreen({
    title: known ? say(app.w, "updater.title", app.name) : "",
    line: known ? say(app.w, "updater.ready") : "",
    landed: 0,
    rightToLeft: isRightToLeft(app.tag),
    app: true
  });
}

function drawApp(u: Shown, store: Store, app: AppUpdate): void {
  if (!u.screen) return;
  u.screen.title(say(app.w, "updater.title", app.name));
  u.screen.line(say(app.w, "updater.ready"));
  if (app.icon) u.screen.icon(BASE + "/icon/" + app.icon);
  app.tries = 0;
  attemptApp(u, store, app);
}

/** The app's page asks before an update that removes the app first. */
function askOnPage(u: Shown, app: AppUpdate, id: string): void {
  stopFollowing(u);
  app.host.router?.push("app", { id: id, ask: "1" });
  // Home fades as the page opens over it, and is moved off the frame at the end: until then the
  // screen stays, however long this TV takes to draw the page.
  const look = (): void => {
    const drawn = document.querySelector("#root [id^=f-app-]");
    const home = document.querySelector("#root .under .hm-low");
    const left = app.host.router?.current().name !== "app";
    if (left || (drawn && (!home || home.getBoundingClientRect().right <= 0))) close(u);
    else requestAnimationFrame(look);
  };
  look();
}

function appProblem(u: Shown, store: Store, app: AppUpdate, code: string): void {
  stopFollowing(u);
  if (code === "INSTALL_REFUSED_AUTHOR") {
    askOnPage(u, app, app.id);
    return;
  }
  // the app that asked needs a moment to close
  if (code === "BUSY_APP_RUNNING" && app.tries < CLOSE_TRIES) {
    app.tries += 1;
    const own = u.screen;
    setTimeout(() => {
      if (own && u.screen === own) attemptApp(u, store, app);
    }, CLOSE_MS);
    return;
  }
  failed(u, app.w, code, false, () => {
    showAppScreen(u, app, true);
    drawApp(u, store, app);
  });
}

/** The update is in: the app opens again and the screen goes a moment later. */
function appUpdated(u: Shown, store: Store, app: AppUpdate): void {
  const done = u.screen;
  if (!done) return;
  done.tiles(5);
  done.line(say(app.w, "updater.opening", app.name));
  void store.view().api?.open(app.id);
  done.done(null, null, () => undefined);
  setTimeout(() => {
    if (u.screen === done) close(u);
  }, 5000);
}

function attemptApp(u: Shown, store: Store, app: AppUpdate): void {
  follow(
    u,
    store,
    app.id,
    APP_STEPS,
    (step) => say(app.w, "app.step." + step),
    (code) => {
      if (code !== null) appProblem(u, store, app, code);
      else appUpdated(u, store, app);
    }
  );
  begin(u, store, app.id, (code) => {
    appProblem(u, store, app, code);
  });
}

/** The store is ready: updates the app that asked, or opens it or its page when it should not. */
function updateAskedApp(u: Shown, host: Host, app: AppUpdate, store: Store, view: StoreView): void {
  const state = view.state;
  const record = state?.apps.find(
    (item) =>
      item.packageId === app.request.packageId &&
      item.entryId !== SELF &&
      item.status === "installed"
  );
  if (!state || !record) {
    close(u);
    return;
  }
  const id = record.entryId;
  if (!app.own) {
    host.router?.push("app", { id: id });
    return;
  }
  if (record.updateVersion === null) {
    // Nothing newer in the signed catalog: the app goes on as it was.
    close(u);
    void view.api?.open(id);
    return;
  }
  if (record.otherKey) {
    askOnPage(u, app, id);
    return;
  }
  const entry = state.catalog?.entries.find((item) => item.id === id);
  if (entry) app.name = entry.name;
  if (!u.screen || app.tag !== language()) showAppScreen(u, app, true);
  app.id = id;
  app.icon = state.icons?.[id];
  drawApp(u, store, app);
}

function appName(caller: string): string {
  try {
    return tizenApps().application.getAppInfo(caller).name;
  } catch {
    return ""; // the catalog's name comes with the state
  }
}

/** The request that was taken last: the TV keeps it until the next one. */
let taken = "";

function updateApp(u: Shown, host: Host, asker: Asker): void {
  const request = asked();
  const mark = [request.packageId, request.caller, request.id].join(" ");
  if (mark === taken) return;
  taken = mark;
  if (!request.packageId) return;
  asker.skip();
  if (u.screen) return;
  const tag = language();
  const app: AppUpdate = {
    request: request,
    own: request.caller.startsWith(request.packageId + "."),
    name: appName(request.caller),
    tag: tag,
    w: wordsFor(TIZENSHELF_WORDS, tag),
    id: "",
    icon: undefined,
    tries: 0,
    host: host
  };
  if (app.own && app.name) showAppScreen(u, app, false);
  const wait = (): void => {
    const store = host.store;
    const view = store?.view();
    if (store && view?.status === "ready" && view.state && view.state.catalogLoading !== true)
      updateAskedApp(u, host, app, store, view);
    else if (view && view.status !== "ready" && view.status !== "starting") close(u);
    else setTimeout(wait, 100);
  };
  wait();
}

// ---- from now on ----

function watch(u: Shown, host: Host, asker: Asker): void {
  const store = host.store;
  if (!store) {
    setTimeout(() => {
      watch(u, host, asker);
    }, 100);
    return;
  }
  let checked = false;
  const look = (): void => {
    const view = store.view();
    const job = view.jobs[SELF] as StoreView["jobs"][string] | undefined;
    // An update that was begun before this start and is not under way any more never happened.
    if (!checked && view.state) {
      checked = true;
      if (!job && !u.screen && !view.state.queue.some((item) => item.entryId === SELF)) forget();
    }
    if (job?.kind === "update" && job.step !== "queued" && !u.screen) updateSelf(u, store, false);
  };
  store.subscribe(look);
  look();
  asker.start(store);
}

function run(host: Host): void {
  const u: Shown = { screen: null, stop: null, held: null };
  // ---- the updates that wait ----
  const asker = createAsker({
    host: host,
    words: TIZENSHELF_WORDS,
    free: () => u.screen === null,
    // (at idle: the card's own coming in has the frames first)
    asking: () => {
      setTimeout(() => {
        const idle = (window as { requestIdleCallback?: (fn: () => void) => void })
          .requestIdleCallback;
        if (idle)
          idle(() => {
            hold(u);
          });
        else hold(u);
      }, HOLD_MS);
    },
    // The card has gone (its veil still up): the screen comes over the page, the veil goes under it.
    updateSelf: (veil) => {
      const store = host.store;
      if (!store || u.screen) {
        veil();
        return;
      }
      updateSelf(u, store, false, true);
      setTimeout(veil, VEIL_MS);
    },
    later: () => {
      dropHeld(u);
    }
  });
  prepare();
  if (!resume(u, host)) updateApp(u, host, asker);
  onOpened(() => {
    updateApp(u, host, asker);
  });
  setTimeout(() => {
    watch(u, host, asker);
  }, 100);
}

/** For the updater app's page. */
(window as unknown as { __osUpdater?: unknown }).__osUpdater = {
  createScreen: createScreen,
  words: (tag: string) => {
    const w = wordsFor(TIZENSHELF_WORDS, tag);
    return {
      rightToLeft: isRightToLeft(tag),
      say: (key: string, name?: string) => say(w, key, name),
      fail: (code: string) => failWords(w, code, true)
    };
  }
};
const host = hostWindow().__osHost;
if (host) run(host);
