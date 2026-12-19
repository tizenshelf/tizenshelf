// SPDX-License-Identifier: GPL-3.0-only
// What the pages of a packed app ask of the TV: a message to a service, and the app's end.

const SERVICE_OPERATION = "http://tizen.org/appcontrol/operation/service";

/** Sends `command` to a service; `answered` gets its answer, empty when none came. */
export function sendToService(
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

/** Ends the app. */
export function leave(): void {
  try {
    if (typeof tizen !== "undefined") tizen.application.getCurrentApplication().exit();
  } catch {
    // the TV ends it with its own key
  }
}
