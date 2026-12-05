// SPDX-License-Identifier: GPL-3.0-only
// The page's first script, before page.js: on a cold start the service takes seconds to come up,
// so it is asked to start now, while the browser is still reading page.js, not once page.js has
// run and found it silent. A service that answers (anything at all) is left alone; page.js then
// proves who answered (api.ts). Nothing here may stop the page: every failure is ignored.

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
