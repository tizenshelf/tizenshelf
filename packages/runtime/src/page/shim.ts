// SPDX-License-Identifier: GPL-3.0-only
// The page shim every packed app loads: starts the service, registers keys, runs the start screen and looks for an update.

// It is an external script (an inline one did not run on a debug launch) that
// reads its settings from data- attributes of its own script tag. Modes:
// app (forward to the module's page), mods (start screen, then the site, with
// a DevTools relaunch when the entry needs one), service (start screen only)
// and notice (a catalog widget: only the look for an update).
//
// The page never reads the shared folder (it has no file privilege): the
// service reads the store's notice file and answers the page's app control.
// When that file is old, the page starts the store's service, which looks at
// the catalog and writes the file again; no store comes on screen. What there
// is to say is in a script of its own (offer.js), loaded only then.

import type { Keys } from "./card";
import type { Offer } from "./offer";
import { drawStart, fontNow, START_ICON_MAX, type StartScreen } from "./start-screen";

/** The start screen's words in every language, as JSON (the build puts them in). */
declare const TIZENSHELF_WORDS: Record<string, string>;

interface Update {
  version: string;
  language: string;
}

interface Settings {
  mode: string;
  packageId: string;
  service: string;
  name: string;
  version: string;
  appPath: string;
  website: string;
  debugStart: boolean;
  keys: string[];
  base: string;
  icon: string;
  /** Whether the package carries the app's own icon (else the start screen draws its letter tile). */
  ownIcon: boolean;
  entry: string;
  oldPackage: string;
  /** The start screen's two colours from the icon, or "". */
  colours: string;
  /** Tizen's launch screen shows until ready(): the start screen continues its picture. */
  launchScreen: boolean;
}

// A last wait for ready() (below), against a hang no path knows of: a start where it ends is a fault.
const READY_LATEST_MS = 10000;
// A page told that DevTools drives it is replaced by the site well before this; still here, it is
// not driven (DevTools took another page, or the service stopped) and the start failed. The same for
// a page whose question is not answered: Tizen 6.0 loses one asked while the service is loaded.
const DRIVEN_LATEST_MS = 15000;
// The page asks its service again this long after each answer, while the store looks: 20 s in all.
const LOOK_AGAIN_MS = [2000, 3000, 5000, 10000];
const STORE_SERVICE = "TizenShelf.Svc";
const STORE_APP = "TizenShelf.App";
const SERVICE_WAIT_MS = 1500;
const OK_KEY = 13;
const BACK_KEY = 10009;
const SERVICE_OPERATION = "http://tizen.org/appcontrol/operation/service";

function ownScript(): HTMLScriptElement | null {
  if (document.currentScript instanceof HTMLScriptElement) return document.currentScript;
  const scripts = document.getElementsByTagName("script");
  for (let i = scripts.length - 1; i >= 0; i -= 1) {
    if (/tizenshelf\/shim\.js|^shim\.js/.test(scripts[i].getAttribute("src") || ""))
      return scripts[i];
  }
  return null;
}

function readSettings(script: HTMLScriptElement): Settings {
  const get = function (name: string): string {
    return script.getAttribute("data-" + name) || "";
  };
  const packageId = get("package");
  // Whole addresses: the page may move on to another one, or set a base of its own.
  const base = script.src.slice(0, script.src.lastIndexOf("/") + 1);
  const icon = document.createElement("a");
  icon.href = get("icon") || base + "mark.png";
  return {
    mode: get("mode"),
    packageId: packageId,
    service: get("service") || packageId + ".Svc",
    name: get("name"),
    version: get("version"),
    appPath: get("app-path"),
    website: get("website"),
    debugStart: get("debug-start") === "1",
    keys: get("keys") ? get("keys").split(",") : [],
    base: base,
    icon: icon.href,
    ownIcon: get("icon") !== "",
    entry: get("entry"),
    oldPackage: get("old-package"),
    colours: get("colours"),
    launchScreen: get("launch-screen") === "1"
  };
}

function remember(key: string, value?: string): string | null {
  try {
    if (value === undefined) return localStorage.getItem(key);
    if (value === "") localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    return null;
  }
  return null;
}

