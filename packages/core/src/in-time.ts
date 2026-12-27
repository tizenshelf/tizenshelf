// SPDX-License-Identifier: GPL-3.0-only
// A time limit for the questions to the TV's own API, which may never call back.

import { codedError } from "./errors";

/** `asked`, or a rejection with the code SDB_TIMEOUT when the TV has not answered after `ms`. */
export function inTime<T>(ms: number, asked: Promise<T>): Promise<T> {
  return Promise.race([
    asked,
    new Promise<never>(function (resolve, reject) {
      const timer = setTimeout(function () {
        reject(codedError("SDB_TIMEOUT", "The TV's API did not answer in time"));
      }, ms);
      const answered = function (): void {
        clearTimeout(timer);
      };
      asked.then(answered, answered);
    })
  ]);
}
