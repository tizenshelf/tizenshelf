// SPDX-License-Identifier: GPL-3.0-only
// What an app on the TV writes to its console. A TV that is sold gives no app's log to anybody
// (sdbd answers nothing to `dlog`), so the app's own page sends it: a small script goes in front
// of the app's scripts, and it posts the lines to this computer.

import { checkArchive, inflateEntry, readZip, writeZip } from "@tizenshelf/core/dist/zip.js";
import { attributeOf, parseXml } from "@tizenshelf/core";

export interface PageLine {
  level: string;
  text: string;
}
const LEVELS = ["log", "info", "warn", "error", "key", "start"];
const MAX_LINES = 50;

/** The script, in ES5 for the TV's Chromium 47. `to` is where it posts to. */
export function logClient(to: string): string {
  return `(function () {
  var lines = [], timer = null;
  function text(value) {
    if (value instanceof Error) return value.stack || String(value);
    if (typeof value === "string") return value;
    try { return JSON.stringify(value) || String(value); } catch (e) { return String(value); }
  }
  function send() {
    timer = null;
    var request = new XMLHttpRequest();
    request.open("POST", ${JSON.stringify(to)});
    request.setRequestHeader("Content-Type", "text/plain");
    request.send(JSON.stringify(lines.splice(0, ${String(MAX_LINES)})));
    if (lines.length) timer = setTimeout(send, 300);
  }
  function add(level, line) {
    if (lines.length < 500) lines.push({ level: level, text: String(line).slice(0, 500) });
    if (!timer) timer = setTimeout(send, 300);
  }
  ["log", "info", "warn", "error"].forEach(function (level) {
    var own = console[level];
    console[level] = function () {
      add(level, Array.prototype.map.call(arguments, text).join(" "));
      return own.apply(console, arguments);
    };
  });
  window.addEventListener("error", function (event) {
    var at = event.filename ? " (" + event.filename.split("/").pop() + ":" + event.lineno + ")" : "";
    if (event.message) add("error", event.message + at);
    else if (event.target && event.target.src) add("error", "Not loaded: " + event.target.src);
  }, true);
  window.addEventListener("keydown", function (event) { add("key", event.keyCode); }, true);
  add("start", location.pathname.split("/").pop());
})();
`;
}

/** The lines of one post; throws when it is not a list. */
export function readLines(data: Buffer): PageLine[] {
  const given = JSON.parse(data.toString("utf8")) as unknown;
  if (!Array.isArray(given)) throw new Error("not a list");
  return given.slice(0, MAX_LINES).map((item) => {
    const line = Object(item) as { level?: unknown; text?: unknown };
    return {
      level: LEVELS.includes(String(line.level)) ? String(line.level) : "log",
      // (a terminal obeys control characters: none gets there)
      text: String(line.text)
        .replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ")
        .slice(0, 500)
    };
  });
}

/** `tag` before the first script of a page. */
export function withScript(html: string, tag: string): string {
  const at = html.search(/<script\b/i);
  if (at >= 0) return html.slice(0, at) + tag + html.slice(at);
  const close = html.toLowerCase().lastIndexOf("</body>");
  return close < 0 ? html + tag : html.slice(0, close) + tag + html.slice(close);
}

const LOG_FILE = "tizenshelf-log.js";

/** The widget with the script in its start page. */
export async function widgetWithLog(data: Buffer, to: string): Promise<Buffer> {
  await checkArchive(data);
  const files = new Map(
    readZip(data)
      .filter((entry) => !entry.directory)
      .map((entry) => [entry.name, inflateEntry(entry)])
  );
  const config = files.get("config.xml");
  if (!config) throw new Error("The file has no config.xml: it is not a TV app");
  const content = parseXml(config.toString("utf8")).find(
    (element) => element.parent === 0 && element.local === "content"
  );
  const start = (content && attributeOf(content, "src")) ?? "index.html";
  const page = files.get(start);
  // (a start page on the internet, or none: the app runs, without its lines)
  if (page) {
    const up = "../".repeat(start.split("/").length - 1);
    const html = withScript(page.toString("utf8"), `<script src="${up}${LOG_FILE}"></script>`);
    files.set(start, Buffer.from(html));
    files.set(LOG_FILE, Buffer.from(logClient(to)));
  }
  return writeZip([...files].map(([name, file]) => ({ name, data: file })));
}
