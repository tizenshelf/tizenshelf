// SPDX-License-Identifier: GPL-3.0-only
// The start of a site mod opened from the TV's app list. Its page has no DevTools and the TV
// refuses to start it with them while it runs, so the page hands its start to the store: the store
// comes forward with the page's own start screen (runtime start-screen.ts, the line where the page
// had got to), the page leaves once it is covered, and the store asks the mod's service for the
// DevTools start. The screen goes when the mod comes in front, and the store then leaves, also when
// it ran before: a hidden page draws no frame, so the TV would keep this screen as the store's
// picture and show it when the store is next opened. Leaving the mod goes back to the app list,
// where the person came from. A store opened only for this does not start its own page meanwhile,
// which held the screen back. Any app can send this request: every value is checked and bounded,
// and it only draws text and a picture.

import { drawStart, START_ICON_MAX } from "@tizenshelf/runtime/build/page/start-screen";

/** The start screen's words in every language, as JSON (the build puts them in). */
declare const TIZENSHELF_WORDS: Record<string, string>;

interface TizenStart {
  application: {
    getCurrentApplication(): {
      getRequestedAppControl(): { appControl: { data: { key: string; value: string[] }[] } } | null;
      exit(): void;
    };
    launchAppControl(control: object, appId: string, ok?: () => void, err?: () => void): void;
  };
  ApplicationControl: new (op: string, uri: null, mime: null, cat: null, data: object[]) => object;
  ApplicationControlData: new (key: string, value: string[]) => object;
  /** Tizen 5.0 and later. */
  filesystem?: {
    openFile(path: string, mode: string): { readData(): Uint8Array<ArrayBuffer>; close(): void };
  };
}

export interface StartRequest {
  packageId: string;
  name: string;
  entry: string;
  since: number;
  /** This handover's own name, new for each: the store takes each one once. */
  id: string;
  icon: string;
}

const PICTURE = /^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/;
const DONE = "os.start.done";
const BACK_KEY = 10009;
const OK_KEY = 13;
const SERVICE = "http://tizen.org/appcontrol/operation/service";

/** The start an app asked for with the app control `items`, or null when it asked for none. */
export function startRequest(items: { key: string; value: string[] }[]): StartRequest | null {
  const get = function (key: string): string {
    for (let i = 0; i < items.length; i += 1)
      if (items[i].key === key && items[i].value.length) return items[i].value[0];
    return "";
  };
  const packageId = get("start");
  const name = get("name");
  const since = get("since");
  const icon = get("icon");
  const id = get("id");
  if (!/^[A-Za-z0-9]{10}$/.test(packageId) || !name || name.length > 80) return null;
  if (!/^[a-z0-9]{1,20}$/.test(id)) return null;
  if (!/^[0-9]{1,15}$/.test(since) || get("entry").length > 100) return null;
  if (icon && (icon.length > START_ICON_MAX || !PICTURE.test(icon))) return null;
  return {
    packageId: packageId,
    name: name,
    entry: get("entry"),
    since: Number(since),
    id: id,
    icon: icon
  };
}

function tizenApi(): TizenStart | null {
  return (window as unknown as { tizen?: TizenStart }).tizen || null;
}

function requested(): StartRequest | null {
  try {
    const api = tizenApi();
    const request = api?.application.getCurrentApplication().getRequestedAppControl();
    return request ? startRequest(request.appControl.data) : null;
  } catch {
    return null;
  }
}

// The screen's font, ready for its first frame: a CSS font loads only once a layout needs it, and the
// TV showed that first frame without the title. Read from the package's own file; a TV that cannot
// (before Tizen 5.0) loads it as start.css says.
function fontNow(api: TizenStart): void {
  try {
    if (!api.filesystem) return;
    const file = api.filesystem.openFile("wgt-package/overpass.woff2", "r");
    const bytes = file.readData();
    file.close();
    const fonts = document.fonts as unknown as { add(face: FontFace): void };
    fonts.add(new FontFace("Overpass", bytes, { weight: "400 900" }));
  } catch {
    // as start.css says
  }
}

