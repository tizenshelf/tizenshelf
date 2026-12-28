// SPDX-License-Identifier: GPL-3.0-only
// The page's connection to the store service on http://127.0.0.1:2790.
//
// `connect()` never rejects and never reloads the page: it reads the token the service writes to
// wgt-private/token (10 tries, 300 ms apart), asks Tizen to start the service when it does not
// answer, and keeps trying with a growing pause (capped at 2 s) until /state answers. `onStatus`
// reports "starting" while it waits so the shell can show "Starting TizenShelf...", "port" while
// the service says another program holds its port (wgt-private/port-problem.json, rewritten on
// each of its retries), and "silent" once nothing has answered for 30 s; it keeps trying after
// either, and its `retry` starts the wait (and the service) over.
// The `Io` seam holds every browser/Tizen call so tests run against a fake service.

import { BASE, freshNonce, serviceId } from "./address";
import { hmacSha256Hex } from "./hmac";
import { hostWindow, type Hello } from "./updater-host";
import type {
  HealthRow,
  Policy,
  SettingsView,
  Showing,
  StoreState,
  TestingState,
  TvAnswer
} from "./state-types";

export { BASE };
export type * from "./state-types";
const TOKEN_TRIES = 10;
const TOKEN_PAUSE_MS = 300;
const MAX_PAUSE_MS = 2000;
// Cold start: poll fast while the service boots (~5 s on the TV), then back off. The TV is asked for
// it more than once: Tizen 6.0 lost 3 of 18 requests (its emulator), and started nothing.
const FAST_POLL_MS = 100;
const FAST_WINDOW_MS = 20000;
const SLOW_POLL_MS = 2000;
const ASK_FAST_MS = 3000;
const ASK_SLOW_MS = 8000;
// A cold start answers in 5-8 s on the TV: after this the page says so instead of waiting silently.
const GIVE_UP_MS = 30000;
// The service rewrites its port note on every retry (30 s); an older note is from an earlier run.
const PORT_NOTE_MS = 90000;
/** A request with no answer by then fails: a program that holds the port and never answers (it
 * takes the connection and says nothing) would otherwise keep the page waiting on the first
 * /whoami forever, with nothing on screen to say why. */
const REQUEST_MS = 8000;
/** The most that one look at the service counts as waiting: a TV suspends the page behind another
 * app, and that time is no wait. */
const LOOK_MS = REQUEST_MS + SLOW_POLL_MS;

export type ConnectStatus = "starting" | "impostor" | "port" | "silent";

/**
 * A server-sent event: "queue" carries a job step, "catalog" and "notice" are small summaries,
 * "preview" names a preview that arrived (`open`: from a computer, so the page shows it),
 * "testing" says that Api.testing() has something new, "phone" that somebody types on a phone
 * (`search`), or that one opened or left the page, "tv" carries StoreState.tv.
 */
export interface StoreEvent {
  type: "queue" | "catalog" | "notice" | "preview" | "testing" | "phone" | "tv" | "handoff";
  data: unknown;
}
/** A refusal from the service: its error code and HTTP status (0 when no service answered). */
export interface ApiError extends Error {
  code: string;
  status: number;
  /** What the words for the code need, such as the Tizen version that an app wants. */
  args?: Record<string, string>;
}
// Not a subclass of Error: lowered to ES5, a subclass's instances are plain Errors and fail instanceof.
function apiError(code: string, message: string, status: number): ApiError {
  const error = new Error(message) as ApiError;
  error.code = code;
  error.status = status;
  return error;
}

/** Everything that touches the browser or Tizen. */
export interface Io {
  /** The token text, or null while the service has not written it yet. */
  readToken(): Promise<string | null>;
  /** The service's port note (JSON with `at`), or null when there is none. */
  readPortNote(): Promise<string | null>;
  /** Starts the service by app control. */
  startService(): Promise<void>;
  /** Rejects on a network failure; resolves with the status and parsed JSON body otherwise. An empty token sends no token header. */
  request(
    method: "GET" | "POST",
    path: string,
    token: string,
    body?: object | Blob
  ): Promise<{ status: number; body: unknown }>;
  /** Opens /events: `onOpen` fires once it hears all, `onError` when it breaks (the caller reconnects). */
  openEvents(
    path: string,
    onEvent: (event: StoreEvent) => void,
    onError: () => void,
    onOpen: () => void
  ): { close(): void };
  wait(ms: number): Promise<void>;
  /** Milliseconds on a clock that nobody sets. */
  now(): number;
  /** A fresh random nonce of 32 hex digits. */
  nonce(): string;
  /** What the service answered boot.js, once. */
  hello?(): Hello | undefined;
}

