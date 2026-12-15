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
  oldPackage: string;
}

// The page asks its service again this long after each answer, while the store looks: 20 s in all.
const LOOK_AGAIN_MS = [2000, 3000, 5000, 10000];
const STORE_SERVICE = "TizenShelf.Svc";
// Longer than the slowest `0 debug` (30 s) plus the page loading.
const RELAUNCH_FRESH_MS = 45000;
const SERVICE_WAIT_MS = 1500;
// How long a page waits for its service's answer to a relaunch request before it steps aside anyway.
// The TV hands the answer over 1.0 s after the request, 1.9 s when the request starts the service;
// the answer carries the update to offer next time, so a page that leaves sooner loses it.
const ANSWER_WAIT_MS = 5000;
const OK_KEY = 13;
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
    oldPackage: get("old-package")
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

// The start screen is hidden until a status shows it (start.css): a site mod opened from the TV's
// app list steps aside for its DevTools relaunch with none, so the person sees it once, not twice.
function setStatus(text: string): void {
  const element = document.getElementById("os-status");
  if (!element) return;
  element.textContent = text;
  document.body.className = "shown";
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
function showOffer(
  settings: Settings,
  update: { version: string; language: string },
  keys: Keys,
  later: () => void
): void {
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

// Asks the service for the DevTools relaunch and hands on its answer: "exit" (step aside, it
// relaunches this app), "attach" (it has just launched this very page with DevTools: stay) or
// "fail" (the service could not be asked). A service that does not answer in time means "exit".
function askRelaunch(settings: Settings, done: (answer: string) => void): void {
  let answered = false;
  const finish = function (answer: string): void {
    if (answered) return;
    answered = true;
    done(answer);
  };
  sendToService(
    settings.service,
    "relaunch-debug",
    function (ok) {
      if (!ok) finish("fail");
      else
        setTimeout(function () {
          finish("exit");
        }, ANSWER_WAIT_MS);
    },
    function (answer) {
      keepOffer(settings, answer);
      finish(answer[0] || "exit");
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

function offerFirst(settings: Settings, then: () => void): void {
  const key = "os.offer." + settings.packageId;
  const kept = (remember(key) || "").split(" ");
  remember(key, "");
  // Offline it could not be had; and it may be in place by now.
  if (!kept[0] || kept[0] === settings.version || !navigator.onLine) {
    then();
    return;
  }
  remember(key + ".shown", kept[0]);
  showOffer(settings, { version: kept[0], language: kept[1] }, watchKeys(), then);
}

function startRelaunch(settings: Settings): void {
  const flag = "os.relaunch." + settings.packageId;
  remember(flag, String(new Date().getTime()));
  askRelaunch(settings, function (answer) {
    if (answer === "fail") {
      remember(flag, "");
      showFailure(settings);
      return;
    }
    if (answer === "attach") {
      // The store started this app with DevTools itself: the service is about to drive this page.
      remember(flag, "");
      waitForSite(settings);
      return;
    }
    // sdbd refuses a debug start while the app runs, so the app steps aside.
    try {
      if (typeof tizen !== "undefined") tizen.application.getCurrentApplication().exit();
    } catch {
      showFailure(settings);
    }
  });
}

// A page that DevTools is about to drive: the start screen stays until the site replaces it, and
// offers a retry if nothing comes.
function waitForSite(settings: Settings): void {
  setStatus("Starting " + settings.name + "…");
  setTimeout(function () {
    showFailure(settings);
  }, RELAUNCH_FRESH_MS);
}

function showFailure(settings: Settings): void {
  setStatus("Could not start. Press OK to try again.");
  const retry = function (event: KeyboardEvent): void {
    if (event.keyCode !== OK_KEY) return;
    document.removeEventListener("keydown", retry);
    setStatus("Starting " + settings.name + "…");
    startRelaunch(settings);
  };
  document.addEventListener("keydown", retry);
}

// A fresh flag means the service has just relaunched this app with DevTools and
// is about to drive this very page. Such a page must not touch the service.
function isDebugRun(settings: Settings): boolean {
  if (settings.mode !== "mods" || !settings.debugStart) return false;
  const stamp = Number(remember("os.relaunch." + settings.packageId) || 0);
  return stamp > 0 && new Date().getTime() - stamp < RELAUNCH_FRESH_MS;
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
  if (isDebugRun(settings)) {
    remember("os.relaunch." + settings.packageId, "");
    waitForSite(settings);
    return;
  }
  const data = launchData();
  if (data.error) {
    // The service could not relaunch us with DevTools and brought the app back.
    remember("os.relaunch." + settings.packageId, "");
    showFailure(settings);
    return;
  }
  // A site mod that needs DevTools asks its service for the relaunch at once: that request starts
  // the service too, and this page steps aside as soon as it is sent, one app control earlier.
  if (settings.mode === "mods" && settings.debugStart) {
    offerFirst(settings, function () {
      startRelaunch(settings);
    });
    return;
  }
  // The first action of a normal launch: start the service, which never assumes another way of starting.
  setStatus("Starting " + settings.name + "…");
  let proceeded = false;
  const proceed = function (): void {
    if (proceeded) return;
    proceeded = true;
    if (settings.mode === "app") location.replace(settings.appPath);
    else if (settings.mode === "mods") location.replace(settings.website);
    else setStatus("Running. You can leave this screen.");
  };
  sendToService(settings.service, "start", proceed);
  setTimeout(proceed, SERVICE_WAIT_MS);
}

main();
