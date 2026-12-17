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
import { openSite } from "./open-site";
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
  /** A site mod's script, from the package's root. */
  main: string;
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
// not driven (DevTools took another page, or the service stopped) and the start failed.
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
    main: get("main"),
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
  const reply = answered && {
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
// ready() is that call, and the only one. Every way a start goes ends in it once what shows next is
// drawn: this page's own screen after its first frame, or the site's window after it has painted
// (its first frame is white otherwise). A start that ends with the app leaving takes the launch
// screen with it.
let isReady = false;
let readyTimer: ReturnType<typeof setTimeout> | undefined;
let pageDrawn = false;
let afterFirstFrame = function (): void {
  // nothing waits for it
};
// The site's window may open: this page's screen does not show at its first frame.
let holdForSite = false;
function ready(why: string): void {
  if (isReady) return;
  isReady = true;
  clearTimeout(readyTimer);
  // the emulator proofs read this from the TV's log
  console.log("tizenshelf: ready " + why);
  try {
    localStorage.setItem(LAUNCH_SCREEN_WENT, appContext());
    localStorage.removeItem(LAUNCH_SCREEN_UP);
  } catch {
    // every later load in this app is then taken for a first one
  }
  try {
    (window.screen as unknown as { show(): void }).show();
  } catch {
    // a TV without the launch screen's extension shows the page as it is
  }
}

// This page's own screen is what shows next: at its first frame, or now when that is drawn.
function showPage(why: string): void {
  holdForSite = false;
  if (pageDrawn) ready(why);
}

function watchFirstFrame(): void {
  window.addEventListener("load", function () {
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        pageDrawn = true;
        if (!holdForSite) ready("page");
        afterFirstFrame();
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
  screen = drawStartIn(root, settings, since);
  return screen;
}

function drawStartIn(root: HTMLElement, settings: Settings, since?: number): StartScreen {
  if (typeof tizen !== "undefined")
    fontNow(tizen.filesystem, "wgt-package/tizenshelf/overpass.woff2", root.ownerDocument);
  return drawStart(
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
}

// The keys of `target` (this page, or the site's window), watched before any of its own scripts
// can ask for them: until the offer holds them they go by, and the first one is noticed.
function watchKeys(target: Window = window): Keys {
  let holder: ((event: KeyboardEvent) => void) | null = null;
  let pressed = false;
  const onKey = function (event: Event): void {
    if (holder) holder(event as KeyboardEvent);
    else pressed = true;
  };
  const names = ["keydown", "keypress", "keyup"];
  names.forEach(function (name) {
    target.addEventListener(name, onKey, true);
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
        try {
          target.removeEventListener(name, onKey, true);
        } catch {
          // the site's window has gone on to the site, and its listeners with it
        }
      });
    }
  };
}

// Shows the offer of an update (offer.ts) in `doc`, this page's by default; `later` runs when the
// app goes on as it is.
function showOffer(
  settings: Settings,
  update: Update,
  keys: Keys,
  later: () => void,
  doc?: Document
): void {
  (window as unknown as { __tizenshelfOffer?: Offer }).__tizenshelfOffer = {
    doc: doc,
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
  sendToService(
    settings.service,
    "begin",
    function (ok) {
      if (!ok) done("fail");
    },
    function (answer) {
      keepOffer(settings, answer);
      done(answer[0] || "fail");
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
// the store has the app started again with DevTools. Every step waits for the one before it.
//
// A page DevTools does not drive is of no use behind another app: it leaves when it is hidden (the
// store covers it, or Home), so the next start is a new one and nothing waits for it to leave.
let driven = false;
let asking = false;
// The site's window is open: this page is behind it, and stays until the window goes hidden.
let opened = false;
// The site's window closed at Home: the site starts again when this page shows again.
let startAgain: (() => void) | null = null;
function beginDebug(settings: Settings): void {
  asking = true;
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
  startAs(settings, answer);
}

function startAs(settings: Settings, answer: string): void {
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
      handToStore(settings, icon);
    });
    return;
  }
  remember(startKey(settings), "");
  showFailure(settings);
}

// A site mod's start without DevTools: once this page has drawn its first frame (a window opened
// before it stays black on Tizen 6.0), the site opens in a window of its own and this page adds the
// mod's script to it (open-site.ts). The service is asked at the same time, as for the DevTools
// start: a page that DevTools drives, or one that must leave, closes the window and does as before;
// when the window cannot be opened or reached, the start goes on the DevTools way with the answer.
// An update kept for this start is offered first where the next screen is: over the start screen
// in the site's window, before the site loads in it, so no window opens over a screen already
// shown; on this page when no window opens.
// `hiddenUnderOwn`: this page is hidden under this app's own launch screen (launchScreenUp), so it
// draws no frame and does not wait for one; the launch screen covers the window as it opens.
function beginOpen(settings: Settings, kept: Update | null, hiddenUnderOwn: boolean): void {
  let update = kept;
  let offering = false;
  let script: string | null = null;
  let styles: string | null = null;
  let answer: string | null = null;
  let site: "waiting" | "open" | "failed" | "not opened" | "decided" = "waiting";
  let waitingForPaint = false;
  let paintWaited = false;
  let closeSite = function (): void {
    // nothing open
  };
  const ask = function (): void {
    asking = true;
    askToBegin(settings, function (given) {
      asking = false;
      answer = given;
      decide();
    });
  };
  const offer = function (keys: Keys, doc: Document | undefined, then: () => void): void {
    const asked = update;
    update = null;
    if (!asked) {
      then();
      return;
    }
    offering = true;
    showOffer(
      settings,
      asked,
      keys,
      function () {
        offering = false;
        ask();
        then();
      },
      doc
    );
  };
  const decide = function (): void {
    if (offering || answer === null || site === "waiting" || site === "decided") return;
    if (site === "open" && answer !== "attach" && answer !== "leave") return;
    closeSite();
    opened = false;
    if (answer !== "leave") showPage("start");
    if (site === "failed") startAs(settings, answer);
    else answered(settings, answer);
    site = "decided";
  };
  const open = function (): void {
    // once: a hidden page's first frame comes after its window opened
    if (site !== "waiting" || script === null || styles === null || waitingForPaint) return;
    if (!pageDrawn && !hiddenUnderOwn) return;
    const painted = paintSeen();
    if (painted === null && !paintWaited && !document.hidden) {
      waitingForPaint = true;
      waitForPaint(function () {
        waitingForPaint = false;
        paintWaited = true;
        open();
      });
      return;
    }
    if (
      (document.hidden && !hiddenUnderOwn) ||
      !script ||
      answer === "attach" ||
      answer === "leave" ||
      !painted
    ) {
      site = "not opened";
      if (answer !== "leave") {
        showPage("start");
        if (!document.hidden) {
          offer(watchKeys(), undefined, decide);
          return;
        }
      }
    } else if (!navigator.onLine) {
      // The window would show the browser's error page: the failure here instead; OK tries again.
      site = "decided";
      showFailure(settings);
      showPage("offline");
    } else {
      site = "open";
      opened = true;
      const css = styles;
      closeSite = openSite(settings.website, script, {
        // The same start screen, going on where this page's had got to, until the site draws.
        draw: function (doc, go) {
          doc.write("<!doctype html><html><head></head><body></body></html>");
          doc.close();
          const base = doc.createElement("base");
          base.href = settings.base;
          const style = doc.createElement("style");
          style.textContent = css;
          doc.head.appendChild(base);
          doc.head.appendChild(style);
          const root = doc.createElement("div");
          root.id = "os-start";
          doc.body.appendChild(root);
          drawStartIn(root, settings, shownAt).starting();
          if (!update) {
            go();
            return;
          }
          offer(watchKeys(doc.defaultView || window), doc, function () {
            go();
            decide();
          });
        },
        painted: function () {
          ready("site");
        },
        // Nothing of this page shows again: Back out of the site passes it on the way to Home.
        added: function () {
          const root = document.getElementById("os-start");
          if (root) root.innerHTML = "";
        },
        failed: function () {
          site = "failed";
          // an offer not shown yet comes on this page, before the DevTools way
          if (update) showPage("offer");
          offer(watchKeys(), undefined, decide);
        },
        // Back at the site's first screen: the app leaves, as it does on later TVs
        closed: leave,
        // Home: only the window closes. The TV shows this page when the app is opened again,
        // and the site starts again from there, as at a first start.
        hidden: function () {
          closeSite();
          opened = false;
          startAgain = function () {
            startAgain = null;
            // no launch screen covers an app opened again: the start screen says what happens
            settings.launchScreen = false;
            const root = document.getElementById("os-start");
            if (root) root.innerHTML = "";
            screen = null;
            const shown = startScreen(settings);
            if (shown) shown.starting();
            beginOpen(settings, keptOffer(settings), false);
          };
        }
      });
    }
    decide();
  };
  readPackageFile(settings.base + "../" + settings.main, function (text) {
    script = text;
    open();
  });
  readPackageFile(settings.base + "start.css", function (text) {
    styles = text;
    open();
  });
  holdForSite = true;
  afterFirstFrame = open;
  // the service hears of this start once the offer has had its answer, as before the site's window
  if (!update) ask();
}

// Whether the TV's launch screen covers this start, so the site's window can open under it. The
// window's first frames are not drawn on every TV (white on Tizen 3.0 to 5.0, black on 6.0), and
// only the launch screen hides them. A package without it (Tizen 3.0, whose launch screen never
// goes) has none. Nor has this page when the runtime loads it again in the running app after the
// launch screen went (Tizen 4.0 to 6.0 do so when the app is started again: they close the site's
// window first): ready() keeps the app's process id (its context) in the local storage, and a load
// in the same process finds it. A mark in the session storage did not last on Tizen 4.0: the load again
// in the same process found none and opened the window over the site, white. Such a start takes the
// DevTools way. A load again while the launch
// screen is still up (started twice at once) is covered.
// A cold start that gets the process id of the last start (after the TV restarts) takes the
// DevTools way too: no flash, only the slower start.
const LAUNCH_SCREEN_WENT = "os.launch-screen-went";
function coveredStart(settings: Settings): boolean {
  if (!settings.launchScreen) return false;
  try {
    const went = localStorage.getItem(LAUNCH_SCREEN_WENT);
    return !went || went !== appContext();
  } catch {
    // no local storage: every start is a first one
    return true;
  }
}

// Whether this process's launch screen is still up: kept by the first load of a covered start and
// cleared by ready(). Tizen 9 may load the page again hidden when the app is started twice at once
// (it closes the first load's window and does not show the app's own again); such a load is still
// under this app's launch screen, so its window opens as a visible load's does. A start in the
// background is a new process and never matches. The mark is "<process> <time>" and holds only for
// READY_LATEST_MS: a process ended before ready() (the TV turned off under the launch screen) leaves
// its mark, and a TV that starts again can give the same process id to a start in the background.
const LAUNCH_SCREEN_UP = "os.launch-screen-up";
function launchScreenMark(): string {
  return appContext() + " " + String(Date.now());
}
function launchScreenUp(): boolean {
  const mark = (remember(LAUNCH_SCREEN_UP) || "").split(" ");
  const age = Date.now() - Number(mark[1]);
  return mark[0] === appContext() && age >= 0 && age < READY_LATEST_MS;
}

// Whether this runtime shows when the site's window has painted; null: no paint entry yet. One
// with Paint Timing that gives this page no paint entry (Tizen 5.5 to 7) gives none to the window
// either, and no other signal there comes after the window's first frame is on the screen: such a
// start takes the DevTools way. A runtime with no Paint Timing (Tizen 3.0, 4.0) counts frames.
// Tizen 9 gives no entry to this page when it loads it again under the launch screen (the app
// started a second time), but does to the window: an entry seen by an earlier load counts. Tizen 9
// may also record the entry after the page's first frame (waitForPaint).
const PAINTS = "os.paints";
function paintSeen(): boolean | null {
  const own = window as Window & { PerformancePaintTiming?: unknown };
  if (!own.PerformancePaintTiming) return true;
  if (own.performance.getEntriesByType("paint").length === 0)
    return remember(PAINTS) === "1" ? true : null;
  remember(PAINTS, "1");
  return true;
}

// Calls `then` once the page's paint entry is recorded, or after PAINT_WAIT_MS without one. On
// a Tizen 9 TV the entry came after the first frame on the first start after an install, and
// that start took the DevTools way (the app started three times).
const PAINT_WAIT_MS = 600;
function waitForPaint(then: () => void): void {
  let done = false;
  let observer: PerformanceObserver | null = null;
  const finish = function (): void {
    if (done) return;
    done = true;
    clearTimeout(timer);
    if (observer) observer.disconnect();
    then();
  };
  const timer = setTimeout(finish, PAINT_WAIT_MS);
  try {
    observer = new PerformanceObserver(finish);
    observer.observe({ entryTypes: ["paint"] });
  } catch {
    // no observer: the wait ends with the timer
  }
}

// The id of this app's process ("" off the TV): a load again in the running app has the same.
function appContext(): string {
  try {
    return typeof tizen !== "undefined" ? tizen.application.getCurrentApplication().contextId : "";
  } catch {
    return "";
  }
}

// A file of this package as text; "" when it cannot be read.
function readPackageFile(url: string, done: (text: string) => void): void {
  try {
    const request = new XMLHttpRequest();
    request.open("GET", url);
    request.onload = function (): void {
      done(request.responseText || "");
    };
    request.onerror = function (): void {
      done("");
    };
    request.send();
  } catch {
    done("");
  }
}

function leave(): void {
  try {
    if (typeof tizen !== "undefined") tizen.application.getCurrentApplication().exit();
  } catch {
    // the TV ends it with its own key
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
    tizen.application.launchAppControl(
      new tizen.ApplicationControl("http://tizen.org/appcontrol/operation/view", null, null, null, [
        new tizen.ApplicationControlData("start", [settings.packageId]),
        new tizen.ApplicationControlData("name", [settings.name]),
        new tizen.ApplicationControlData("entry", [settings.entry]),
        new tizen.ApplicationControlData("since", [String(shownAt)]),
        // this handover's own name: the store takes each one once (since may repeat: page 2
        // clears its copy, but a page that ends at once may not have written that yet)
        new tizen.ApplicationControlData("id", [
          new Date().getTime().toString(36) + Math.random().toString(36).slice(2, 10)
        ]),
        new tizen.ApplicationControlData("colours", [settings.colours]),
        new tizen.ApplicationControlData("icon", [icon])
      ]),
      STORE_APP,
      function () {
        // the page leaves once the store covers it
      },
      function () {
        remember(startKey(settings), "");
        showFailure(settings);
      }
    );
  } catch {
    remember(startKey(settings), "");
    showFailure(settings);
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
      if (isReady) return;
      showFailure(settings);
      showPage("fault");
    };
    window.addEventListener("error", fault);
    window.addEventListener("unhandledrejection", fault);
    const since = Number(remember(startKey(settings)) || 0);
    watchForFailure(settings);
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden && startAgain) startAgain();
      else if (document.hidden && !driven && !asking && !opened && !startAgain) leave();
    });
    // Back on the start screen ends this start: the TV shows where the person came from.
    window.addEventListener("keydown", function (event) {
      if (event.keyCode !== BACK_KEY) return;
      remember(startKey(settings), "");
      leave();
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
    if (coveredStart(settings)) {
      // read before this load keeps the mark: a first load hidden is a start in the background
      const hiddenUnderOwn = document.hidden && launchScreenUp();
      remember(LAUNCH_SCREEN_UP, launchScreenMark());
      beginOpen(settings, kept, hiddenUnderOwn);
    } else if (kept) {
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