export interface Api {
  state(): Promise<StoreState>;
  /** Gives the store a drawing of a kept picture to keep (art.tsx). */
  keepArt(name: string, data: Blob): Promise<void>;
  install(entryId: string): Promise<void>;
  /** `replace`: the person said yes to the question (app-extra.tsx, ReplaceConfirm). */
  update(entryId: string, replace?: boolean): Promise<void>;
  /** Stops the app's download; a job past its download goes on. */
  cancel(entryId: string): Promise<void>;
  /** Tells the service that the person was asked about the app's update. */
  asked(entryId: string): Promise<void>;
  /** The number to compare with the installer's is on the screen. */
  numberDrawn(number: string): Promise<void>;
  undo(entryId: string): Promise<void>;
  remove(entryId: string): Promise<void>;
  setPolicy(entryId: string, policy: Policy): Promise<void>;
  setSettings(patch: Partial<SettingsView>): Promise<void>;
  refreshCatalog(): Promise<void>;
  /** The same, asked by the page itself: a failure is no message. */
  retryCatalog(): Promise<void>;
  /** The store is on the screen again: the service compares its apps with the TV's. */
  look(): Promise<void>;
  health(): Promise<HealthRow[]>;
  /** Asks the TV now whether it takes installs; null when it does not say. */
  tv(): Promise<TvAnswer | null>;
  /** Starts an installed app; rejects NOT_INSTALLED when the store has no such app. */
  open(entryId: string): Promise<void>;
  removeSharedCopy(): Promise<void>;
  /** Starts a development app with DevTools and resolves with their port, or ends the app. */
  devtools(entryId: string, on: boolean): Promise<{ port?: number }>;
  /** The place "Testing"; read it again when StoreView.testingTold changes. */
  testing(): Promise<TestingState>;
  /** Fetches the list of waiting apps again (at most every 5 minutes). */
  testingRefresh(): Promise<void>;
  /**
   * Shows a pull request's app among StoreState.previews; resolves with its entry id. install()
   * with that id tries it, update() takes the build shown last, remove() removes it.
   */
  testingOpen(pull: number): Promise<string>;
  /** Forgets the entries that were only looked at. */
  testingClose(): Promise<void>;
  /** The person read what became of the pull request, and keeps the app. */
  testingKeep(entryId: string): Promise<void>;
  /** The page "From a computer" is open (say it again every 5 minutes) or was left. */
  testingComputer(open: boolean): Promise<void>;
  /** Yes or no to the computer that asks (TestingState.computer.ask). */
  testingAnswer(id: string, allow: boolean): Promise<void>;
  /** Forgets every computer. */
  testingForget(): Promise<void>;
  /** Tells the phones that are in what the page shows. */
  showing(view: Showing): Promise<void>;
  /** Forgets every phone, and gives their page a new address. */
  forgetPhones(): Promise<void>;
  /** A QR code of `text`: the SVG path of its dark modules and the modules per side. */
  qr(text: string): Promise<{ d: string; n: number }>;
  /** Subscribes to the event stream (reconnects with backoff); returns the unsubscriber. */
  events(
    listener: (event: StoreEvent) => void,
    onBreak?: () => void,
    onOpen?: () => void
  ): () => void;
}

/**
 * `renew` runs when the service refuses the token (403) or does not answer: it reads the token
 * again and proves the service again (a restart makes a new token), and the call is tried once more.
 */
