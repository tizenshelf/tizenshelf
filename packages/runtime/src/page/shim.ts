// SPDX-License-Identifier: GPL-3.0-only
// The page shim every packed app loads: starts the service, registers keys, runs the start screen and looks for an update.

// It is an external script (an inline one did not run on a debug launch) that
// reads its settings from data- attributes of its own script tag. Modes:
// app (forward to the module's page), mods (the site with the module's script,
// in this window; with a DevTools relaunch for a site that cannot be in a
// frame), service (start screen only) and notice (a catalog widget: only the
// look for an update).
//
// What there is to say about an update is in a script of its own (offer.js),
// loaded only then.

import type { Keys } from "./card";
import type { Offer } from "./offer";
import { prepareSite } from "./open-site";
import { drawStart, fontNow, START_ICON_MAX, type StartScreen } from "./start-screen";
import { leave, sendToService } from "./tizen-calls";
import { lookForUpdate, STORE_SERVICE, takeUpdate, type Update } from "./update";
import { wordsFor } from "./words";

/** The start screen's words in every language, as JSON (the build puts them in). */
declare const TIZENSHELF_WORDS: Record<string, string>;

interface Settings {
  mode: string;
  packageId: string;
  service: string;
  /** Another id of the same service, or "". */
  otherService: string;
  name: string;
  version: string;
  appPath: string;
  website: string;
  /** The address of a site mod's script, and whether it runs before the website's own. */
  main: string;
  atDocumentStart: boolean;
  keys: string[];
  base: string;
  icon: string;
  /** Whether the package carries the app's own icon (else the start screen draws its letter tile). */
  ownIcon: boolean;
  entry: string;
  oldPackage: string;
  /** The start screen's two colours from the icon, or "". */
  colours: string;
}

