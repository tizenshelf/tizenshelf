// SPDX-License-Identifier: GPL-3.0-only
// The store's side of the update screen, as updater.js: loaded by boot.js when the store updates
// itself, when it opens after it did, when an app's offer opened it, or when there is an update to
// ask about (ask.ts). In the updater app, which
// has no store, it only lends its screen and words (helper/page.js).

import { isRightToLeft, say, wordsFor, type Words } from "@tizenshelf/runtime/build/page/words";
import { BASE } from "../page/address";
import type { StoreView, Store } from "../page/state";
import { failWords } from "./fail-words";
import { asked, hostWindow, SELF, UPDATING, type Host } from "../page/updater-host";
import { createAsker } from "./ask";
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

function run(host: Host): void {
  let screen: UpdateScreen | null = null;
  // Set for as long as a screen follows a job.
  let stop: (() => void) | null = null;
  const language = (): string => document.documentElement.lang || "en";
  const close = (): void => {
    if (stop) stop();
    stop = null;
    if (screen) screen.remove();
    screen = null;
  };
  const backToPage = (): void => {
    if (stop) stop();
    stop = null;
    const leaving = screen;
    screen = null;
    if (leaving) leaving.leave(null);
  };
  const forget = (): void => {
    try {
      localStorage.removeItem(UPDATING);
    } catch {
      // no storage: nothing was kept
    }
  };

  /** Follows the job of `id`: a tile for each step that ended; then `end` with its failure, or null. */
  const follow = (
    store: Store,
    id: string,
    steps: string[],
    words: (step: string) => string,
    end: (code: string | null) => void
  ): void => {
    let seen = false;
    let lost = 0;
    const finish = (code: string | null): void => {
      if (stop) stop();
      stop = null;
      end(code);
    };
    const look = (): void => {
      const view = store.view();
      const job = view.jobs[id] as StoreView["jobs"][string] | undefined;
      if (job) {
        seen = true;
        const step = steps.indexOf(job.step);
        if (step >= 0 && screen) {
          screen.tiles(step);
          screen.line(words(job.step));
        }
      } else if (seen) finish(view.failed?.[id]?.code ?? null);
    };
    const timer = setInterval(() => {
      const listed = store.view().state?.queue.some((job) => job.entryId === id);
      lost = listed ? 0 : lost + 1;
      if (lost > LOST_S) finish("LOST");
    }, 1000);
    const off = store.subscribe(look);
    stop = () => {
      clearInterval(timer);
      off();
    };
    look();
  };

  const failed = (w: Words, code: string, self: boolean, again: () => void): void => {
    forget();
    if (screen)
      screen.fail(failWords(w, code, self), say(w, "updater.failed"), [
        { label: say(w, "start.retry"), act: again },
        { label: say(w, "updater.store"), act: backToPage }
      ]);
  };

  /** Asks the store for the update. The page's store turns a refusal into its notice. */
  const begin = (store: Store, id: string, refused: (code: string) => void): void => {
    const own = screen;
    void store
      .view()
      .api?.update(id)
      .then(() => {
        const code = store.view().notice;
        // (a notice of something before stays a while: if the job comes, it was not about this)
        if (code)
          setTimeout(() => {
            if (screen === own && stop && !(id in store.view().jobs)) refused(code);
          }, CLOSE_MS);
      });
  };

  // ---- the store updates itself ----

  const selfScreen = (
    tag: string,
    bar: ReturnType<typeof barMark>,
    hold: boolean
  ): UpdateScreen => {
    const w = wordsFor(TIZENSHELF_WORDS, tag);
    return createScreen({
      title: say(w, "updater.title", NAME),
      line: say(w, "app.step.download"),
      note: say(w, "updater.dark"),
      landed: 0,
      rightToLeft: isRightToLeft(tag),
      from: bar?.spot,
      hold: hold
    });
  };
  // The screen for the store's own update, built out of sight while its card asks: Update now then
  // only brings it in.
  let held: { screen: UpdateScreen; tag: string; bar: ReturnType<typeof barMark> } | null = null;
  const hold = (): void => {
    if (held || screen) return;
    const tag = language();
    const bar = barMark();
    held = { screen: selfScreen(tag, bar, true), tag: tag, bar: bar };
  };
  const dropHeld = (): void => {
    if (held) held.screen.remove();
    held = null;
  };

  /** The screen follows the store's own job; `ask`: this asks the service for it too. */
  const updateSelf = (store: Store, again: boolean, ask = false): void => {
    const tag = language();
    const w = wordsFor(TIZENSHELF_WORDS, tag);
    const ready = !again && held?.tag === tag ? held : null;
    if (!ready) dropHeld();
    held = null;
    const bar = ready ? ready.bar : again ? null : barMark();
    close();
    screen = ready ? ready.screen : selfScreen(tag, bar, false);
    screen.start();
    if (bar) {
      const element = bar.element;
      element.style.visibility = "hidden";
      setTimeout(() => {
        element.style.visibility = "";
      }, 400);
    }
    const version = ownVersion();
    if (version) {
      try {
        localStorage.setItem(UPDATING, JSON.stringify({ version: version, language: tag }));
      } catch {
        // no storage: the new store starts with its usual splash
      }
    }
    const retry = (code: string): void => {
      failed(w, code, true, () => {
        updateSelf(store, true, true);
      });
    };
    follow(
      store,
      SELF,
      SELF_STEPS,
      (step) => say(w, step === "install" ? "updater.ready" : "app.step." + step),
      (code) => {
        if (code !== null) {
          retry(code);
          return;
        }
        // The updater app is coming up. If this page is still in front much later, it did not.
        if (screen) screen.tiles(4);
        // Back in front after it, it failed: this page is the store again.
        const shown = (): void => {
          if (document.hidden) return;
          backToPage();
          forget();
        };
        document.addEventListener("visibilitychange", shown);
        let waited = 0;
        const timer = setInterval(() => {
          if (!document.hidden) waited += 1;
          if (waited <= LOST_S) return;
          if (stop) stop();
          stop = null;
          retry("LOST");
        }, 1000);
        stop = () => {
          clearInterval(timer);
          document.removeEventListener("visibilitychange", shown);
        };
      }
    );
    if (ask) begin(store, SELF, retry);
  };

  // ---- the new store opens after an update ----

  /** Draws on from where the updater app stopped; false when no update just ended. */
  const resume = (): boolean => {
    let kept: { version?: unknown; language?: unknown } = {};
    try {
      kept = JSON.parse(localStorage.getItem(UPDATING) ?? "{}") as typeof kept;
    } catch {
      kept = {};
    }
    const version = ownVersion();
    // the same version as before: the update did not happen, or not yet (watch() finds out)
    if (typeof kept.version !== "string" || !version || kept.version === version) return false;
    forget();
    const tag = typeof kept.language === "string" ? kept.language : language();
    const w = wordsFor(TIZENSHELF_WORDS, tag);
    const opening = say(w, "updater.opening", NAME);
    screen = createScreen({
      title: say(w, "updater.title", NAME),
      line: opening,
      landed: 5,
      rightToLeft: isRightToLeft(tag)
    });
    const started = screen;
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
          screen = null;
          started.leave(bar?.spot ?? null, () => {
            if (bar) bar.element.style.visibility = "";
          });
        });
      } else if (waited > START_LIMIT_MS || (status !== "starting" && status !== "ready")) {
        clearInterval(timer);
        close();
      }
    }, 100);
    return true;
  };

  // ---- the updates that wait ----

  const asker = createAsker({
    host: host,
    words: TIZENSHELF_WORDS,
    free: () => screen === null,
    // (at idle: the card's own coming in has the frames first)
    asking: () => {
      setTimeout(() => {
        const idle = (window as { requestIdleCallback?: (fn: () => void) => void })
          .requestIdleCallback;
        if (idle) idle(hold);
        else hold();
      }, HOLD_MS);
    },
    // The card has gone (its veil still up): the screen comes over the page, the veil goes under it.
    updateSelf: (veil) => {
      const store = host.store;
      if (!store || screen) {
        veil();
        return;
      }
      updateSelf(store, false, true);
      setTimeout(veil, VEIL_MS);
    },
    later: dropHeld
  });

  // ---- an app's offer opened the store ----

  const updateApp = (): void => {
    const request = asked();
    if (!request.packageId) return;
    asker.skip();
    if (screen) return;
    // Only an app's own word starts its update; anything else leads to the app's page.
    const own = request.caller.startsWith(request.packageId + ".");
    let tag = language();
    let w = wordsFor(TIZENSHELF_WORDS, tag);
    let name = "";
    try {
      name = tizenApps().application.getAppInfo(request.caller).name;
    } catch {
      // the catalog's name comes with the state
    }
    const show = (): void => {
      tag = language();
      w = wordsFor(TIZENSHELF_WORDS, tag);
      close();
      screen = createScreen({
        title: say(w, "updater.title", name),
        line: say(w, "app.step.download"),
        landed: 0,
        rightToLeft: isRightToLeft(tag),
        app: true
      });
    };
    if (own && name) show();
    const go = (store: Store, view: StoreView): void => {
      const state = view.state;
      const record = state?.apps.find(
        (app) =>
          app.packageId === request.packageId && app.entryId !== SELF && app.status === "installed"
      );
      if (!state || !record) {
        close();
        return;
      }
      const id = record.entryId;
      if (!own) {
        host.router?.push("app", { id: id });
        return;
      }
      if (record.updateVersion === null) {
        // Nothing newer in the signed catalog: the app goes on as it was.
        close();
        void view.api?.open(id);
        return;
      }
      const entry = state.catalog?.entries.find((item) => item.id === id);
      if (entry) name = entry.name;
      if (!screen || tag !== language()) show();
      const icon = state.icons?.[id];
      let tries = 0;
      const draw = (): void => {
        if (!screen) return;
        screen.title(say(w, "updater.title", name));
        if (icon) screen.icon(BASE + "/icon/" + icon);
        tries = 0;
        attempt();
      };
      const problem = (code: string): void => {
        if (stop) stop();
        stop = null;
        // the app that asked needs a moment to close
        if (code === "BUSY_APP_RUNNING" && tries < CLOSE_TRIES) {
          tries += 1;
          const own = screen;
          setTimeout(() => {
            if (own && screen === own) attempt();
          }, CLOSE_MS);
          return;
        }
        failed(w, code, false, () => {
          show();
          draw();
        });
      };
      const attempt = (): void => {
        follow(
          store,
          id,
          APP_STEPS,
          (step) => say(w, "app.step." + step),
          (code) => {
            if (code !== null) {
              problem(code);
              return;
            }
            const done = screen;
            if (!done) return;
            done.tiles(5);
            done.line(say(w, "updater.opening", name));
            void store.view().api?.open(id);
            done.done(null, null, () => undefined);
            setTimeout(() => {
              if (screen === done) close();
            }, 5000);
          }
        );
        begin(store, id, problem);
      };
      draw();
    };
    const wait = (): void => {
      const store = host.store;
      const view = store?.view();
      if (store && view?.status === "ready" && view.state && view.state.catalogLoading !== true)
        go(store, view);
      else if (view && view.status !== "ready" && view.status !== "starting") close();
      else setTimeout(wait, 100);
    };
    wait();
  };

  // ---- from now on ----

  const watch = (): void => {
    const store = host.store;
    if (!store) {
      setTimeout(watch, 100);
      return;
    }
    let checked = false;
    const look = (): void => {
      const view = store.view();
      const job = view.jobs[SELF] as StoreView["jobs"][string] | undefined;
      // An update that was begun before this start and is not under way any more never happened.
      if (!checked && view.state) {
        checked = true;
        if (!job && !screen && !view.state.queue.some((item) => item.entryId === SELF)) forget();
      }
      if (job && job.step !== "queued" && !screen) updateSelf(store, false);
    };
    store.subscribe(look);
    look();
    asker.start(store);
  };
  prepare();
  if (!resume()) updateApp();
  window.addEventListener("appcontrol", updateApp);
  setTimeout(watch, 100);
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
