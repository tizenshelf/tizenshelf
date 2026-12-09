// SPDX-License-Identifier: GPL-3.0-only
// The store's own card: when the store opens, it asks about the updates that wait (the service says
// which, asks.ts). One card an opening, on Home, and none once the person has moved on.

import { showCard, type Keys } from "@tizenshelf/runtime/build/page/card";
import { isRightToLeft, say, wordsFor } from "@tizenshelf/runtime/build/page/words";
import { BASE } from "../page/address";
import type { Store } from "../page/state";
import { SELF, type Host } from "../page/updater-host";

const NAMES = 4;
// A store that comes back to the front may come back for an app's offer: that is known by then.
const BACK_MS = 500;
const WAIT_MS = 200;
// How long the card takes to leave (card.ts).
const GONE_MS = 400;

export interface Asker {
  start(store: Store): void;
  /** No card this time. */
  skip(): void;
}

// Nothing of the page hears a key while the card has them.
function pageKeys(): Keys {
  const names = ["keydown", "keypress", "keyup"];
  let to: ((event: KeyboardEvent) => void) | null = null;
  const listener = (event: Event): void => {
    if (to) to(event as KeyboardEvent);
  };
  return {
    pressed: () => false,
    hold: (by) => {
      to = by;
      names.forEach((name) => {
        window.addEventListener(name, listener, true);
      });
    },
    free: () => {
      names.forEach((name) => {
        window.removeEventListener(name, listener, true);
      });
    }
  };
}

// The page steps back, so that only the card's button looks focused. Returns what brings it back
// (at once: under something that hides it anyway).
function dim(): (atOnce?: boolean) => void {
  const veil = document.createElement("div");
  veil.style.cssText =
    "position:fixed;left:0;top:0;width:100%;height:100%;z-index:98;background:#000;opacity:0;transition:opacity 260ms";
  document.body.appendChild(veil);
  veil.getBoundingClientRect();
  veil.style.opacity = ".65";
  return (atOnce) => {
    if (atOnce) {
      document.body.removeChild(veil);
      return;
    }
    veil.style.opacity = "0";
    setTimeout(() => {
      document.body.removeChild(veil);
    }, 300);
  };
}

export function createAsker(options: {
  host: Host;
  words: Record<string, string>;
  /** Whether no update screen is up. */
  free(): boolean;
  /** The card asks about the store's own update alone. */
  asking(): void;
  /** Update now for the store itself, once the card has gone: `veil` takes the card's veil away. */
  updateSelf(veil: () => void): void;
  /** Later for the store itself. */
  later(): void;
}): Asker {
  // No card from now on, until the store opens anew; `skipped`: this opening is an app's offer's.
  let over = false;
  let skipped = false;
  let up = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  // The card up: the apps it asks about, and what takes it away.
  let asking: { ids: string[]; away: () => void } | null = null;

  const look = (store: Store): void => {
    const view = store.view();
    const state = view.state;
    const api = view.api;
    const router = options.host.router;
    // An update started elsewhere (from a phone) answers the card: it goes.
    if (up && asking) {
      const card = asking;
      const started = (id: string): boolean =>
        id in view.jobs || (state?.queue ?? []).some((job) => job.entryId === id);
      if (!options.free() || card.ids.some(started)) card.away();
      return;
    }
    const waiting = state ? state.apps.filter((app) => app.ask) : [];
    if (over || up || !state || !api || !router || waiting.length === 0) return;
    if (
      !options.free() ||
      document.hidden ||
      view.away ||
      state.catalogLoading === true ||
      router.current().name !== "home" ||
      !document.querySelector("#root .os-scr")
    ) {
      // Home is on its way.
      if (timer === null)
        timer = setTimeout(() => {
          timer = null;
          look(store);
        }, WAIT_MS);
      return;
    }
    const urgent = waiting.find((app) => app.ask?.why);
    // The store's own update comes last: it ends the store.
    const about = (urgent ? [urgent] : waiting).sort(
      (a, b) => Number(a.entryId === SELF) - Number(b.entryId === SELF)
    );
    over = true;
    up = true;

    const tag = document.documentElement.lang || "en";
    const w = wordsFor(options.words, tag);
    const nameOf = (id: string): string =>
      id === SELF
        ? "TizenShelf"
        : (state.catalog?.entries.find((entry) => entry.id === id)?.name ?? id);
    const first = about[0];
    const id = first.entryId;
    const single = about.length === 1;
    const name = nameOf(id);
    const version = (first.updateVersion ?? "").replace(/^v(?=\d)/, "");
    const kept = single && id !== SELF ? state.icons?.[id] : "";
    const names = about.slice(0, NAMES).map((app) => nameOf(app.entryId));
    const undim = dim();
    const away = showCard({
      base: "runtime/",
      icon: kept ? BASE + "/icon/" + kept : "icon.png",
      title: urgent
        ? say(w, "ask.urgent", name)
        : single
          ? say(w, "app.ready", name + " " + version)
          : say(w, "ask.several", String(about.length)),
      // (the reason is English, and is set apart from a sentence's direction)
      text: urgent
        ? "⁨" + (urgent.ask?.why ?? "") + "⁩"
        : !single
          ? names.join(", ") + (about.length > NAMES ? "…" : "")
          : id === SELF
            ? say(w, "offer.text", name)
            : say(w, "ask.later"),
      now: say(w, single ? "offer.now" : "ask.all"),
      later: say(w, "offer.later"),
      rightToLeft: isRightToLeft(tag),
      urgent: urgent !== undefined,
      keys: pageKeys(),
      done: (now, shown) => {
        up = false;
        asking = null;
        // A card nobody saw asked nothing: the next opening asks again.
        if (!shown) {
          undim();
          return;
        }
        if (single && id === SELF) {
          if (now) {
            // One move at a time: the card leaves; then the update's screen comes over the page
            // and the veil, which goes under it.
            void api.asked(id);
            setTimeout(() => {
              options.updateSelf(() => {
                undim(true);
              });
            }, GONE_MS);
            return;
          }
          options.later();
        }
        undim();
        // One after the other, so they are done in this order.
        void about.reduce(
          (before, app) =>
            before
              .then(() => api.asked(app.entryId))
              .then(() => (now ? api.update(app.entryId) : undefined)),
          Promise.resolve()
        );
        // Where an update shows how far it is; the store's own covers the page by itself.
        if (now && single && id !== SELF) router.push("app", { id: id });
        else if (now && !single) router.push("my-apps");
      }
    });
    asking = { ids: about.map((app) => app.entryId), away: away };
    if (single && id === SELF) options.asking();
  };

  return {
    start: (store) => {
      if (options.host.moved) over = true;
      store.subscribe(() => {
        look(store);
      });
      window.addEventListener(
        "keydown",
        () => {
          if (options.free() && !up && document.querySelector("#root .os-scr")) over = true;
        },
        true
      );
      document.addEventListener("visibilitychange", () => {
        if (document.hidden) return;
        over = true;
        skipped = false;
        setTimeout(() => {
          over = skipped;
          look(store);
        }, BACK_MS);
      });
      look(store);
    },
    skip: () => {
      over = true;
      skipped = true;
    }
  };
}
