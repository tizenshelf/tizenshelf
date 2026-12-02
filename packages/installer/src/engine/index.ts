// The installer's step machine: find, developer-mode, sign-in, install, handoff, done.
// Written for TizenShelf (GPL-3.0).

import { checkDeveloperMode } from "./developer-mode";
import { choose, noAddressMessage, scan } from "./find";
import { handoff } from "./handoff";
import { install } from "./install";
import { adopt, newCertificate, signInBlocked, startIdentity, submitAnswer } from "./sign-in";
import { cleanOld, resume, save } from "./store";
import {
  initialState,
  previousStep,
  type Context,
  type Deps,
  type InstallerState,
  type Secret
} from "./types";

export type Action =
  | { type: "scan" }
  | { type: "choose"; ip: string }
  | { type: "check" }
  | { type: "answer"; text: string }
  | { type: "adopt" }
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

  // While the Developer Mode step is open the check repeats by itself.
  let poller: ReturnType<typeof setInterval> | null = null;
  function keepPolling(): void {
    const wanted = state.step === "developer-mode" && deps.pollMs > 0;
    if (wanted && !poller) {
      poller = setInterval(function () {
        if (!state.busy) void engine.act({ type: "check" });
      }, deps.pollMs);
      // Node's timer must not hold the process open; a browser's timer is a number without unref.
      if (typeof poller === "object" && "unref" in poller) poller.unref();
    } else if (!wanted && poller) {
      clearInterval(poller);
      poller = null;
    }
  }

  const secret: Secret = { identity: null, adoptable: null };
  const context: Context = {
    deps,
    secret,
    state: () => state,
    set: function (patch) {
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
      if (state.busy) return;
      try {
        if (action.type === "scan") await scan(context);
        else if (action.type === "choose") choose(context, action.ip);
        else if (action.type === "check") {
          if (await checkDeveloperMode(context)) await startIdentity(context);
        } else if (action.type === "answer") await submitAnswer(context, action.text);
        else if (action.type === "install") {
          if ((await install(context)) && state.step === "handoff") await handoff(context);
        } else if (action.type === "handoff") await handoff(context);
        else if (action.type === "back") {
          const step = previousStep(state.step);
          if (step) context.set({ step, problem: null, signInUrl: null, notices: [] });
        } else if (action.type === "adopt") adopt(context);
        else if (action.type === "sign-in-blocked") signInBlocked(context);
        else newCertificate(context);
      } catch (error) {
        context.set({
          busy: null,
          problem: {
            code: "FAILED",
            message: error instanceof Error ? error.message : String(error)
          }
        });
      }
    },
    stop: function () {
      listeners.clear();
      if (poller) clearInterval(poller);
      poller = null;
    }
  };
  keepPolling();
  return engine;
}