function sendToService(
  service: string,
  command: string,
  done?: (ok: boolean) => void,
  answered?: (answer: string[]) => void
): void {
  if (typeof tizen === "undefined") {
    if (done) done(false);
    return;
  }
  // null, not undefined: Tizen 3.0 refuses the call with a TypeMismatchError for a missing callback
  const reply = !answered
    ? null
    : {
        onsuccess: function (data: TizenAppControlData[]): void {
          const item = data.find((entry) => entry.key === "answer");
          answered(item ? item.value : []);
        },
        onfailure: function (): void {
          answered([]);
        }
      };
  try {
    const control = new tizen.ApplicationControl(SERVICE_OPERATION, null, null, null, [
      new tizen.ApplicationControlData("cmd", [command])
    ]);
    const settle = function (ok: boolean): () => void {
      return function () {
        if (done) done(ok);
      };
    };
    tizen.application.launchAppControl(control, service, settle(true), settle(false), reply);
  } catch {
    if (done) done(false);
  }
}

// A site mod's package has Tizen's launch screen (config.xml, packer launch-image.ts): the TV shows
// the start screen's picture from the app's first instant until the page calls window.screen.show().
// ready() is that call, and the only one: at this page's first frame, once its screen is drawn. A
// start that ends with the app leaving takes the launch screen with it.
let isReady = false;
let readyTimer: ReturnType<typeof setTimeout> | undefined;
function ready(why: string): void {
  if (isReady) return;
  isReady = true;
  clearTimeout(readyTimer);
  // the emulator proofs read this from the TV's log
  console.log("tizenshelf: ready " + why);
  try {
    (window.screen as unknown as { show(): void }).show();
  } catch {
    // a TV without the launch screen's extension shows the page as it is
  }
}

function watchFirstFrame(): void {
  window.addEventListener("load", function () {
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        ready("page");
      });
    });
  });
}

// The start screen, drawn once (start-screen.ts); none on a page without its root (a catalog
// widget's own page). `since`: when another page of this app began to show it.
let screen: StartScreen | null = null;
let shownAt = 0;
function startScreen(settings: Settings, since?: number): StartScreen | null {
  if (screen) return screen;
  const root = document.getElementById("os-start");
  if (!root) return null;
  const now = new Date().getTime();
  shownAt = since && since <= now ? since : now;
  if (typeof tizen !== "undefined")
    fontNow(tizen.filesystem, "wgt-package/tizenshelf/overpass.woff2");
  screen = drawStart(
    root,
    {
      name: settings.name,
      entry: settings.entry || settings.packageId,
      icon: settings.ownIcon ? settings.icon : "",
      colours: settings.colours,
      launchScreen: settings.launchScreen
    },
    TIZENSHELF_WORDS,
    navigator.language || "en",
    since
  );
  return screen;
}

// The page's keys, watched before any of its own scripts can ask for them: until the offer holds
// them they go by, and the first one is noticed.
function watchKeys(): Keys {
  let holder: ((event: KeyboardEvent) => void) | null = null;
  let pressed = false;
  const onKey = function (event: Event): void {
    if (holder) holder(event as KeyboardEvent);
    else pressed = true;
  };
  const names = ["keydown", "keypress", "keyup"];
  names.forEach(function (name) {
    window.addEventListener(name, onKey, true);
  });
  return {
    pressed: function () {
      return pressed;
    },
    hold: function (by) {
      holder = by;
    },
    free: function () {
      holder = null;
      names.forEach(function (name) {
        window.removeEventListener(name, onKey, true);
      });
    }
  };
}

// Shows the offer of an update (offer.ts); `later` runs when the app goes on as it is.
function showOffer(settings: Settings, update: Update, keys: Keys, later: () => void): void {
  (window as unknown as { __tizenshelfOffer?: Offer }).__tizenshelfOffer = {
    base: settings.base,
    icon: settings.icon,
    name: settings.name,
    packageId: settings.packageId,
    version: update.version,
    language: update.language,
    keys: keys,
    later: later
  };
  const script = document.createElement("script");
  script.charset = "utf-8";
  script.src = settings.base + "offer.js";
  script.onerror = function () {
    keys.free();
    later();
  };
  document.documentElement.appendChild(script);
}

