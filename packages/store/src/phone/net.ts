// SPDX-License-Identifier: GPL-3.0-only
// The phone page's calls to the store's phone server (relative URLs: the page is under six digits).

import type { ListedEntry } from "../page/state-types";

export interface PhoneJob {
  entryId: string;
  kind: string;
  state?: "queued" | "running";
  step?: string;
  percent?: number;
}
export interface PhoneTv {
  /** The TV's name, "" while it has none. */
  name: string;
}
export interface PhoneState {
  apps: { entryId: string; status: "installed" | "installing"; version: string }[];
  queue: PhoneJob[];
  /** Entry id to the code of its last job's failure, until its next job. */
  failures: Record<string, string>;
  catalog: { entries: ListedEntry[] } | null;
  /** Entry id to the SHA-256 of its icon, for the apps whose icon the TV keeps. */
  icons: Record<string, string>;
  /** Entry id to the SHA-256 of its screenshots that the TV keeps. */
  screenshots: Record<string, string[]>;
  tv: PhoneTv;
  /** The apps whose install this phone started. */
  mine: string[];
}
export const ended = (job: PhoneJob): boolean =>
  ["done", "failed", "cancelled"].includes(String(job.step));

/** The state after a step that the TV told. A job that ended stands as it was: the state is read. */
export function withStep(state: PhoneState, job: PhoneJob): PhoneState {
  if (ended(job)) return state;
  const queue = state.queue.map((one): PhoneJob =>
    one.entryId === job.entryId
      ? { ...one, state: "running", step: job.step, percent: job.percent }
      : one
  );
  return { ...state, queue };
}

/**
 * Why the TV gives no state: it wants a code, it forgot the phone and its address, too many wrong
 * codes (then for how many seconds), or no answer.
 */
export type Refusal =
  { is: "code" } | { is: "ended" } | { is: "locked"; seconds: number } | { is: "lost" };

const LOST: Refusal = { is: "lost" };
/** The TV is asked again after this long without an answer. */
const PATIENCE_MS = 2500;
/**
 * The TV's service unpacks and signs an app in one go, without a word meanwhile: about 50 ms for
 * each MB of the package on a computer (Node 4.4.3), up to 22 times as long on a TV.
 */
const SILENT_MS_PER_MB = 2000;
const SILENT = ["verify", "pack", "sign", "install"];

/** The size of each app's package, in MB. */
let sizes: Record<string, number> = {};
/** How long the TV may be silent now. */
let silent = PATIENCE_MS;
function follow(job: PhoneJob | undefined): void {
  const works = job !== undefined && SILENT.includes(job.step ?? "");
  silent = PATIENCE_MS + (works ? (sizes[job.entryId] ?? 0) * SILENT_MS_PER_MB : 0);
}

async function call(route: string, body?: object, patience = silent): Promise<Response> {
  const stop = new AbortController();
  const timer = setTimeout(() => {
    stop.abort();
  }, patience);
  try {
    return await fetch(route, {
      signal: stop.signal,
      ...(body
        ? {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body)
          }
        : {})
    });
  } finally {
    clearTimeout(timer);
  }
}

const locked = async (reply: Response): Promise<Refusal> => ({
  is: "locked",
  seconds: Number(((await reply.json()) as { seconds?: number }).seconds) || 60
});

/** "ok" when the TV let the phone in, "bad" for a wrong code. */
export async function pair(code: string): Promise<"ok" | "bad" | Refusal> {
  try {
    const reply = await call("pair", { code });
    if (reply.ok) return "ok";
    if (reply.status === 429) return await locked(reply);
    return reply.status === 404 ? { is: "ended" } : "bad";
  } catch {
    return LOST;
  }
}

export async function loadState(patience?: number): Promise<PhoneState | Refusal> {
  try {
    const reply = await call("state", undefined, patience);
    if (reply.ok) {
      const state = (await reply.json()) as PhoneState;
      sizes = {};
      state.catalog?.entries.forEach((entry) => {
        sizes[entry.id] = entry.artifact.size / 1e6;
      });
      follow(state.queue.find((job) => job.state === "running"));
      return state;
    }
    if (reply.status === 429) return await locked(reply);
    return reply.status === 401 ? { is: "code" } : reply.status === 404 ? { is: "ended" } : LOST;
  } catch {
    return LOST;
  }
}

/** Resolves with the refusal's code, or "" when the TV did it. */
export async function ask(
  route: "install" | "stop" | "search" | "leave",
  body: object = {}
): Promise<string> {
  try {
    const reply = await call(route, body);
    return reply.ok ? "" : (((await reply.json()) as { code?: string }).code ?? "INTERNAL");
  } catch {
    return "NETWORK";
  }
}

/**
 * What the QR put after the #: the pairing code, and from an app page's QR the app's id after a
 * slash (#K7QF/tizentube). The id is only ever compared with the catalog's ids: one that is not
 * an id's shape is dropped, and one the catalog does not list shows the list.
 */
export function readAddress(hash: string): { code: string; app: string | null } {
  const [code, app] = hash.slice(1, 64).split("/");
  return {
    code: code.toUpperCase(),
    app: app && /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(app) ? app : null
  };
}

/** The last word of a stream: "closed" (the store), "forgotten" (this phone), "silent" (no sign of life). */
export type Ending = "closed" | "forgotten" | "silent";

/** Listens to the TV until its stream ends or falls silent; returns how to stop. */
export function listen(on: {
  job: (job: PhoneJob) => void;
  state: () => void;
  tv: (tv: PhoneTv) => void;
  end: (how: Ending) => void;
}): () => void {
  const stream = new EventSource("events");
  let silence = 0;
  const close = (): void => {
    clearTimeout(silence);
    document.removeEventListener("visibilitychange", heard);
    stream.close();
  };
  const end = (how: Ending): void => {
    close();
    on.end(how);
  };
  function heard(): void {
    clearTimeout(silence);
    // (a page in the background gets no time: it is asked when it is seen again)
    if (!document.hidden)
      silence = window.setTimeout(() => {
        end("silent");
      }, silent);
  }
  const hear = (name: string, then: (data: string) => void): void => {
    stream.addEventListener(name, (event) => {
      heard();
      then((event as MessageEvent<string>).data);
    });
  };
  // (what changed between the page's first read and this stream)
  let first = true;
  hear("alive", () => {
    if (first) on.state();
    first = false;
  });
  hear("state", on.state);
  hear("queue", (data) => {
    const job = JSON.parse(data) as PhoneJob;
    follow(job);
    heard();
    on.job(job);
  });
  hear("tv", (data) => {
    on.tv(JSON.parse(data) as PhoneTv);
  });
  hear("closed", () => {
    end("closed");
  });
  hear("forgotten", () => {
    end("forgotten");
  });
  document.addEventListener("visibilitychange", heard);
  heard();
  return close;
}