// A page told that DevTools drives it is replaced by the site well before this; still here, it is
// not driven (DevTools took another page, or the service stopped) and the start failed. The same for
// a page whose question is not answered: Tizen 6.0 loses one asked while the service is loaded.
const DRIVEN_LATEST_MS = 15000;
const STORE_APP = "TizenShelf.App";
const SERVICE_WAIT_MS = 1500;
const OK_KEY = 13;
const BACK_KEY = 10009;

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
  const whole = function (address: string): string {
    const link = document.createElement("a");
    link.href = address;
    return link.href;
  };
  return {
    mode: get("mode"),
    packageId: packageId,
    service: get("service") || packageId + ".Svc",
    otherService: get("other-service"),
    name: get("name"),
    version: get("version"),
    appPath: get("app-path"),
    website: get("website"),
    main: whole(get("main")),
    atDocumentStart: get("document-start") === "1",
    keys: get("keys") ? get("keys").split(",") : [],
    base: base,
    icon: whole(get("icon") || base + "mark.png"),
    ownIcon: get("icon") !== "",
    entry: get("entry"),
    oldPackage: get("old-package"),
    colours: get("colours")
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

// Tizen 6.0 blocks a service that is started between half a second and a second after it ended
// itself, until the TV restarts; the block is on its id. So there each start of the app takes the
// other one of two ids than the start before it. The page DevTools starts belongs to the start of
// the page before it (`goesOn`): once, and with the same service.
function chooseService(settings: Settings, goesOn: boolean): void {
  if (!settings.otherService || !blocksServices()) return;
  const [last, page] = (remember(serviceKey(settings)) || "").split(" ");
  const same = goesOn && page !== "2";
  if ((last === settings.service) !== same) swapService(settings);
  remember(serviceKey(settings), settings.service + (same ? " 2" : ""));
}

function swapService(settings: Settings): void {
  const other = settings.otherService;
  settings.otherService = settings.service;
  settings.service = other;
}

function serviceKey(settings: Settings): string {
  return "os.service." + settings.packageId;
}

function blocksServices(): boolean {
  try {
    if (typeof tizen === "undefined") return false;
    const key = "http://tizen.org/feature/platform.version";
    return String(tizen.systeminfo.getCapability(key)).startsWith("6.0");
  } catch {
    return false;
  }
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
      colours: settings.colours
    },
    TIZENSHELF_WORDS,
    navigator.language || "en"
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

// The look for an update as a catalog widget opens. One found before any key was pressed asks for an
// answer; a later one only says so.
function offerUpdate(settings: Settings): void {
  const keys = watchKeys();
  const look = function (): void {
    lookForUpdate(
      settings.service,
      function (update) {
        showOffer(settings, update, keys, function () {
          // the app goes on by itself
        });
      },
      function () {
        keys.free();
      }
    );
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

// A site that cannot be in a frame needs DevTools. The TV's app list starts the app without them, and
// sdbd refuses a DevTools start while it runs: the store comes forward with this same screen (its
// app control carries what the screen shows and when it began), this page leaves once the store
// covers it, and its service starts it again with DevTools. The page asks for that before the store
// comes: the service waits for the page to leave, and a covered page has no time left. It cannot be
// left to the store: up to Tizen 6.5 no app may start the service of another package.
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

let retry: ((event: KeyboardEvent) => void) | null = null;

function showFailure(settings: Settings): void {
  // (one failure can follow another before OK: one start is enough)
  if (retry) document.removeEventListener("keydown", retry);
  driven = false;
  const shown = startScreen(settings);
  if (shown) shown.failed(true);
  const again = function (event: KeyboardEvent): void {
    if (event.keyCode !== OK_KEY) return;
    document.removeEventListener("keydown", again);
    if (shown) shown.starting();
    beginDebug(settings);
  };
  document.addEventListener("keydown", again);
  retry = again;
}

// The service brings the app back, or tells the running page, with an error when it could not
// start it with DevTools.
function watchForFailure(settings: Settings): void {
  window.addEventListener("appcontrol", function () {
    if (!launchData().error) return;
    remember(startKey(settings), "");
    // its service ended with that start: OK asks the other one
    chooseService(settings, false);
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

// `since`: when an earlier page of this start began to show the screen.
function startWithDevtools(settings: Settings, since?: number): void {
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
  const shown = startScreen(settings, since);
  if (launchData().error) {
    remember(startKey(settings), "");
    showFailure(settings);
    return;
  }
  if (shown) shown.starting();
  const kept = keptOffer(settings);
  if (kept) {
    showOffer(settings, kept, watchKeys(), function () {
      beginDebug(settings);
    });
  } else beginDebug(settings);
}

// The website in this window, under the start screen until it shows something. An update the app
// heard of while it last ran is offered before.
function openSite(settings: Settings, root: HTMLElement, shown: StartScreen): void {
  let failed = false;
  const open = function (): void {
    failed = false;
    shown.starting();
    prepareSite({
      website: settings.website,
      main: settings.main,
      atDocumentStart: settings.atDocumentStart,
      service: settings.service,
      // Tizen 6.0 tells a loaded service nothing more, and the look for an update has loaded the
      // first one by then. The next page of the app takes this one too (chooseService).
      relauncher: (blocksServices() && settings.otherService) || settings.service,
      name: settings.name,
      words: wordsFor(TIZENSHELF_WORDS, navigator.language || "en"),
      base: settings.base,
      screen: root
    })
      .then(function (site) {
        if (!site) {
          window.removeEventListener("keydown", onKey);
          startWithDevtools(settings);
          return;
        }
        const go = function (): void {
          location.replace(site.address);
        };
        const kept = takeUpdate(site.storage, settings.version);
        if (kept) showOffer(settings, kept, watchKeys(), go);
        else go();
      })
      .catch(function () {
        failed = true;
        shown.failed(true);
      });
  };
  const onKey = function (event: KeyboardEvent): void {
    if (event.keyCode === BACK_KEY) leave();
    if (event.keyCode === OK_KEY && failed) open();
  };
  window.addEventListener("keydown", onKey);
  open();
}

function main(): void {
  const script = ownScript();
  if (!script) return;
  const settings = readSettings(script);
  const since = Number(remember(startKey(settings)) || 0);
  chooseService(settings, since > 0 && !launchData().error);
  if (settings.mode === "notice") {
    mapOldPackage(settings);
    offerUpdate(settings);
    return;
  }
  registerKeys(settings);
  if (settings.mode === "mods" && (since || launchData().error)) {
    startWithDevtools(settings, since);
    return;
  }
  // The first action of a normal launch: start the service, which never assumes another way of starting.
  const shown = startScreen(settings);
  const root = document.getElementById("os-start");
  if (settings.mode === "mods" && shown && root) {
    sendToService(settings.service, "start");
    openSite(settings, root, shown);
    return;
  }
  if (shown) shown.starting();
  let proceeded = false;
  const proceed = function (): void {
    if (proceeded) return;
    proceeded = true;
    if (settings.mode === "app") location.replace(settings.appPath);
    else if (shown) shown.running();
  };
  sendToService(settings.service, "start", proceed);
  setTimeout(proceed, SERVICE_WAIT_MS);
}

main();