// The look for an update as the app opens. Nothing found yet and the store has not looked lately:
// the store's service looks, and this page asks again a few times. An update found before any key
// was pressed asks for an answer; a later one only says so.
function lookForUpdate(settings: Settings): void {
  const keys = watchKeys();
  let asked = 0;
  let sent = false;
  const look = function (): void {
    sendToService(settings.service, asked ? "notice" : "start", undefined, function (answer) {
      if (answer[0] === "ask") {
        showOffer(settings, { version: answer[1], language: answer[2] }, keys, function () {
          // the app goes on by itself
        });
        return;
      }
      if (answer[0] === "stale" && !sent) {
        sent = true;
        sendToService(STORE_SERVICE, "check");
      }
      if (answer[0] === "stale" && asked < LOOK_AGAIN_MS.length) {
        setTimeout(look, LOOK_AGAIN_MS[asked]);
        asked += 1;
      } else keys.free();
    });
  };
  // The app's own start comes first.
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", look);
  else look();
}

// The data items an app control carries, as { key: first value }.
function controlData(items: { key: string; value: string[] }[]): Record<string, string> {
  const data: Record<string, string> = {};
  for (let i = 0; i < items.length; i += 1) data[items[i].key] = items[i].value[0];
  return data;
}

function launchData(): Record<string, string> {
  if (typeof tizen === "undefined") return {};
  try {
    return controlData(
      tizen.application.getCurrentApplication().getRequestedAppControl().appControl.data
    );
  } catch {
    return {};
  }
}

function registerKeys(settings: Settings): void {
  if (typeof tizen === "undefined" || settings.keys.length === 0) return;
  try {
    tizen.tvinputdevice.registerKeyBatch(settings.keys);
  } catch {
    // A key the TV does not know must not stop the app.
  }
}

// Asks the service how this site mod starts, and hands on its answer: "attach" (the service has
// just started this very page with DevTools and drives it), "store" (the store takes the start
// over: this page has no DevTools), "leave" (a start under way waits for this app to leave) or
// "fail" (the service could not be asked, or did not answer).
function askToBegin(settings: Settings, done: (answer: string) => void): void {
  let over = false;
  const settle = function (answer: string): void {
    if (over) return;
    over = true;
    clearTimeout(limit);
    done(answer);
  };
  const limit = setTimeout(function () {
    settle("fail");
  }, DRIVEN_LATEST_MS);
  sendToService(
    settings.service,
    "begin",
    function (ok) {
      if (!ok) settle("fail");
    },
    function (answer) {
      keepOffer(settings, answer);
      settle(answer[0] || "fail");
    }
  );
}

// A site modification leaves this page at once, so it cannot wait for the look: an update it hears
// of as it leaves is offered the next time it opens, before it starts, once for each version.
function keepOffer(settings: Settings, answer: string[]): void {
  const key = "os.offer." + settings.packageId;
  if (answer[2] && answer[2] !== remember(key + ".shown"))
    remember(key, answer[2] + " " + answer[3]);
  else remember(key, "");
  if (answer[1] === "stale") sendToService(STORE_SERVICE, "check");
}

// The update kept for this start, or null. Offline it could not be had; and it may be in place by now.
function keptOffer(settings: Settings): Update | null {
  const key = "os.offer." + settings.packageId;
  const kept = (remember(key) || "").split(" ");
  remember(key, "");
  if (!kept[0] || kept[0] === settings.version || !navigator.onLine) return null;
  remember(key + ".shown", kept[0]);
  return { version: kept[0], language: kept[1] };
}

