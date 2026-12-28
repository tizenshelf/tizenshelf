// SPDX-License-Identifier: GPL-3.0-only
// Prepares the page a site mod's website is shown in (host.ts): one window, one start.

// A website may refuse the frame of another site, and only a page of its own origin reaches into it
// to add the mod. So the host document has the website's origin. The app's page, which a TV lets
// reach into any page, loads a small page of that origin in a hidden frame and makes the document
// there, as an object address the app's window then goes to.

import { askSite } from "./ask-site";
import { ELSEWHERE, FAILED, type HostStart } from "./host-start";

export interface SiteMod extends Omit<HostStart, "script"> {
  /** The address of the mod's script in the package. */
  main: string;
  /** The folder of host.js and start.css. */
  base: string;
  /** The start screen as it is shown now. */
  screen: HTMLElement;
}

export interface PreparedSite {
  /** The host document. */
  address: string;
  /** The website's own storage. */
  storage: Storage;
}

const ORIGIN_LATEST_MS = 15000;
// The website's origin, kept in the app's storage for the next start.
const ORIGIN = "tizenshelf.origin";
// Black, not the window's white, where the website draws nothing.
const HOST_STYLE =
  "html,body{margin:0;background:#000}" +
  "iframe{position:fixed;left:0;top:0;width:100%;height:100%;border:0}";

function read(address: string): Promise<Blob> {
  return new Promise(function (resolve, reject) {
    const request = new XMLHttpRequest();
    request.open("GET", address);
    request.responseType = "blob";
    request.onload = function () {
      resolve(request.response as Blob);
    };
    request.onerror = reject;
    request.send();
  });
}

function readAs(address: string, how: "readAsText" | "readAsDataURL"): Promise<string> {
  return read(address).then(function (file) {
    return new Promise(function (resolve, reject) {
      const reader = new FileReader();
      reader.onload = function () {
        resolve(reader.result as string);
      };
      reader.onerror = reject;
      reader[how](file);
    });
  });
}

type OriginWindow = Window & typeof globalThis;

// The host document takes over the policy of the page that makes it. A strict one, or one that asks for
// trusted types, would stop its scripts without a word.
function runsScripts(page: Document): boolean {
  const view = page.defaultView as (Window & { tizenshelfRuns?: true }) | null;
  try {
    const script = page.createElement("script");
    script.text = "window.tizenshelfRuns=true";
    page.documentElement.appendChild(script);
  } catch {
    // trusted types
  }
  return view?.tizenshelfRuns === true;
}

/** The window of a page of `origin`, in a hidden frame; null when no host document can come of it. */
function originPage(origin: string): Promise<OriginWindow | null> {
  return new Promise(function (resolve, reject) {
    const frame = document.createElement("iframe");
    const limit = setTimeout(reject, ORIGIN_LATEST_MS);
    frame.style.display = "none";
    frame.onload = function () {
      clearTimeout(limit);
      const page = frame.contentDocument;
      // the browser's own error page is none of the website's
      const fits = page && /^https?:/.test(page.URL) && runsScripts(page);
      resolve(fits ? page.defaultView : null);
    };
    frame.src = origin + "/robots.txt";
    document.body.appendChild(frame);
  });
}

// The website is asked at the first start, and again when the origin kept since then did not do.
function originOf(website: string): Promise<OriginWindow | null> {
  const ask = function (): Promise<OriginWindow | null> {
    localStorage.removeItem(ORIGIN);
    return askSite(website).then(function (answer) {
      if (answer.refusesFrame) return null;
      return originPage(answer.origin).then(function (page) {
        if (page) localStorage.setItem(ORIGIN, answer.origin);
        return page;
      });
    });
  };
  const kept = localStorage.getItem(ORIGIN);
  if (!kept) return ask();
  return originPage(kept).then(function (page) {
    const failed = page?.localStorage.getItem(FAILED);
    if (page && !failed) return page;
    if (page) page.localStorage.removeItem(FAILED);
    if (failed !== ELSEWHERE) return ask();
    // with DevTools this time; the next start asks again
    localStorage.removeItem(ORIGIN);
    return null;
  }, ask);
}

/** `value` as a script's literal that can end neither the script element nor a line. */
function literal(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

/** The start screen as markup that needs no file of the app. */
function screenMarkup(screen: HTMLElement): Promise<string> {
  const copy = screen.cloneNode(true) as HTMLElement;
  const icon = copy.querySelector("img");
  if (!icon) return Promise.resolve(copy.outerHTML);
  return readAs(icon.src, "readAsDataURL").then(function (picture) {
    icon.src = picture;
    return copy.outerHTML;
  });
}

/** Null when the website, or the small page of its origin, cannot be in a frame: it opens another way. */
export function prepareSite(site: SiteMod): Promise<PreparedSite | null> {
  return Promise.all([
    originOf(site.website),
    readAs(site.base + "start.css", "readAsText"),
    readAs(site.base + "host.js", "readAsText"),
    readAs(site.main, "readAsText"),
    screenMarkup(site.screen)
  ]).then(function ([origin, style, host, script, screen]) {
    if (!origin) return null;
    const start: HostStart = {
      website: site.website,
      script: script,
      atDocumentStart: site.atDocumentStart,
      service: site.service,
      relauncher: site.relauncher,
      name: site.name,
      words: site.words
    };
    // The screen is written by a script, so it comes whole: the TV gets this document in pieces, and
    // drew the background alone while the icon's bytes were still on their way (seen on 6.0 and 6.5).
    const page =
      '<!doctype html><html><head><meta charset="utf-8">' +
      '<meta name="viewport" content="width=1920"><style>' +
      // (after the start screen's style, which has the colour of the app's own page)
      style +
      HOST_STYLE +
      "</style><script>document.write(" +
      literal(screen) +
      ")</script><script>window.__tizenshelfHost=" +
      literal(start) +
      ";" +
      host +
      "</script></html>";
    return {
      address: origin.URL.createObjectURL(new origin.Blob([page], { type: "text/html" })),
      storage: origin.localStorage
    };
  });
}
