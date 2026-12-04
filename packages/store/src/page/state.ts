// The store state the screens read: `useStore()`.
//
//   const { status, state, api, jobs } = useStore();
//
// `status` is "starting" until the service answers, then "ready" (never back: a restarting service
// is retried by the event stream, the last snapshot stays on screen). On the way it can be
// "impostor", "port" (another program holds the service's port) or "silent" (no answer for 30 s);
// `retry()` goes back to "starting" and asks the service again. `state` is the /state
// snapshot, refreshed on every event (debounced 150 ms); `jobs` maps entryId to the live queue
// step ({ step, percent }) from "queue" events so progress bars move without a refetch; `api` runs
// actions (install, update, undo...), each followed by a refresh.
// Written for TizenShelf (GPL-3.0).

import { useEffect, useState } from "preact/hooks";
import { wireExtras } from "./components/settings-extras";
import {
  BASE,
  browserIo,
  connect,
  type Api,
  type ConnectStatus,
  type Io,
  type StoreEvent,
  type StoreState
} from "./api";
import { iconAddresses } from "./entry-info";
import { setIconSources } from "./kit";

export interface LiveJob {
  kind: string;
  step: string;
  percent?: number;
}
export interface StoreView {
  status: ConnectStatus | "ready";
  state: StoreState | null;
  jobs: Record<string, LiveJob>;
  /** Null until ready. */
  api: Api | null;
  /** The error code of the last failed action, shown for a few seconds; "" when none. */
  notice?: string;
  /** Entry id to the code its last job failed with, until another job for it starts. */
  failed?: Record<string, string>;
}

export interface Store {
  view(): StoreView;
  subscribe(listener: () => void): () => void;
  start(): void;
  stop(): void;
  /** After a problem screen's OK: the wait, and the service, start over. */
  retry(): void;
}

const READS: (keyof Api)[] = ["state", "events", "health", "tizenbrew"];

export function createStore(io: Io): Store {
  let view: StoreView = { status: "starting", state: null, jobs: {}, api: null };
  const listeners: (() => void)[] = [];
  let unsubscribe: (() => void) | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  let noticeTimer: ReturnType<typeof setTimeout> | null = null;
  let poll: ReturnType<typeof setInterval> | null = null;
  let again = (): void => {
    // Nothing to start over before connect() first waits.
  };
  const set = (patch: Partial<StoreView>): void => {
    view = { ...view, ...patch };
    if (patch.state) setIconSources(iconAddresses(BASE + "/icon/", patch.state.icons));
    listeners.slice().forEach((listener) => {
      listener();
    });
  };
  const refresh = (api: Api): void => {
    if (timer !== null) return;
    timer = setTimeout(() => {
      timer = null;
      api.state().then(
        (state) => {
          if (!stopped) set({ state: state });
        },
        () => {
          // Service restarting: keep the last snapshot; the event stream reconnects and refreshes.
        }
      );
    }, 150);
  };
  const onEvent = (api: Api, event: StoreEvent): void => {
    if (event.type === "queue") {
      const data = event.data as {
        entryId: string;
        kind: string;
        step: string;
        percent?: number;
        code?: string;
      };
      const jobs = { ...view.jobs };
      const failed = { ...view.failed };
      if (data.step === "done" || data.step === "failed") delete jobs[data.entryId];
      else jobs[data.entryId] = { kind: data.kind, step: data.step, percent: data.percent };
      if (data.step === "failed") failed[data.entryId] = data.code ?? "INSTALL_FAILED";
      else delete failed[data.entryId];
      set({ jobs: jobs, failed: failed });
    }
    refresh(api);
  };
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
        async (api) => {
          if (stopped) return;
          const state = await api.state().catch(() => null);
          // Actions refresh right after they return, so the screen shows their result.
          const wrapped: Api = { ...api };
          const keys = Object.keys(api) as (keyof Api)[];
          keys.forEach((key) => {
            if (READS.includes(key)) return;
            const original = api[key] as (...args: unknown[]) => Promise<unknown>;
            (wrapped as unknown as Record<string, unknown>)[key] = (
              ...args: unknown[]
            ): Promise<unknown> =>
              original(...args).then(
                (result) => {
                  refresh(api);
                  return result;
                },
                (error: unknown) => {
                  refresh(api);
                  set({ notice: (error as { code?: string }).code ?? "FAILED" });
                  if (noticeTimer !== null) clearTimeout(noticeTimer);
                  noticeTimer = setTimeout(() => {
                    set({ notice: "" });
                  }, 6000);
                }
              );
          });
          unsubscribe = api.events((event) => {
            onEvent(api, event);
          });
          wireExtras(wrapped);
          set({ status: "ready", state: state, api: wrapped });
          // The pairing code rotates without an event, and a failed first /state is retried here.
          poll = setInterval(() => {
            refresh(api);
          }, 30000);
          // Node (tests) must not wait for it; browsers have no unref.
          (poll as unknown as { unref?: () => void }).unref?.();
        },
        () => {
          // stopped while waiting for the service
        }
      );
    },
    retry: function () {
      if (view.status === "ready") return;
      again();
      set({ status: "starting" });
    },
    stop: function () {
      stopped = true;
      if (unsubscribe) unsubscribe();
      if (timer !== null) clearTimeout(timer);
      if (noticeTimer !== null) clearTimeout(noticeTimer);
      if (poll !== null) clearInterval(poll);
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

export function useStore(store: Store = sharedStore()): StoreView {
  const [view, setView] = useState(store.view());
  useEffect(() => {
    setView(store.view());
    return store.subscribe(() => {
      setView(store.view());
    });
  }, [store]);
  return view;
}
