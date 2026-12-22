// SPDX-License-Identifier: GPL-3.0-only
// The computers that may send apps to this TV (`tizenshelf dev` and `preview`). A computer asks
// once, while the page "From a computer" is open, and a person at the TV says yes: both show the
// same four characters. It then has a secret of its own for 30 days; the TV keeps only its hash.
// The code that the TV shows for a phone counts as that yes.
// One question at a time. Ten that were wrong, refused or not answered end the asking until the
// page is opened again.

import * as crypto from "crypto";
import { codedError } from "@tizenshelf/core/dist/errors";
import type { ComputerAsk, ComputerView, LogLine } from "../page/state-types";
import { randomCode } from "./phone-server";
import { createRemembered } from "./remembered";
import { contains, plain } from "./util";

export const ASK_MS = 2 * 60 * 1000;
/** The page says that it is open again every few minutes; a page that is gone does not. */
export const OPEN_MS = 10 * 60 * 1000;
const MAX_WRONG = 10;
const MAX_LINES = 200;
const LEVELS = ["log", "info", "warn", "error", "key", "start"];

type Answer = { state: "waiting" | "refused" | "gone" } | { state: "allowed"; secret: string };

export interface Computers {
  /** The page "From a computer" opened (said again while it stays open) or closed. */
  open: (on: boolean) => void;
  isOpen: () => boolean;
  /** Ten tries went wrong: closed until the page is opened again. */
  ended: () => boolean;
  /** A computer without a secret asks; throws when it may not. */
  ask: (name: string, address: string) => { ask: string; code: string };
  /** What became of the question; the secret of a yes is given once. */
  answerTo: (ask: string) => Answer;
  question: () => ComputerAsk | null;
  answer: (id: string, allow: boolean) => void;
  /** The computer gave the TV's code: `right` or not; resolves with its secret. */
  withCode: (name: string, right: boolean) => string;
  /** Whether a remembered computer has this secret. */
  knows: (secret: string) => boolean;
  list: () => ComputerView[];
  forget: () => void;
  /** Lines of `app`, for its page. */
  log: (app: unknown, lines: unknown) => void;
  lines: () => LogLine[];
}

export function createComputers(d: {
  file: string;
  now: () => Date;
  /** Something the page shows changed. */
  changed: () => void;
}): Computers {
  const known = createRemembered(d.file, d.now);
  let openUntil = -Infinity;
  let wrong = 0;
  let asked: (ComputerAsk & { secret: string; state: "waiting" | "allowed" | "refused" }) | null =
    null;
  let lines: LogLine[] = [];

  const now = function (): number {
    return d.now().getTime();
  };
  const isOpen = function (): boolean {
    return now() < openUntil && wrong < MAX_WRONG;
  };
  // A question that nobody answered counts as a refused one.
  const settle = function (): void {
    if (asked?.state !== "waiting" || Date.parse(asked.expires) > now()) return;
    wrong += 1;
    asked = null;
  };
  const checkOpen = function (): void {
    settle();
    if (wrong >= MAX_WRONG) throw codedError("TOO_MANY", "Open the page on the TV again");
    if (!isOpen()) throw codedError("COMPUTER_CLOSED", "The page is not open on the TV");
  };
  const remember = function (name: string): string {
    const secret = known.add(name);
    d.changed();
    return secret;
  };
  return {
    open: function (on) {
      const was = now() < openUntil;
      openUntil = on ? now() + OPEN_MS : -Infinity;
      if (on && !was) wrong = 0;
      if (!on) asked = null;
    },
    isOpen: isOpen,
    ended: function () {
      return now() < openUntil && wrong >= MAX_WRONG;
    },
    ask: function (name, address) {
      checkOpen();
      if (asked?.state === "waiting") {
        throw codedError("COMPUTER_BUSY", "Another computer asks at the moment");
      }
      const id = crypto.randomBytes(16).toString("hex");
      asked = {
        // (the page answers by this id; the computer's own token is another)
        id: crypto.randomBytes(8).toString("hex"),
        name: plain(name, 40) || "?",
        address: address,
        code: randomCode(),
        expires: new Date(now() + ASK_MS).toISOString(),
        secret: id,
        state: "waiting"
      };
      d.changed();
      return { ask: id, code: asked.code };
    },
    answerTo: function (ask) {
      settle();
      if (asked?.secret !== ask) return { state: "gone" };
      const state = asked.state;
      if (state === "waiting") return { state: state };
      const name = asked.name;
      asked = null;
      return state === "refused" ? { state: state } : { state: state, secret: remember(name) };
    },
    question: function () {
      settle();
      if (asked?.state !== "waiting") return null;
      const { id, name, address, code, expires } = asked;
      return { id: id, name: name, address: address, code: code, expires: expires };
    },
    answer: function (id, allow) {
      settle();
      if (asked?.id !== id || asked.state !== "waiting") {
        throw codedError("COMPUTER_GONE", "That computer does not ask any more");
      }
      asked.state = allow ? "allowed" : "refused";
      if (!allow) wrong += 1;
      d.changed();
    },
    withCode: function (name, right) {
      checkOpen();
      if (right) return remember(name);
      wrong += 1;
      if (wrong >= MAX_WRONG) d.changed();
      throw codedError("BAD_CODE", "That is not the code the TV shows");
    },
    knows: function (secret) {
      return known.find(secret) !== null;
    },
    list: function () {
      return known.list().map(function (computer) {
        return {
          id: computer.id,
          name: computer.name,
          added: computer.added,
          until: computer.until
        };
      });
    },
    forget: function () {
      asked = null;
      known.forget();
      d.changed();
    },
    log: function (app, given) {
      if (!Array.isArray(given)) throw codedError("BAD_REQUEST", "lines is not a list");
      // (none: the computer only says that it is there)
      if (!given.length) return;
      const fresh = (given as unknown[]).slice(0, 50).map(function (item): LogLine {
        const line = (item ?? {}) as { level?: unknown; text?: unknown };
        const level = String(line.level);
        return {
          app: plain(app, 44),
          at: d.now().toISOString(),
          level: contains(LEVELS, level) ? level : "log",
          text: plain(line.text, 500)
        };
      });
      lines = lines.concat(fresh).slice(-MAX_LINES);
      d.changed();
    },
    lines: function () {
      return lines;
    }
  };
}
