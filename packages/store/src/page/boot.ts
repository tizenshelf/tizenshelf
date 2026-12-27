// SPDX-License-Identifier: GPL-3.0-only
// The page's only script in index.html. It loads page.js, and before that asks the service to
// start: on a cold start the service takes seconds to come up, so it is asked now, while the
// browser is still reading page.js, not once page.js has run and found it silent. A service that
// answers (anything at all) is left alone; page.js then proves who answered (api.ts). Nothing here
// may stop the page: every failure is ignored.
//
// A store opened only for a mod's start (app-start.ts) loads neither until that start screen goes,
// and most often it leaves before: the TV shows an app only after its page's load event, and
// shows its own loader until then, so page.js in that load cost the start screen seconds on a TV.
//
// It also loads the update screen (updater.js, a file of its own), when the store starts after it
// updated itself, when an app's offer opened it, when its own update begins, or when there is an
// update to ask about.

import { asked, hostWindow, SELF, UPDATING } from "./updater-host";
import { BASE, freshNonce, SERVICE_ID } from "./address";
import { afterStart, takeOverStart } from "./app-start";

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

let loaded = false;
function loadUpdater(): void {
  if (loaded) return;
  loaded = true;
  const script = document.createElement("script");
  script.src = "updater.js";
  document.head.appendChild(script);
}
function loadIfAsked(): void {
  if (asked().packageId) loadUpdater();
}

const host: NonNullable<ReturnType<typeof hostWindow>["__osHost"]> = {
  attach: function (store, router) {
    host.store = store;
    host.router = router;
    store.subscribe(function () {
      const view = store.view();
      // (the store's own removal, of its updater, has no screen)
      const own =
        SELF in view.jobs && view.jobs[SELF].kind === "update" && view.jobs[SELF].step !== "queued";
      if (own || view.state?.apps.some((app) => app.ask)) loadUpdater();
    });
  }
};
hostWindow().__osHost = host;
window.addEventListener("appcontrol", loadIfAsked);
window.addEventListener("appcontrol", function () {
  takeOverStart();
});
takeOverStart(true);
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
  // no storage: the usual start
}

afterStart(function () {
  try {
    const probe = new XMLHttpRequest();
    const nonce = freshNonce();
    probe.open("GET", BASE + "/whoami?nonce=" + nonce);
    probe.timeout = 1000;
    probe.onload = function () {
      host.hello = { nonce: nonce, text: probe.responseText };
    };
    probe.onerror = startService;
    probe.ontimeout = startService;
    probe.send();
  } catch {
    startService();
  }
  // The font, before the page asks for it: come after the first picture, it had a TV draw all of
  // that again. (A preload link does not do it: a TV's page is a file, and its font is read twice.)
  const fonts = (document as Partial<Document>).fonts;
  if (fonts) fonts.load("30px Overpass").catch(() => undefined);
  const page = document.createElement("script");
  page.src = "page.js";
  document.body.appendChild(page);
});