export function createApi(io: Io, first: string, renew?: () => Promise<string | null>): Api {
  let token = first;
  const attempt = (method: "GET" | "POST", path: string, body?: object | Blob): Promise<unknown> =>
    io.request(method, path, token, body).then((reply) => {
      if (reply.status >= 200 && reply.status < 300) return reply.body;
      const failure = (reply.body ?? {}) as Partial<ApiError>;
      const error = apiError(
        failure.code ?? "HTTP_" + String(reply.status),
        failure.message ?? "",
        reply.status
      );
      if (failure.args) error.args = failure.args;
      throw error;
    });
  const call = (method: "GET" | "POST", path: string, body?: object | Blob): Promise<unknown> =>
    attempt(method, path, body).catch((error: unknown) => {
      // a network failure has no status: the service may have restarted with a new token
      const status = (error as Partial<ApiError>).status;
      const stale = status === undefined || status === 403;
      if (!stale || !renew) throw error;
      return renew().then((fresh) => {
        if (fresh === null) throw error;
        token = fresh;
        return attempt(method, path, body);
      });
    });
  const post = (path: string, body?: object | Blob): Promise<void> =>
    call("POST", path, body).then(() => undefined);
  const open = (pull: number): Promise<string> =>
    call("POST", "/testing/open", { pull: pull }).then((r) => (r as { id: string }).id);
  return {
    state: () => call("GET", "/state") as Promise<StoreState>,
    keepArt: (name, data) => post("/icon/" + name, data),
    install: (entryId) => post("/install", { entryId: entryId }),
    update: (entryId, replace) =>
      post("/update", replace ? { entryId: entryId, replace: true } : { entryId: entryId }),
    cancel: (entryId) => post("/cancel", { entryId: entryId }),
    asked: (entryId) => post("/asked", { entryId: entryId }),
    numberDrawn: (number) => post("/number-drawn", { number: number }),
    undo: (entryId) => post("/undo", { entryId: entryId }),
    remove: (entryId) => post("/remove", { entryId: entryId }),
    setPolicy: (entryId, policy) => post("/policy", { entryId: entryId, policy: policy }),
    setSettings: (patch) => post("/settings", patch),
    refreshCatalog: () => post("/catalog/refresh"),
    retryCatalog: () => post("/catalog/refresh"),
    look: () => post("/look"),
    health: () => call("GET", "/health") as Promise<HealthRow[]>,
    tv: () => call("GET", "/tv") as Promise<TvAnswer | null>,
    open: (entryId) => post("/open", { entryId: entryId }),
    removeSharedCopy: () => post("/certificate/remove-shared"),
    devtools: (entryId, on) =>
      call("POST", "/dev/devtools", { entryId: entryId, on: on }) as Promise<{ port?: number }>,
    testing: () => call("GET", "/testing") as Promise<TestingState>,
    testingRefresh: () => post("/testing/refresh"),
    testingOpen: open,
    testingClose: () => post("/testing/close"),
    testingKeep: (entryId) => post("/testing/keep", { entryId: entryId }),
    testingComputer: (on) => post("/testing/computer", { open: on }),
    testingAnswer: (id, allow) => post("/testing/answer", { id: id, allow: allow }),
    testingForget: () => post("/testing/forget"),
    showing: (view) => post("/showing", view),
    forgetPhones: () => post("/phones/forget"),
    qr: (text) => call("POST", "/qr", { text: text }) as Promise<{ d: string; n: number }>,
    events: function (listener, onBreak, onOpen) {
      let closed = false;
      let pause = 500;
      let stream: { close(): void } | null = null;
      const open = (): void => {
        if (closed) return;
        stream = io.openEvents(
          "/events?token=" + token,
          function (event) {
            pause = 500;
            listener(event);
          },
          function () {
            if (stream) stream.close();
            stream = null;
            if (onBreak) onBreak();
            const wait = pause;
            pause = Math.min(pause * 2, MAX_PAUSE_MS * 4);
            const again = renew
              ? renew().then(
                  (fresh) => {
                    if (fresh !== null) token = fresh;
                  },
                  () => undefined
                )
              : Promise.resolve();
            void again.then(() => io.wait(wait)).then(open);
          },
          function () {
            if (onOpen) onOpen();
          }
        );
      };
      open();
      return function () {
        closed = true;
        if (stream) stream.close();
      };
    }
  };
}

function readTokenWithRetry(io: Io, tries = TOKEN_TRIES): Promise<string | null> {
  return io.readToken().then((token) => {
    if (token !== null && token !== "") return token;
    const later = io.wait(TOKEN_PAUSE_MS);
    return tries > 1 ? later.then(() => readTokenWithRetry(io, tries - 1)) : later.then(() => null);
  });
}

/** Asks /whoami with a nonce, no token: "twin" when the proof is HMAC-SHA256(token, nonce). */
function whoAnswers(io: Io, token: string): Promise<"twin" | "impostor" | "silent"> {
  // (one that proves nothing says nothing: it may be older than the token)
  const early = io.hello?.();
  if (early?.text.includes(hmacSha256Hex(token, early.nonce))) return Promise.resolve("twin");
  const nonce = io.nonce();
  return Promise.resolve()
    .then(() => io.request("GET", "/whoami?nonce=" + nonce, ""))
    .then(
      (reply) => {
        const proof = (reply.body as { proof?: unknown } | null)?.proof;
        return reply.status === 200 && proof === hmacSha256Hex(token, nonce) ? "twin" : "impostor";
      },
      () => "silent"
    );
}