// A site mod that needs DevTools. The TV's app list starts it without them, and sdbd refuses a
// DevTools start while it runs: the store comes forward with this same screen (its app control
// carries what the screen shows and when it began), this page leaves once the store covers it, and
// its service starts it again with DevTools. The page asks for that before the store comes: the
// service waits for the page to leave, and a covered page has no time left. It cannot be left to the
// store: up to Tizen 6.5 no app may start the service of another package.
//
// A page DevTools does not drive is of no use behind another app: it leaves when it is hidden (the
// store covers it, or Home), so the next start is a new one and nothing waits for it to leave.
let driven = false;
let asking = false;
// the service waits for this app to leave, and then starts it again
let waiting = false;
// the store did not come: a page that leaves now was left by the person
let uncovered = false;
function beginDebug(settings: Settings): void {
  asking = true;
  uncovered = false;
  askToBegin(settings, function (answer) {
    asking = false;
    answered(settings, answer);
  });
}

function answered(settings: Settings, answer: string): void {
  if (answer !== "attach" && document.hidden) {
    remember(startKey(settings), "");
    leave();
    return;
  }
  if (answer === "attach") {
    driven = true;
    // DevTools drives this page now: the site replaces it, or a failure comes as an app control.
    remember(startKey(settings), "");
    setTimeout(function () {
      if (driven) showFailure(settings);
    }, DRIVEN_LATEST_MS);
    return;
  }
  if (answer === "leave") {
    // started again while the app's first start waits for this app to leave
    remember(startKey(settings), "");
    leave();
    return;
  }
  if (answer === "store") {
    remember(startKey(settings), String(shownAt));
    iconPicture(settings, function (icon) {
      sendToService(settings.service, "relaunch-debug", function (ok) {
        waiting = ok;
        if (ok) handToStore(settings, icon);
        else handoverFailed(settings);
      });
    });
    return;
  }
  remember(startKey(settings), "");
  showFailure(settings);
}

function handoverFailed(settings: Settings): void {
  uncovered = true;
  remember(startKey(settings), "");
  showFailure(settings);
}

// The person left: the service must not bring the app back.
function leaveForGood(settings: Settings): void {
  if (waiting) sendToService(settings.service, "cancel");
  leave();
}

/** Ends the app; false when the TV refused (or this is no TV). */
function leave(): boolean {
  if (typeof tizen === "undefined") return false;
  try {
    tizen.application.getCurrentApplication().exit();
    return true;
  } catch {
    // the TV ends it with its own key
    return false;
  }
}

function startKey(settings: Settings): string {
  return "os.start." + settings.packageId;
}

// The icon as the page shows it, as a data address the store can draw at once (it cannot read
// this app's files); "" for the letter tile, or when it is too large for an app control.
function iconPicture(settings: Settings, done: (picture: string) => void): void {
  if (!settings.ownIcon) {
    done("");
    return;
  }
  const image = new Image();
  image.onload = function (): void {
    try {
      const canvas = document.createElement("canvas");
      canvas.width = 176;
      canvas.height = 176;
      const context = canvas.getContext("2d");
      if (!context) {
        done("");
        return;
      }
      context.drawImage(image, 0, 0, 176, 176);
      let picture = canvas.toDataURL("image/png");
      if (picture.length > START_ICON_MAX) picture = canvas.toDataURL("image/jpeg", 0.92);
      done(picture.length <= START_ICON_MAX ? picture : "");
    } catch {
      done("");
    }
  };
  image.onerror = function (): void {
    done("");
  };
  image.src = settings.icon;
}

function handToStore(settings: Settings, icon: string): void {
  try {
    if (typeof tizen === "undefined") throw new Error("no tizen");
    const items: Record<string, string> = {
      start: settings.packageId,
      name: settings.name,
      entry: settings.entry,
      since: String(shownAt),
      // this handover's own name: the store takes each one once (since may repeat: page 2
      // clears its copy, but a page that ends at once may not have written that yet)
      id: new Date().getTime().toString(36) + Math.random().toString(36).slice(2, 10),
      colours: settings.colours,
      icon: icon
    };
    // Tizen 9 refuses an app control with an empty value; the store reads a missing item as empty.
    const data = Object.keys(items)
      .filter((key) => items[key] !== "")
      .map((key) => new tizen.ApplicationControlData(key, [items[key]]));
    tizen.application.launchAppControl(
      new tizen.ApplicationControl(
        "http://tizen.org/appcontrol/operation/view",
        null,
        null,
        null,
        data
      ),
      STORE_APP,
      function () {
        // the page leaves once the store covers it
      },
      function () {
        handoverFailed(settings);
      }
    );
  } catch {
    handoverFailed(settings);
  }
}

