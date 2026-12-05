// SPDX-License-Identifier: GPL-3.0-only
// The page shim every packed app loads: starts the service, registers keys, runs the start screen and shows update notices.

// It is an external script (an inline one did not run on a debug launch) that
// reads its settings from data- attributes of its own script tag. Modes:
// app (forward to the module's page), mods (start screen, then the site, with
// a DevTools relaunch when the entry needs one), service (start screen only)
// and notice (a catalog widget: only the update toast).
//
// The page never reads the shared folder (it has no file privilege): the
// service reads the store's notice file and hands the page what it needs
// through app control, as an `appcontrol` event data item "notice" (a version)
// or, when a relaunch failed, as the data of the launch itself ("error").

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
}

const TOAST_MS = 6000;
// Longer than the slowest `0 debug` (30 s) plus the page loading.
const RELAUNCH_FRESH_MS = 45000;
const SERVICE_WAIT_MS = 1500;
// How long a page waits for its service's answer to a relaunch request before it steps aside anyway.
const ANSWER_WAIT_MS = 1500;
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
  const src = script.getAttribute("src") || "";
  const packageId = get("package");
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
    base: src.slice(0, src.lastIndexOf("/") + 1)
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

function sendToService(settings: Settings, command: string, done?: (ok: boolean) => void): void {
  if (typeof tizen === "undefined") {
    if (done) done(false);
    return;
  }
  try {
    const control = new tizen.ApplicationControl(SERVICE_OPERATION, null, null, null, [
      new tizen.ApplicationControlData("cmd", [command])
    ]);
    tizen.application.launchAppControl(
      control,
      settings.service,
      function () {
        if (done) done(true);
      },
      function () {
        if (done) done(false);
      }
    );
  } catch {
    if (done) done(false);
  }
}

function setStatus(text: string): void {
  const element = document.getElementById("os-status");
  if (element) element.textContent = text;
}

function addStyle(base: string): void {
  if (document.getElementById("os-toast-style")) return;
  const link = document.createElement("link");
  link.id = "os-toast-style";
  link.rel = "stylesheet";
  link.href = base + "toast.css";
  document.head.appendChild(link);
}

function showToast(settings: Settings, version: string): void {
  addStyle(settings.base);
  const toast = document.createElement("div");
  toast.className = "os-toast";
  const mark = document.createElement("img");
  mark.className = "os-toast-mark";
  mark.src = settings.base + "mark.png";
  mark.alt = "";
  const title = document.createElement("b");
  title.textContent = settings.name + " " + version + " is ready";
  const text = document.createElement("span");
  text.textContent = "It installs tonight in quiet hours. Open TizenShelf to install it now.";
  const track = document.createElement("span");
  track.className = "os-toast-track";
  const fill = document.createElement("i");
  fill.style.animationDuration = String(TOAST_MS) + "ms";
  track.appendChild(fill);
  toast.appendChild(mark);
  toast.appendChild(title);
  toast.appendChild(text);
  toast.appendChild(track);
  document.body.appendChild(toast);
  setTimeout(function () {
    if (toast.parentNode) toast.parentNode.removeChild(toast);
  }, TOAST_MS);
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

// The service announces an update through an app control sent to this running app.
function listenForNotices(settings: Settings): void {
  window.addEventListener("appcontrol", function () {
    const version = launchData().notice;
    if (version) showToast(settings, version);
  });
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
  if (typeof tizen === "undefined") {
    finish("fail");
    return;
  }
  try {
    const control = new tizen.ApplicationControl(SERVICE_OPERATION, null, null, null, [
      new tizen.ApplicationControlData("cmd", ["relaunch-debug"])
    ]);
    tizen.application.launchAppControl(
      control,
      settings.service,
      function () {
        setTimeout(function () {
          finish("exit");
        }, ANSWER_WAIT_MS);
      },
      function () {
        finish("fail");
      },
      {
        onsuccess: function (data) {
          const item = data.find((entry) => entry.key === "answer");
          finish(item ? item.value[0] : "exit");
        },
        onfailure: function () {
          finish("exit");
        }
      }
    );
  } catch {
    finish("fail");
  }
}

function startRelaunch(settings: Settings): void {
  const flag = "os.relaunch." + settings.packageId;
  remember(flag, String(new Date().getTime()));
  setStatus("Starting " + settings.name + "…");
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

function main(): void {
  const script = ownScript();
  if (!script) return;
  const settings = readSettings(script);
  if (settings.mode === "notice") {
    listenForNotices(settings);
    sendToService(settings, "start");
    return;
  }
  registerKeys(settings);
  if (isDebugRun(settings)) {
    remember("os.relaunch." + settings.packageId, "");
    waitForSite(settings);
    return;
  }
  listenForNotices(settings);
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
    startRelaunch(settings);
    return;
  }
  // The first action of a normal launch: start the service, which never assumes another way of starting.
  let proceeded = false;
  const proceed = function (): void {
    if (proceeded) return;
    proceeded = true;
    if (settings.mode === "app") location.replace(settings.appPath);
    else if (settings.mode === "mods") location.replace(settings.website);
    else setStatus("Running. You can leave this screen.");
  };
  sendToService(settings, "start", proceed);
  setTimeout(proceed, SERVICE_WAIT_MS);
}

main();
