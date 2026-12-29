// SPDX-License-Identifier: GPL-3.0-only
// The installer's step machine: find, developer-mode, sign-in, install, handoff, done.

import { checkDeveloperMode } from "./developer-mode";
import { dropGiven, sayCompared } from "./exchange";
import { choose, chooseAddress, chooseLinked, followTv, NO_ADDRESS, scan } from "./find";
import { handoff } from "./handoff";
import { cancel, install, listed, replace } from "./install";
import { linkedTv } from "./lan";
import { backToRestart, checkLocked, lockedByHand, pointBack, stillAsks } from "./lock";
import { noDialog, pressOnTv, resumeOnTv } from "./remote";
import { mayRepair, showRepair, startRepair } from "./repair";
import {
  newCertificate,
  signInAnew,
  signInBlocked,
  startIdentity,
  submitAnswer,
  waitForLock
} from "./sign-in";
import { cleanOld, forgetIdentity, isRenewal, resume, save } from "./store";
import { checkUpdated, openOnTv, showStore } from "./there";
import {
  initialState,
  previousStep,
  words,
  type Context,
  type Deps,
  type InstallerState,
  type Secret,
  type StepId
} from "./types";

/**
 * How often the background check asks the TV: one REST call on the LAN, and one try of its sdb
 * port. The screen follows a change on the TV within this and the TV's answer.
 */
export const POLL_MS = 1500;
/**
 * The longest a background check may look at the TV, a search for a lost one included: the next one
 * starts then. What follows once the TV lets this device in has its own ends.
 */
const CHECK_LIMIT_MS = 30_000;
/** Where a check of the TV runs: a person who presses something there does not wait for its answer. */
const CHECKED: StepId[] = ["developer-mode", "there", "repair", "warning", "lock"];
/** How often an installer that stays open deletes what is too old (store.ts, cleanOld). */
const CLEAN_MS = 10 * 60 * 1000;

export type Action =
  | { type: "scan" }
  | { type: "choose"; ip: string }
  | { type: "address"; ip: string }
  | { type: "link"; link: string }
  | { type: "check" }
  | { type: "answer"; text: string }
  | { type: "sign-in-blocked" }
  | { type: "new-certificate" }
  | { type: "cancel" }
  | { type: "locked" }
  | { type: "still-asks" }
  | { type: "install" }
  | { type: "replace" }
  | { type: "handoff" }
  | { type: "same" }
  | { type: "not-same" }
  | { type: "open-store" }
  | { type: "set-up-again" }
  | { type: "renew" }
  | { type: "point-back" }
  | { type: "tv-set-up" }
  | { type: "tv-type-address" }
  | { type: "tv-no-dialog" }
  | { type: "wake" }
  | { type: "back" };

export interface Engine {
  state(): InstallerState;
  /** Tells when the state changed; returns the way to stop listening. */
  subscribe(listener: (state: InstallerState) => void): () => void;
  /**
   * Runs an action and resolves when its work is over. Never rejects. A check of the TV gives way at
   * once: the one in the background to every action, one that the person asked for to "back". An action
   * that arrives while other work runs is held and runs after it, if the step is still the one it was
   * sent for; the same action as the one running is a second click and does nothing.
   */
  act(action: Action): Promise<void>;
  stop(): void;
}

/** Where a start goes on from what the last run saved. */
function restored(deps: Deps): InstallerState {
  const state = initialState(deps.device);
  const saved = resume(deps.dir);
  if (!saved) return state;
  // Whatever step it was at, the TV is asked again first: the address of this computer may have
  // changed, and the certificate and the TV's id are read again by the steps that follow.
  const hostIp = deps.hostIpFor(saved.tv.ip);
  // Nothing was done on that TV yet: the search finds it, and asks it again.
  if (saved.step === "find" || saved.step === "there" || saved.step === "repair") return state;
  const repair = saved.repair ?? null;
  // The store is on the TV and has its certificate: only Developer Mode is left, and it needs no address here.
  if (saved.step === "lock") {
    const identity = saved.renewal ? { validUntil: null, renewal: true } : null;
    return {
      ...state,
      step: "lock",
      tv: saved.tv,
      hostIp,
      duid: saved.duid ?? null,
      identity,
      repair
    };
  }
  if (hostIp) {
    return {
      ...state,
      step: "developer-mode",
      tv: saved.tv,
      hostIp,
      duid: saved.duid ?? null,
      repair
    };
  }
  return { ...state, problem: NO_ADDRESS };
}

