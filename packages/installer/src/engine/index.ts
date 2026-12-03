// The installer's step machine: find, developer-mode, sign-in, install, handoff, done.
// Written for TizenShelf (GPL-3.0).

import { checkDeveloperMode } from "./developer-mode";
import { choose, noAddressMessage, scan } from "./find";
import { handoff } from "./handoff";
import { install } from "./install";
import { newCertificate, signInBlocked, startIdentity, submitAnswer } from "./sign-in";
import { cleanOld, resume, save } from "./store";
import {
  initialState,
  previousStep,
  type Context,
  type Deps,
  type InstallerState,
  type Secret
} from "./types";

// The longest wait between background checks, as a multiple of the shortest.
const POLL_BACKOFF = 4;

export type Action =
  | { type: "scan" }
  | { type: "choose"; ip: string }
  | { type: "check" }
  | { type: "answer"; text: string }
  | { type: "sign-in-blocked" }
  | { type: "new-certificate" }
  | { type: "install" }
  | { type: "handoff" }
  | { type: "back" };

export interface Engine {
  state(): InstallerState;
  /** Tells when the state changed; returns the way to stop listening. */
  subscribe(listener: (state: InstallerState) => void): () => void;
  /** Runs an action and resolves when its work is over. Never rejects. */
  act(action: Action): Promise<void>;
  stop(): void;
}

export function createEngine(deps: Deps): Engine {
  let state: InstallerState = initialState(deps.device);
  const listeners = new Set<(state: InstallerState) => void>();
  cleanOld(deps.dir, deps.now().getTime());
  const saved = resume(deps.dir);
  if (saved) {
    // Whatever step it was at, the TV is asked again first: the address of this computer may have
    // changed, and the certificate and the TV's id are read again by the steps that follow.
    const hostIp = deps.hostIpFor(saved.tv.ip);
    state = hostIp
      ? { ...state, step: "developer-mode", tv: saved.tv, hostIp, duid: saved.duid ?? null }
      : {
          ...state,
          problem: { code: "NO_HOST_IP", message: noAddressMessage(state.device) }
        };
  }
  // Only a change of step, TV or address is written; progress ticks are not.
  let written = "";

  // While the Developer Mode step is open the check repeats by itself, in the background: one try,
  // no busy line, never while an action runs, and further apart while the TV keeps refusing.
  let poller: ReturnType<typeof setTimeout> | null = null;
  let pollMs = deps.pollMs;
  let polling: Promise<void> | null = null;
  let acting = 0;
  let stopped = false;
  function keepPolling(): void {
    const wanted = !stopped && state.step === "developer-mode" && deps.pollMs > 0;
    if (!wanted) {
      if (poller) clearTimeout(poller);
      poller = null;
      pollMs = deps.pollMs;
      return;
    }
    if (poller) return;
    poller = setTimeout(function () {
      if (acting) {
        poller = null;
        keepPolling();
        return;
      }
      polling = checkDeveloperMode(context, true)
        .then(function (passed) {
          if (passed) startIdentity(context);
          else pollMs = Math.min(pollMs * 2, deps.pollMs * POLL_BACKOFF);
        })
        .catch(function () {
          pollMs = Math.min(pollMs * 2, deps.pollMs * POLL_BACKOFF);
        })
        .then(function () {
          polling = null;
          poller = null;
          keepPolling();
        });
    }, pollMs);
    // Node's timer must not hold the process open; a browser's timer is a number without unref.
    if (typeof poller === "object" && "unref" in poller) poller.unref();
  }

  const secret: Secret = { identity: null };
  const context: Context = {
    deps,
    secret,
    state: () => state,
    set: function (patch) {
      // What changes nothing is not passed on: the page sees a state only when it differs.
      const keys = Object.keys(patch) as (keyof InstallerState)[];
      if (keys.every((key) => JSON.stringify(state[key]) === JSON.stringify(patch[key]))) return;
      state = { ...state, ...patch };
      const mark = [state.step, state.tv?.ip, state.hostIp, state.duid].join("|");
      if (mark !== written) {
        written = mark;
        save(deps.dir, state);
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
      // One piece of work at a time: a second click while it runs does nothing.
      if (state.busy || acting) return;
      const step = state.step;
      acting += 1;
      try {
        // A check in the background ends first; a click made for a step that has gone does nothing.
        if (polling) await polling;
        if (state.step !== step) return;
        if (action.type === "check" && poller) {
          // Checked by hand: the repeat starts over from its shortest wait.
          clearTimeout(poller);
          poller = null;
          pollMs = deps.pollMs;
        }
        if (action.type === "scan") await scan(context);
        else if (action.type === "choose") choose(context, action.ip);
        else if (action.type === "check") {
          if (await checkDeveloperMode(context)) startIdentity(context);
        } else if (action.type === "answer") await submitAnswer(context, action.text);
        else if (action.type === "install") {
          if ((await install(context)) && state.step === "handoff") await handoff(context);
        } else if (action.type === "handoff") await handoff(context);
        else if (action.type === "back") {
          const step = previousStep(state.step);
          if (step) context.set({ step, problem: null, signInUrl: null, notices: [] });
        } else if (action.type === "sign-in-blocked") signInBlocked(context);
        else newCertificate(context);
      } catch (error) {
        context.set({
          busy: null,
          problem: {
            code: "FAILED",
            message: error instanceof Error ? error.message : String(error)
          }
        });
      } finally {
        acting -= 1;
        keepPolling();
      }
    },
    stop: function () {
      stopped = true;
      listeners.clear();
      if (poller) clearTimeout(poller);
      poller = null;
    }
  };
  keepPolling();
  return engine;
}
