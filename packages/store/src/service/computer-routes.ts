// SPDX-License-Identifier: GPL-3.0-only
// What a computer may ask on the phone page's port, under the fixed path /computer (the tizenshelf
// command line finds the TV by it). docs/architecture.md has the whole exchange:
//
//   GET  /computer          {v, testing, open}: whether a computer may ask now
//   POST /computer          {name, code?} -> {secret} with the TV's code, else {ask, code}
//   GET  /computer/ask      header X-TizenShelf-Ask -> {state, secret?}
//   with the header "Authorization: TizenShelf <secret>":
//   POST /computer/dev      a module that the computer serves -> {id}
//   POST /computer/widget   the bytes of a .wgt -> {id}
//   POST /computer/preview  {entry} -> {id}
//   POST /computer/log      {id, lines: [{level, text}]}
//   GET  /computer/job?id=  {state, step?, percent?, code?, port?}
//
// No route takes a path, and a page in a browser cannot use any: a request with an Origin is refused.

import * as http from "http";
import { codedError } from "@tizenshelf/core/dist/errors";
import type { AppsStore } from "./apps";
import type { Computers } from "./computers";
import type { DevApps } from "./dev-apps";
import { ipOf, readBody, readBytes, send } from "./phone-server";
import type { Queue } from "./queue";
import type { Testing } from "./testing";
import { contains } from "./util";

const MAX_ENTRY = 64 * 1024;
const MAX_LOG = 64 * 1024;
/** The catalog's largest package has 34 MB; the TV holds a widget in memory while it packs it. */
const MAX_WIDGET = 64 * 1024 * 1024;
const JOB_ID = /^(dev-|try_pc-)[a-z0-9-]{1,40}$/;
/** Home networks only (RFC 1918), and the TV itself. */
const HOME = /^(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;
const CLOSED = ["COMPUTER_CLOSED", "TESTING_OFF", "BAD_CODE"];

export interface ComputerRoutesDeps {
  testing: Pick<Testing, "on" | "computers" | "fromComputer">;
  devApps: Pick<DevApps, "request" | "requestWidget" | "devtools">;
  queue: Pick<Queue, "list" | "failures">;
  apps: AppsStore;
  /** A remembered computer asked something. */
  used: () => void;
}

/** Whether `code` is the one the TV shows; a wrong one counts against its address. */
export type CodeCheck = (request: http.IncomingMessage, code: string) => boolean;
export type ComputerRoutes = (
  request: http.IncomingMessage,
  response: http.ServerResponse,
  codeIsRight: CodeCheck
) => Promise<void>;

function statusOf(code: string): number {
  if (contains(CLOSED, code)) return 403;
  if (code === "TOO_MANY") return 429;
  if (code === "NOT_PAIRED") return 401;
  if (code === "NOT_FOUND") return 404;
  return code === "JOB_RUNNING" || code === "COMPUTER_BUSY" ? 409 : 400;
}

export function createComputerRoutes(d: ComputerRoutesDeps): ComputerRoutes {
  const computers: Computers = d.testing.computers;
  let uploading = false;

  const greet = function (request: http.IncomingMessage, codeIsRight: CodeCheck): Promise<object> {
    return readBody(request).then(function (body) {
      const name = typeof body.name === "string" ? body.name : "";
      if (typeof body.code !== "string") return computers.ask(name, ipOf(request));
      // (asked first whether it may: a closed page takes no code)
      if (!computers.isOpen()) return { secret: computers.withCode(name, false) };
      return { secret: computers.withCode(name, codeIsRight(request, body.code)) };
    });
  };
  const widget = function (request: http.IncomingMessage): Promise<string> {
    if (uploading) throw codedError("JOB_RUNNING", "Another app is on its way to the TV");
    uploading = true;
    const done = function (): void {
      uploading = false;
    };
    const read = readBytes(request, MAX_WIDGET);
    read.then(done, done);
    return read.then(d.devApps.requestWidget);
  };
  const job = function (id: string): object {
    if (!JOB_ID.test(id)) throw codedError("BAD_REQUEST", "id is not one of a computer's apps");
    const active = d.queue.list().find(function (item) {
      return item.entryId === id;
    });
    if (active) return { state: active.state, step: active.step, percent: active.percent };
    const failures = d.queue.failures();
    if (Object.prototype.hasOwnProperty.call(failures, id)) {
      return { state: "failed", code: failures[id].code };
    }
    if (!d.apps.get(id)) return { state: "gone" };
    const devtools = d.devApps.devtools();
    const on = Object.prototype.hasOwnProperty.call(devtools, id);
    return { state: "done", port: on ? devtools[id].port : undefined };
  };
  const named = function (id: string): object {
    return { id: id };
  };
  const known = function (
    key: string,
    query: string,
    request: http.IncomingMessage
  ): Promise<object> | object {
    switch (key) {
      case "POST /computer/dev":
        return readBody(request).then(function (body) {
          // The dev server must be on the machine that asks: nobody installs a page from elsewhere.
          const from = "http://" + ipOf(request) + ":";
          if (typeof body.devUrl !== "string" || !body.devUrl.startsWith(from)) {
            const error = codedError("DEV_URL_OTHER", "The app is not on the computer that asks");
            // the address that the TV sees: a computer can have several
            throw Object.assign(error, { args: { address: ipOf(request) } });
          }
          return d.devApps.request(body).then(named);
        });
      case "POST /computer/widget":
        return widget(request).then(named);
      case "POST /computer/preview":
        return readBody(request, MAX_ENTRY).then(function (body) {
          return named(d.testing.fromComputer(body.entry));
        });
      case "POST /computer/log":
        return readBody(request, MAX_LOG).then(function (body) {
          computers.log(body.id, body.lines);
          return {};
        });
      case "GET /computer/job":
        return job(query.replace(/^id=/, ""));
      default:
        throw codedError("NOT_FOUND", "No such route");
    }
  };
  const answer = function (
    request: http.IncomingMessage,
    codeIsRight: CodeCheck
  ): Promise<object> | object {
    const parts = String(request.url).split("?");
    const key = String(request.method) + " " + parts[0];
    if (request.headers.origin !== undefined || !HOME.test(ipOf(request))) {
      throw codedError("NOT_FOUND", "No such route");
    }
    if (key === "GET /computer")
      return { v: 1, testing: d.testing.on(), open: d.testing.on() && computers.isOpen() };
    if (!d.testing.on()) throw codedError("TESTING_OFF", "Testing is off on the TV");
    if (key === "POST /computer") return greet(request, codeIsRight);
    if (key === "GET /computer/ask") {
      return computers.answerTo(String(request.headers["x-tizenshelf-ask"]));
    }
    const secret = /^TizenShelf (\w+)$/.exec(String(request.headers.authorization));
    if (!secret || !computers.knows(secret[1])) {
      throw codedError("NOT_PAIRED", "The TV does not know this computer");
    }
    d.used();
    return known(key, parts.length > 1 ? parts[1] : "", request);
  };

  return function (request, response, codeIsRight) {
    return Promise.resolve()
      .then(function () {
        return answer(request, codeIsRight);
      })
      .then(
        function (value) {
          send(response, 200, value);
        },
        function (error: unknown) {
          const coded = error as { code?: unknown; message?: unknown; args?: unknown };
          const code = typeof coded.code === "string" ? coded.code : "INTERNAL";
          send(response, code === "INTERNAL" ? 500 : statusOf(code), {
            code: code,
            // the developer is told which field is wrong
            message: code === "INTERNAL" ? "The store could not do that" : String(coded.message),
            args: coded.args
          });
        }
      );
  };
}