interface Proved {
  who: "twin" | "impostor" | "silent";
  token: string;
}

/**
 * Who answers for `token`. A wrong proof is an impostor only while the token file still holds that
 * token: a service that has just restarted takes the port a moment before it writes its new token,
 * and proves the new one to a page that read the old.
 */
function prove(io: Io, token: string): Promise<Proved> {
  return whoAnswers(io, token).then((who) =>
    who !== "impostor"
      ? { who: who, token: token }
      : io
          .readToken()
          .then((now) =>
            now === null || now === "" || now === token
              ? { who: who, token: token }
              : whoAnswers(io, now).then((again): Proved => ({ who: again, token: now }))
          )
  );
}

/** The token again, proved again; null when it is unreadable, throws for an impostor. */
function renewToken(io: Io): Promise<string | null> {
  return readTokenWithRetry(io).then((read) =>
    read === null
      ? null
      : prove(io, read).then(({ who, token }) => {
          if (who === "impostor") throw apiError("IMPOSTOR", "Another program answered", 0);
          return who === "twin" ? token : null;
        })
  );
}

/** Whether the service wrote, recently, that another program holds its port. */
function portHeld(io: Io): Promise<boolean> {
  return io.readPortNote().then(
    (text) => {
      try {
        const note = JSON.parse(String(text)) as { at: string };
        return Date.now() - Date.parse(note.at) < PORT_NOTE_MS;
      } catch {
        // No note ("null" parses to null, which has no `at`), or not JSON.
        return false;
      }
    },
    () => false
  );
}

/**
 * Resolves with a working Api once the service answers /state. Never rejects. `onStatus` is called
 * each time it has to wait, with what the wait looks like and `retry`, which starts the wait and
 * the service over. A stale token (the service restarted and wrote a new one) is handled by reading
 * the token again on every attempt.
 */
export function connect(
  io: Io,
  onStatus?: (status: ConnectStatus, retry: () => void) => void
): Promise<Api> {
  let waited = 0;
  /** How long it had waited when it last asked for the service; null: not yet. */
  let asked: number | null = null;
  let looked = io.now();
  const retry = (): void => {
    waited = 0;
    asked = null;
  };
  // An Api once the token is proved and /state answers; else whether an impostor answered.
  const once = (): Promise<Api | boolean> =>
    io.readToken().then((read) => {
      if (read === null || read === "") return false;
      // The token goes nowhere until whoever answers has proved it holds it.
      return prove(io, read).then((proved) => {
        if (proved.who !== "twin") return proved.who === "impostor";
        const api = createApi(io, proved.token, () => renewToken(io));
        return api.state().then(
          (first): Api => {
            // The caller's first state() reuses this answer: one request on the way in, not two.
            let fresh = true;
            return {
              ...api,
              state: () => {
                if (!fresh) return api.state();
                fresh = false;
                return Promise.resolve(first);
              }
            };
          },
          // Not answering or a stale token: start the service and look again.
          () => false
        );
      });
    });
  const pause = (impostor: boolean): Promise<void> =>
    (onStatus ? portHeld(io) : Promise.resolve(false))
      .then((held) => {
        if (onStatus) {
          onStatus(
            held ? "port" : impostor ? "impostor" : waited >= GIVE_UP_MS ? "silent" : "starting",
            retry
          );
        }
        // The first failed attempt starts the service at once; a cold start takes ~5 s on the TV.
        const every = waited < FAST_WINDOW_MS ? ASK_FAST_MS : ASK_SLOW_MS;
        if (asked !== null && waited - asked < every) return undefined;
        asked = waited;
        // (the service may already be starting: keep waiting)
        return Promise.resolve()
          .then(() => io.startService())
          .then(
            () => undefined,
            () => undefined
          );
      })
      .then(() => {
        // Poll fast while it boots, then back off, so that a dead service costs little.
        const ms = waited < FAST_WINDOW_MS ? FAST_POLL_MS : SLOW_POLL_MS;
        return io.wait(ms).then(() => {
          // (all of the time, not only the pause: on a slow TV the look itself takes longer)
          const now = io.now();
          waited += Math.min(now - looked, LOOK_MS);
          looked = now;
        });
      });
  // (each attempt starts from here, so a long wait builds no chain of promises)
  return new Promise((resolve, reject) => {
    const attempt = (): void => {
      once()
        .then((got) => {
          if (typeof got !== "boolean") resolve(got);
          else return pause(got).then(attempt);
        })
        .catch(reject);
    };
    attempt();
  });
}