/** The last step's check, and a look for the TV at another address when it stays silent. */
async function lockCheck(context: Context, quiet: boolean): Promise<void> {
  const { tv } = context.state();
  // Off the network, the TV's silence says nothing about the TV: the person is told that instead.
  if (tv && !context.deps.hostIpFor(tv.ip)) {
    context.set({ busy: null, problem: NO_ADDRESS });
    return;
  }
  await checkLocked(context, quiet);
  if (context.state().step === "lock") await followTv(context, !context.secret.boot?.silent);
}

/** The check by hand: of the lock on its step, else of Developer Mode, then the sign-in starts. */
async function checkNow(context: Context): Promise<void> {
  const { step, locked } = context.state();
  if (step === "lock") await lockCheck(context, false);
  // The TV answered already: only the kept key waits.
  else if (step === "sign-in" && locked) await startIdentity(context, true);
  else if (await checkDeveloperMode(context)) await startIdentity(context);
}

/** A TV that trusts this device already goes on at once, without the steps of Developer Mode. */
async function checkChosen(context: Context): Promise<void> {
  if (context.state().step !== "developer-mode") return;
  try {
    await checkNow(context);
  } finally {
    context.set({ firstCheck: false });
  }
}

/** An install that went through goes on to the handoff, when that is the step now. */
async function thenHandoff(context: Context, installed: Promise<boolean>): Promise<void> {
  if ((await installed) && context.state().step === "handoff") await handoff(context);
}

/** Gives the certificate again. A TizenShelf that the TV does not have any more is installed again first. */
async function handoffAgain(context: Context): Promise<void> {
  const { tv, step } = context.state();
  const { identity } = context.secret;
  if (step === "handoff" && tv && identity && !isRenewal(identity)) {
    context.set({ busy: words("handoff_sending"), problem: null });
    if ((await listed(context, tv.ip)) === false) {
      context.set({ step: "install" });
      await thenHandoff(context, install(context));
      return;
    }
  }
  await handoff(context);
}

/**
 * Back on the page of the TizenShelf that is there. A TV that let this device in (its duid is known)
 * takes installs from it, and so none from TizenShelf until the set-up is finished.
 */
function backToStore(context: Context, version: string): void {
  const refused = !!context.state().duid;
  showStore(context, version);
  context.set({ refused });
}

function goBack(context: Context): void {
  if (context.state().step === "done") {
    backToRestart(context);
    return;
  }
  const { store, problem, keyWaits } = context.state();
  if (context.state().step === "sign-in" && keyWaits) {
    waitForLock(context, "first");
    return;
  }
  // No to the removal: back to what the TV has, not to the steps before the install.
  if (store && problem?.code === "INSTALL_REFUSED_AUTHOR") {
    backToStore(context, store.version);
    return;
  }
  const step = previousStep(context.state().step, !!store);
  if (!step) return;
  if (step === "repair") {
    showRepair(context);
    return;
  }
  // Back from the page before the choice: what the TV said of it stays.
  if (step === "there" && store && context.state().step !== "repair") {
    backToStore(context, store.version);
    return;
  }
  context.set({
    step,
    problem: null,
    signInUrl: null,
    notices: [],
    paused: step === "developer-mode"
  });
}

/** Towards installing TizenShelf again: the page that says what it does, then the steps, or the sign-in. */
async function setUpAgain(context: Context): Promise<void> {
  const { step } = context.state();
  if (step === "there") showRepair(context);
  else if (step === "repair") await repairWith(context, "install");
  else if (step === "warning") signInAnew(context);
}

async function repairWith(context: Context, repair: "install" | "renew"): Promise<void> {
  if (!mayRepair(context.state())) return;
  startRepair(context, repair);
  await checkChosen(context);
}

/** The actions that wait for their turn; the others are answered at once (act). */
type Queued = Exclude<
  Action,
  {
    type:
      | "cancel"
      | "same"
      | "not-same"
      | "open-store"
      | "tv-set-up"
      | "tv-type-address"
      | "tv-no-dialog"
      | "wake";
  }
>;