function showFailure(settings: Settings): void {
  driven = false;
  const shown = startScreen(settings);
  if (shown) shown.failed(true);
  const retry = function (event: KeyboardEvent): void {
    if (event.keyCode !== OK_KEY) return;
    document.removeEventListener("keydown", retry);
    if (shown) shown.starting();
    beginDebug(settings);
  };
  document.addEventListener("keydown", retry);
}

// The service brings the app back, or tells the running page, with an error when it could not
// start it with DevTools.
function watchForFailure(settings: Settings): void {
  window.addEventListener("appcontrol", function () {
    if (!launchData().error) return;
    remember(startKey(settings), "");
    showFailure(settings);
  });
}

// A catalog widget's scripts may start its own services by the package id it was written with;
// the repack moved them to the store's id. Only these two calls are mapped. A TV whose API cannot
// be changed keeps the calls as they were.
function mapOldPackage(settings: Settings): void {
  if (!settings.oldPackage || typeof tizen === "undefined") return;
  const prefix = settings.oldPackage + ".";
  const wrap = function (app: Record<string, unknown>, name: string, at: number): void {
    const original = app[name];
    if (typeof original !== "function") return;
    const call = original as (...args: unknown[]) => unknown;
    app[name] = function (...args: unknown[]): unknown {
      const id = args[at];
      if (typeof id === "string" && id.startsWith(prefix))
        args[at] = settings.packageId + id.slice(settings.oldPackage.length);
      return call.apply(app, args);
    };
  };
  try {
    const app = tizen.application as unknown as Record<string, unknown>;
    wrap(app, "launch", 0);
    wrap(app, "launchAppControl", 1);
  } catch {
    // frozen or missing on this TV
  }
}

function main(): void {
  const script = ownScript();
  if (!script) return;
  const settings = readSettings(script);
  if (settings.mode === "notice") {
    mapOldPackage(settings);
    lookForUpdate(settings);
    return;
  }
  registerKeys(settings);
  if (settings.mode === "mods" && settings.debugStart) {
    readyTimer = setTimeout(function () {
      ready("timer");
    }, READY_LATEST_MS);
    watchFirstFrame();
    // A fault in this page's own scripts before it is ready: the failure, on this page's screen.
    const fault = function (): void {
      if (!isReady) showFailure(settings);
    };
    window.addEventListener("error", fault);
    window.addEventListener("unhandledrejection", fault);
    const since = Number(remember(startKey(settings)) || 0);
    watchForFailure(settings);
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden || driven || asking) return;
      if (uncovered) leaveForGood(settings);
      else leave();
    });
    // Back on the start screen ends this start: the TV shows where the person came from.
    window.addEventListener("keydown", function (event) {
      if (event.keyCode !== BACK_KEY) return;
      remember(startKey(settings), "");
      leaveForGood(settings);
    });
    if (launchData().error) {
      remember(startKey(settings), "");
      startScreen(settings, since);
      showFailure(settings);
      return;
    }
    const shown = startScreen(settings, since);
    if (shown) shown.starting();
    const kept = keptOffer(settings);
    if (kept) {
      showOffer(settings, kept, watchKeys(), function () {
        beginDebug(settings);
      });
    } else beginDebug(settings);
    return;
  }
  // The first action of a normal launch: start the service, which never assumes another way of starting.
  const shown = startScreen(settings);
  if (shown) shown.starting();
  let proceeded = false;
  const proceed = function (): void {
    if (proceeded) return;
    proceeded = true;
    if (settings.mode === "app") location.replace(settings.appPath);
    else if (settings.mode === "mods") location.replace(settings.website);
    else if (shown) shown.running();
  };
  sendToService(settings.service, "start", proceed);
  setTimeout(proceed, SERVICE_WAIT_MS);
}

main();