// ---- The real Io (browser and Tizen) ----

interface TizenFs {
  filesystem?: {
    resolve(
      path: string,
      ok: (file: {
        readAsText(ok: (text: string) => void, err?: (e: Error) => void): void;
      }) => void,
      err: (e: Error) => void,
      mode: string
    ): void;
  };
  application?: {
    launchAppControl(
      control: object,
      appId: string,
      ok?: () => void,
      err?: (e: Error) => void
    ): void;
  };
  ApplicationControl?: new (op: string, uri: null, mime: null, cat: null, data: object[]) => object;
  ApplicationControlData?: new (key: string, value: string[]) => object;
}

export function browserIo(): Io {
  const tizenApi = (): TizenFs | undefined =>
    typeof window === "undefined" ? undefined : (window as unknown as { tizen?: TizenFs }).tizen;
  // A file in the app's private folder, which the service writes; null when it cannot be read.
  const readPrivate = (name: string): Promise<string | null> =>
    new Promise<string | null>((resolve) => {
      const api = tizenApi();
      if (!api?.filesystem) {
        resolve(null);
        return;
      }
      try {
        api.filesystem.resolve(
          "wgt-private/" + name,
          (file) => {
            file.readAsText(
              (text) => {
                resolve(text);
              },
              () => {
                resolve(null);
              }
            );
          },
          () => {
            resolve(null);
          },
          "r"
        );
      } catch {
        resolve(null);
      }
    });
  return {
    readToken: () =>
      readPrivate("token").then((text) => (text === null ? null : text.replace(/\s+$/, ""))),
    readPortNote: () => readPrivate("port-problem.json"),
    startService: () =>
      new Promise<void>((resolve) => {
        const api = tizenApi();
        if (!api?.application || !api.ApplicationControl || !api.ApplicationControlData) {
          resolve();
          return;
        }
        try {
          const control = new api.ApplicationControl(
            "http://tizen.org/appcontrol/operation/service",
            null,
            null,
            null,
            [new api.ApplicationControlData("cmd", ["start"])]
          );
          api.application.launchAppControl(
            control,
            serviceId(),
            () => {
              resolve();
            },
            () => {
              resolve();
            }
          );
        } catch {
          resolve();
        }
      }),
    request: (method, path, token, body) =>
      new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open(method, BASE + path);
        if (token !== "") xhr.setRequestHeader("X-TizenShelf-Token", token);
        // a drawing goes as it is; anything else as JSON
        const raw = typeof Blob !== "undefined" && body instanceof Blob;
        if (body && !raw) xhr.setRequestHeader("Content-Type", "application/json");
        xhr.onload = () => {
          let parsed: unknown = null;
          try {
            parsed = JSON.parse(xhr.responseText);
          } catch {
            // An empty or non-JSON body (a 403).
          }
          resolve({ status: xhr.status, body: parsed });
        };
        xhr.onerror = () => {
          reject(new Error("network"));
        };
        // (it ends the app first and starts it again: half a minute on an old TV)
        xhr.timeout = path === "/dev/devtools" ? 45000 : REQUEST_MS;
        xhr.ontimeout = () => {
          reject(new Error("timeout"));
        };
        xhr.send(raw ? body : body ? JSON.stringify(body) : null);
      }),
    openEvents: (path, onEvent, onError, onOpen) => {
      const source = new EventSource(BASE + path);
      source.onopen = onOpen;
      (["queue", "catalog", "notice", "preview", "testing", "phone", "tv"] as const).forEach(
        (type) => {
          source.addEventListener(type, (event) => {
            try {
              onEvent({ type: type, data: JSON.parse(event.data as string) });
            } catch {
              // A malformed event is dropped.
            }
          });
        }
      );
      source.onerror = onError;
      return {
        close: () => {
          source.close();
        }
      };
    },
    wait: (ms) =>
      new Promise((resolve) => {
        setTimeout(resolve, ms);
      }),
    now: () => performance.now(),
    nonce: freshNonce,
    hello: () => {
      const host = hostWindow().__osHost;
      const hello = host?.hello;
      if (host) delete host.hello;
      return hello;
    }
  };
}