async function perform(context: Context, action: Queued): Promise<void> {
  switch (action.type) {
    case "scan":
      await scan(context);
      return;
    case "choose":
      await choose(context, action.ip);
      await checkChosen(context);
      return;
    case "address":
      await chooseAddress(context, action.ip);
      await checkChosen(context);
      return;
    case "link":
      await chooseLinked(context, linkedTv(action.link) ?? "");
      return;
    case "check":
      await checkNow(context);
      return;
    case "locked":
      await lockedByHand(context);
      return;
    case "still-asks":
      stillAsks(context);
      return;
    case "answer":
      await submitAnswer(context, action.text);
      return;
    case "install":
      await thenHandoff(context, install(context));
      return;
    case "replace":
      await thenHandoff(context, replace(context));
      return;
    case "handoff":
      await handoffAgain(context);
      return;
    case "set-up-again":
      await setUpAgain(context);
      return;
    case "renew":
      await repairWith(context, "renew");
      return;
    case "point-back":
      pointBack(context);
      return;
    case "back":
      goBack(context);
      return;
    case "sign-in-blocked":
      signInBlocked(context);
      return;
    case "new-certificate":
      await newCertificate(context);
  }
}

function showFailure(context: Context, error: unknown): void {
  context.set({
    busy: null,
    problem: {
      code: "FAILED",
      words: words("fail_unforeseen", error instanceof Error ? error.message : String(error))
    }
  });
}

/** Node's timer must not hold the process open; a browser's timer is a number without unref. */
function letGo(timer: ReturnType<typeof setTimeout>): void {
  if (typeof timer === "object" && "unref" in timer) timer.unref();
}

/** sdbd serves one session at a time: a check that was given up ends its own before the next one asks. */
function oneAtATime(deps: Deps): Deps["sdbShell"] {
  let last: Promise<unknown> = Promise.resolve();
  return function (command, options) {
    const answer = last.then(() => deps.sdbShell(command, options));
    last = answer.catch(() => undefined);
    return answer;
  };
}