let root: HTMLElement | null = null;
// the request opened the store
let opened = false;
let leaveWhenCovered = false;
// the start on screen
let current: StartRequest | null = null;
// asks again, after a failure: OK
let retry: (() => void) | null = null;
// page.js's start, held while the screen of a store opened only for the start is up
let held: (() => void) | null = null;
function lift(): void {
  if (root?.parentNode) root.parentNode.removeChild(root);
  root = null;
  current = null;
  retry = null;
  window.removeEventListener("keydown", onKey, true);
  const run = held;
  held = null;
  if (run) run();
}

// Sends `command` to the service of the app `packageId`.
function tell(
  api: TizenStart,
  packageId: string,
  command: string,
  ok?: () => void,
  failed?: () => void
): void {
  try {
    api.application.launchAppControl(
      new api.ApplicationControl(SERVICE, null, null, null, [
        new api.ApplicationControlData("cmd", [command])
      ]),
      packageId + ".Svc",
      ok,
      failed
    );
  } catch {
    if (failed) failed();
  }
}

// The keys belong to the screen while it is up (the store's page under it must not move). Back
// ends the start and goes back where the person came from: the store leaves, as it would once the
// app covered it.
function onKey(event: KeyboardEvent): void {
  event.stopPropagation();
  event.preventDefault();
  const again = retry;
  if (event.keyCode === OK_KEY && again) {
    retry = null;
    again();
    return;
  }
  const api = tizenApi();
  if (event.keyCode !== BACK_KEY || !current || !api) return;
  tell(api, current.packageId, "cancel");
  api.application.getCurrentApplication().exit();
}

/** Runs `run` (the store page's start) now, or once the screen of a store opened for it goes. */
export function afterStart(run: () => void): void {
  if (root && opened) held = run;
  else run();
}

// Each request is drawn once: the store's request stays the same until the next one, so coming
// back to the store later shows the store.
function seen(request: StartRequest): boolean {
  const mark = request.packageId + " " + request.id;
  try {
    if (localStorage.getItem(DONE) === mark) return true;
    localStorage.setItem(DONE, mark);
  } catch {
    // no storage: drawn on each look at the request
  }
  return false;
}

/**
 * Draws the start screen and starts the mod, when an app asked the store for that. `openedForIt`:
 * the request opened the store, which then holds its own page back.
 */
export function takeOverStart(openedForIt = false): void {
  const request = requested();
  const api = tizenApi();
  if (!request || !api || seen(request)) return;
  // another app's start replaces the one on screen: that app must not come up after this one
  if (current && current.packageId !== request.packageId) tell(api, current.packageId, "cancel");
  lift();
  opened = openedForIt;
  // (a store that ran before has the font)
  if (opened) fontNow(api);
  current = request;
  leaveWhenCovered = false;
  window.addEventListener("keydown", onKey, true);
  root = document.createElement("div");
  root.id = "os-start";
  document.documentElement.appendChild(root);
  const screen = drawStart(
    root,
    { name: request.name, entry: request.entry || request.packageId, icon: request.icon },
    TIZENSHELF_WORDS,
    navigator.language || "en",
    request.since
  );
  const ask = function (): void {
    screen.starting();
    tell(
      api,
      request.packageId,
      "relaunch-debug",
      function () {
        // the mod's service starts the app with DevTools once its page has left
        leaveWhenCovered = true;
      },
      function () {
        screen.failed(true);
        retry = ask;
      }
    );
  };
  ask();
}

document.addEventListener("visibilitychange", function () {
  if (!document.hidden) {
    takeOverStart();
    return;
  }
  if (leaveWhenCovered) {
    leaveWhenCovered = false;
    tizenApi()?.application.getCurrentApplication().exit();
    return;
  }
  lift();
});
