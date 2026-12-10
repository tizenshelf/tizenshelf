// SPDX-License-Identifier: GPL-3.0-only
// The page's first script, before page.js: on a cold start the service takes seconds to come up,
// so it is asked to start now, while the browser is still reading page.js, not once page.js has
// run and found it silent. A service that answers (anything at all) is left alone; page.js then
// proves who answered (api.ts). Nothing here may stop the page: every failure is ignored.

//
// It also loads the update screen (updater.js, a file of its own), when the store starts after it
// updated itself, when an app's offer opened it, when its own update begins, or when there is an
// update to ask about; and, for page.js, the panes of Settings (settings.js) when Settings opens.

import { asked, hostWindow, SELF, UPDATING } from "./updater-host";
import { BASE, SERVICE_ID } from "./address";

interface TizenStart {
  application?: {
    launchAppControl(control: object, appId: string, ok?: () => void, err?: () => void): void;
  };
  ApplicationControl?: new (op: string, uri: null, mime: null, cat: null, data: object[]) => object;
  ApplicationControlData?: new (key: string, value: string[]) => object;
}

function startService(): void {
  const api = (window as unknown as { tizen?: TizenStart }).tizen;
  if (!api?.application || !api.ApplicationControl || !api.ApplicationControlData) return;
  try {
    api.application.launchAppControl(
      new api.ApplicationControl(
        "http://tizen.org/appcontrol/operation/service",
        null,
        null,
        null,
        [new api.ApplicationControlData("cmd", ["start"])]
      ),
      SERVICE_ID,
      function () {
        // started
      },
      function () {
        // page.js asks again
      }
    );
  } catch {
    // page.js asks again
  }
}

const loaded: Record<string, boolean> = {};
function load(file: string, done?: () => void, failed?: () => void): void {
  if (loaded[file]) return;
  loaded[file] = true;
  const script = document.createElement("script");
  script.src = file;
  if (done) script.onload = done;
  script.onerror = function () {
    loaded[file] = false;
    if (failed) failed();
  };
  document.head.appendChild(script);
}
function loadUpdater(): void {
  load("updater.js");
}
function loadIfAsked(): void {
  if (asked().packageId) loadUpdater();
}

const host: NonNullable<ReturnType<typeof hostWindow>["__osHost"]> = {
  load: load,
  attach: function (store, router) {
    host.store = store;
    host.router = router;
    store.subscribe(function () {
      const view = store.view();
      const own = SELF in view.jobs && view.jobs[SELF].step !== "queued";
      if (own || view.state?.apps.some((app) => app.ask)) loadUpdater();
    });
  }
};
hostWindow().__osHost = host;
window.addEventListener("appcontrol", loadIfAsked);
window.addEventListener(
  "keydown",
  function () {
    if (document.querySelector("#root .os-scr")) host.moved = true;
  },
  true
);
loadIfAsked();
try {
  if (localStorage.getItem(UPDATING)) loadUpdater();
} catch {
  // no storage: the usual splash
}

try {
  const probe = new XMLHttpRequest();
  probe.open("GET", BASE + "/whoami?nonce=boot");
  probe.timeout = 1000;
  probe.onerror = startService;
  probe.ontimeout = startService;
  probe.send();
} catch {
  startService();
}