export function createEngine(given: Deps): Engine {
  const deps: Deps = { ...given, sdbShell: oneAtATime(given) };
  const listeners = new Set<(state: InstallerState) => void>();
  const clean = (): void => {
    cleanOld(deps.dir, deps.now().getTime());
  };
  dropGiven(deps);
  clean();
  const cleaner = setInterval(clean, CLEAN_MS);
  letGo(cleaner);
  let state = restored(deps);
  // Only a change of step, TV or address is written; progress ticks are not.
  let written = "";

  /** One piece of work at a time: an action, or (`type` null) the check that repeats in the background. */
  interface Work {
    type: Action["type"] | null;
    givenUp: boolean;
    done: Promise<void>;
  }
  let current: Work | null = null;
  let held: { action: Queued; step: StepId } | null = null;
  let poller: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;

  /**
   * Runs `perform` as the current work. Once it was given up, the first thing that it does with the
   * state throws, so a late answer of the TV changes nothing.
   */
  function start(type: Work["type"], perform: (context: Context) => Promise<void>): Work {
    const work: Work = { type, givenUp: false, done: Promise.resolve() };
    const still = (): Context => {
      if (work.givenUp) throw new Error("given up");
      return context;
    };
    current = work;
    if (poller) clearTimeout(poller);
    poller = null;
    work.done = perform({
      deps: context.deps,
      get secret() {
        return still().secret;
      },
      state: () => still().state(),
      set: (patch) => {
        still().set(patch);
      }
    })
      .catch((error: unknown) => {
        if (!work.givenUp && type) showFailure(context, error);
      })
      .finally(() => {
        if (!work.givenUp) end();
      });
    return work;
  }

  /** The work is over: the next check waits its time, and the action that was held runs. */
  function end(): void {
    current = null;
    keepPolling();
    const next = held;
    held = null;
    if (next?.step === state.step && !stopped) void engine.act(next.action);
  }

  function giveUp(work: Work): void {
    work.givenUp = true;
    current = null;
    context.set({ busy: null, firstCheck: false });
  }

  // While the Developer Mode step is open the check repeats by itself, in the background: one try,
  // no busy line, never while an action runs.
  async function quietCheck(context: Context, looked: () => void): Promise<void> {
    if (state.step === "lock") await lockCheck(context, true);
    else if (state.step === "there") await checkUpdated(context);
    else if (await checkDeveloperMode(context, true)) {
      looked();
      await startIdentity(context);
    }
  }
  function runPoll(): void {
    const work = start(null, (own) =>
      quietCheck(own, () => {
        clearTimeout(limit);
      })
    );
    const limit = setTimeout(() => {
      if (current !== work || !CHECKED.includes(state.step)) return;
      giveUp(work);
      keepPolling();
    }, CHECK_LIMIT_MS);
    letGo(limit);
    void work.done.then(() => {
      clearTimeout(limit);
    });
  }
  function keepPolling(): void {
    if (current) return;
    const wanted =
      !stopped &&
      (state.step === "lock" ||
        (state.step === "there" && state.opening === "open") ||
        (state.step === "developer-mode" && !state.paused)) &&
      deps.pollMs > 0;
    if (!wanted) {
      if (poller) clearTimeout(poller);
      poller = null;
      return;
    }
    if (poller) return;
    poller = setTimeout(runPoll, deps.pollMs);
    letGo(poller);
  }

  const secret: Secret = { identity: null, ...(state.duid ? { duid: state.duid } : {}) };
  const context: Context = {
    deps,
    secret,
    state: () => state,
    set: function (patch) {
      // What changes nothing is not passed on: the page sees a state only when it differs.
      const keys = Object.keys(patch) as (keyof InstallerState)[];
      if (keys.every((key) => JSON.stringify(state[key]) === JSON.stringify(patch[key]))) return;
      // What the keys on the TV did belongs to the step they were sent on.
      const remote =
        patch.step && patch.step !== state.step
          ? { remote: null, remoteFor: null, remoteStop: null, typed: null }
          : {};
      state = { ...state, ...remote, ...patch };
      const mark = [state.step, state.tv?.ip, state.hostIp, state.duid].join("|");
      if (mark !== written) {
        written = mark;
        save(deps.dir, state);
        if (state.step === "done" && state.tv) forgetIdentity(deps.dir, state.tv.ip);
      }
      keepPolling();
      for (const listener of listeners) listener(state);
    }
  };

  const engine: Engine = {
    state: () => state,
    subscribe: function (listener) {
      listeners.add(listener);
      return function () {
        listeners.delete(listener);
      };
    },
    act: async function (action) {
      // Not queued: it is for the work that runs now.
      if (action.type === "cancel") {
        cancel(context);
        return;
      }
      if (sayCompared(context, action)) return;
      // The page is in front again after a time away, where its timers were slowed or stopped: the
      // check that is waiting for its turn runs now, and a set-up cut meanwhile starts again.
      if (action.type === "wake") {
        if (poller) runPoll();
        await resumeOnTv(context);
        return;
      }
      // Nor are these: a button that reaches the TV answers the moment it is pressed.
      if (action.type === "open-store") {
        await openOnTv(context);
        return;
      }
      if (action.type === "tv-no-dialog") {
        noDialog(context);
        return;
      }
      if (action.type === "tv-set-up" || action.type === "tv-type-address") {
        await pressOnTv(context, action.type === "tv-set-up" ? "set-up" : "type");
        return;
      }
      // A link comes from outside: a bad one does nothing, nor does a good one on a step of an install
      // or while work runs. On the search it waits for its turn like the choice of a TV.
      if (action.type === "link") {
        const free =
          state.step === "find" || (!current?.type && ["there", "done"].includes(state.step));
        if (!linkedTv(action.link) || !free) return;
      }
      if (current && CHECKED.includes(state.step) && (!current.type || action.type === "back"))
        giveUp(current);
      // What the screen asks for while other work runs is not lost: a screen that starts the install by
      // itself as the step opens may ask while the check before it ends.
      if (current) {
        if (action.type !== current.type) held = { action, step: state.step };
        return;
      }
      // Anything the person does after a back is them going on: the background check may resume.
      if (state.paused && action.type !== "back") context.set({ paused: false });
      await start(action.type, (own) => perform(own, action)).done;
    },
    stop: function () {
      stopped = true;
      listeners.clear();
      clearInterval(cleaner);
      if (poller) clearTimeout(poller);
      poller = null;
    }
  };
  keepPolling();
  return engine;
}
