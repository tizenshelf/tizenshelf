// SPDX-License-Identifier: GPL-3.0-only
// The service's answer for Testing, read once and again when the service says that it changed, and
// what the page itself remembers of it: which apps the person has seen, and which tried apps the
// store took over.

import { useEffect, useState } from "preact/hooks";
import { prefetchArt } from "./art";
import { BASE, type StoreState, type TestingState } from "./api";
import { iconState, setTestSources } from "./kit";
import { sharedStore, type Store, type StoreView } from "./state";
import { GRID } from "./home-tiles";
import { appsOf, choicesOf, listsOf, type Adopted, type Lists, type Seen } from "./testing-model";

function read<T>(key: string, none: T): T {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? "null") as T | null) ?? none;
  } catch {
    return none;
  }
}
function keep(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // no storage (tests, a full disk): the next start asks again
  }
}

// ---- what is new ----

const SEEN = "tizenshelf.testingSeen";
/** As the last visit left it: what is new stays new for as long as the store is open. */
let seen: Seen | undefined;
const seenBefore = (): Seen => (seen === undefined ? (seen = read<Seen>(SEEN, null)) : seen);

/** Apps came that the person has not seen: the dot in the bar. */
export const newWaits = (state: StoreState): boolean => {
  const before = seenBefore();
  return (state.pulls ?? []).some((p) => before === null || p.number > before);
};

// ---- tried apps that the store took over ----

const TRIALS = "tizenshelf.trials";
interface Trials {
  /** A tried app's id to its id in the store, and when it was approved ("" not known). */
  known: Record<string, { id: string; at: string }>;
  adopted: Adopted;
}
let trials: Trials | undefined;
let compared: StoreState | undefined;

/** Compares the apps on the TV with those of the last time: the service only says it as it happens. */
export function adoptedNow(state: StoreState): Adopted {
  if (trials && compared === state) return trials.adopted;
  compared = state;
  const was = trials ?? read<Trials>(TRIALS, { known: {}, adopted: {} });
  const next: Trials = { known: {}, adopted: {} };
  const has = (id: string): boolean => state.apps.some((a) => a.entryId === id);
  state.apps.forEach((a) => {
    if (a.trial?.pull !== undefined)
      next.known[a.entryId] = { id: a.trial.id, at: a.trial.answer?.at ?? "" };
    else if (!a.dev && a.entryId in was.adopted) next.adopted[a.entryId] = was.adopted[a.entryId];
  });
  Object.keys(was.known).forEach((id) => {
    const own = was.known[id];
    if (!has(id) && state.apps.some((a) => a.entryId === own.id && !a.dev))
      next.adopted[own.id] = own.at;
  });
  if (JSON.stringify(next) !== JSON.stringify(was)) keep(TRIALS, next);
  trials = next;
  return next.adopted;
}

// ---- the answer ----

/** The app whose page is open in Testing ("" for none): what ends there needs no box (result-box). */
export const openPage = { id: "" };

/** How long a picture that the list names is waited for: then the app has its letters. */
const PICTURE_MS = 15000;
/** Two reads are at least this far apart: a log's lines come many at a time. */
const GAP_MS = 400;

let of: Store | null = null;
let value: TestingState | null = null;
let told = -1;
let first = 0;
let last = 0;
let reading = false;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners: (() => void)[] = [];
const tell = (): void => {
  listeners.slice().forEach((f) => {
    f();
  });
};

function pictures(): void {
  const map: Record<string, string> = {};
  const waiting: Record<string, boolean> = {};
  const late = Date.now() - first > PICTURE_MS;
  const kept: Record<string, true> = {};
  value?.pictures.forEach((sha) => {
    kept[sha] = true;
  });
  value?.rows.forEach((row) => {
    if (row.picture === null) return;
    if (row.picture in kept) map[row.entryId] = BASE + "/icon/" + row.picture;
    else if (!late) waiting[row.entryId] = true;
  });
  setTestSources(map, waiting);
  // (once more when the wait is over)
  if (Object.keys(waiting).length > 0)
    setTimeout(
      () => {
        pictures();
        tell();
      },
      first + PICTURE_MS + 50 - Date.now()
    );
}

/**
 * What each choice shows first, drawn while nothing else happens: its large tile and its first row
 * are there as Testing opens, and as the focus goes along the choices.
 */
function drawAhead(state: StoreState, answer: TestingState): void {
  const all = listsNow(state);
  choicesOf(all, answer).forEach((choice) => {
    const row = appsOf(all, choice)
      .slice(0, GRID.cols)
      .filter((a) => iconState(a.id) !== "wait")
      .map((a) => a.entry);
    prefetchArt(row, "card");
    prefetchArt(row.slice(0, 1), "tile");
  });
}

function ask(): void {
  const view = sharedStore().view();
  const now = view.testingTold ?? 0;
  if (!view.api || reading || timer !== undefined || told === now) return;
  const wait = last + GAP_MS - Date.now();
  if (wait > 0) {
    timer = setTimeout(() => {
      timer = undefined;
      ask();
    }, wait);
    return;
  }
  reading = true;
  told = now;
  const mine = of;
  view.api.testing().then(
    (answer) => {
      reading = false;
      last = Date.now();
      // (to be read is one task, to be drawn the next)
      setTimeout(() => {
        if (mine !== of) return;
        if (value === null || value.rows.length === 0) first = last;
        value = answer;
        pictures();
        tell();
        const state = sharedStore().view().state;
        if (state) drawAhead(state, answer);
        ask();
      }, 0);
    },
    () => {
      // the service is away: the store asks for its state until it is back, and this with it
      reading = false;
      last = Date.now();
      told = -1;
    }
  );
}

// worked out once for what they come from: a screen draws many times over the same answer
let from: unknown[] = [];
let lists: Lists = { waiting: [], here: [], mine: [] };
function listsNow(state: StoreState): Lists {
  const now = [state, value, seenBefore(), adoptedNow(state)];
  if (now.some((v, i) => v !== from[i])) {
    from = now;
    lists = listsOf(state, value, seenBefore(), adoptedNow(state), Date.now());
  }
  return lists;
}

export interface Testing {
  answer: TestingState | null;
  lists: Lists;
}

/** What is remembered here belongs to one store (the tests make many). */
function forStore(): void {
  if (of === sharedStore()) return;
  of = sharedStore();
  value = null;
  told = -1;
  last = 0;
  reading = false;
  seen = undefined;
  trials = undefined;
  from = [];
}

/** The start comes first: this long after it, the list is read for when Testing opens. */
const AHEAD_MS = 3000;
export function useTestingAhead(on: boolean): void {
  useEffect(() => {
    if (!on) return;
    const timer = setTimeout(() => {
      forStore();
      ask();
    }, AHEAD_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [on]);
}

/** Testing as it is now; draws again as it changes. */
export function useTesting(view: StoreView): Testing {
  const [, again] = useState(0);
  forStore();
  useEffect(() => {
    const draw = (): void => {
      again((n) => n + 1);
    };
    listeners.push(draw);
    return () => {
      listeners.splice(listeners.indexOf(draw), 1);
    };
  }, []);
  useEffect(ask, [view.testingTold, view.api, view.state]);
  // (what is new now is not at the next start)
  const top = (value?.rows ?? []).reduce((n, r) => Math.max(n, r.pull), 0);
  useEffect(() => {
    if (top > (seenBefore() ?? 0)) keep(SEEN, top);
  }, [top]);
  const state = view.state;
  return { answer: value, lists: state ? listsNow(state) : lists };
}
