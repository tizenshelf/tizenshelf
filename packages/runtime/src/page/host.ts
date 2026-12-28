// SPDX-License-Identifier: GPL-3.0-only
// The page a site mod's website is shown in, a document of the website's own origin (open-site.ts).
// The website is in a frame under the app's start screen, which goes once the website shows
// something. The mod is added to each document the website loads, so also after it loads itself again.

import { askSite } from "./ask-site";
import { ELSEWHERE, FAILED, type HostStart } from "./host-start";
import { screenIn } from "./start-screen";
import { leave, sendToService } from "./tizen-calls";
import { keepUpdate, lookForUpdate } from "./update";

interface TrustedTypes {
  createPolicy(
    name: string,
    rules: { createScript(text: string): string }
  ): { createScript(text: string): string };
}

const LOOK_MS = 10;
const MOD_LATEST_MS = 15000;
// A loaded website that has no words yet may still be at its own logo, as YouTube is. One that never
// has any is shown after this.
const WORDS_LATEST_MS = 5000;
const ANSWER_LATEST_MS = 6000;
const OK_KEY = 13;
const BACK_KEY = 10009;

// A website in a frame may send its parent a message with the options form, parent.postMessage(m, {
// targetOrigin }). Tizen 3.0 to 5.5 refuse it, and YouTube's start stops there.
function acceptMessageOptions(): void {
  try {
    window.postMessage("", { targetOrigin: location.origin });
  } catch {
    const post = window.postMessage.bind(window) as (
      message: unknown,
      target: string,
      transfer?: Transferable[]
    ) => void;
    window.postMessage = function (
      message: unknown,
      target?: string | WindowPostMessageOptions,
      transfer?: Transferable[]
    ): void {
      if (typeof target === "string") post(message, target, transfer);
      else post(message, target?.targetOrigin ?? "/", target?.transfer);
    };
  }
}

function showSite(start: HostStart, root: HTMLElement): void {
  const screen = screenIn(root, start.name, start.words);
  let frame: HTMLIFrameElement;
  // the website's document that has the mod
  let modded: Document | null = null;
  // a document without the mod is on its way
  let awaited = false;
  let covered = true;
  let failed = false;
  // the service was asked to start the app again with DevTools
  let relaunching = false;
  let nextLook: ReturnType<typeof setTimeout>;
  let limit: ReturnType<typeof setTimeout>;
  let wordless: ReturnType<typeof setTimeout>;

  function keysToSite(): void {
    frame.focus();
    frame.contentWindow?.focus();
  }

  // The window's focus event gives the keys on. To take the window's focus when it has it would
  // fire that event for each call, without end.
  function giveKeys(): void {
    if (document.hasFocus()) keysToSite();
    else window.focus();
  }

  function awaitDocument(): void {
    awaited = true;
    clearTimeout(wordless);
    limit = setTimeout(fail, MOD_LATEST_MS);
    nextLook = setTimeout(look, LOOK_MS);
  }

  function takesMod(page: Document): boolean {
    if (page === modded || !/^https?:/.test(page.URL)) return false;
    return start.atDocumentStart
      ? (page.documentElement as Element | null) !== null
      : page.readyState !== "loading";
  }

  function addMod(page: Document): void {
    const site = page.defaultView as Window & { trustedTypes?: TrustedTypes };
    const policy = site.trustedTypes?.createPolicy("tizenshelf", {
      createScript: function (text) {
        return text;
      }
    });
    const script = page.createElement("script");
    script.text = policy ? policy.createScript(start.script) : start.script;
    ((page.head as Element | null) ?? page.documentElement).appendChild(script);
    modded = page;
    awaited = false;
    clearTimeout(limit);
    site.addEventListener("pagehide", awaitDocument);
    giveKeys();
  }

  // Words whose font is still on its way are not drawn yet. To read them first lays the page out,
  // which is what asks for the font.
  function showsText(page: Document): boolean {
    const body = page.body as HTMLElement | null;
    return Boolean(body?.innerText.trim()) && page.fonts.status === "loaded";
  }

  function look(): void {
    clearTimeout(nextLook);
    const page = frame.contentDocument;
    if (!page) {
      // Not to be read. What came shows once it is loaded; nothing comes when the app closes.
      clearTimeout(limit);
      limit = setTimeout(lost, MOD_LATEST_MS);
      cover();
      return;
    }
    if (awaited && takesMod(page)) addMod(page);
    if (!awaited && covered && showsText(page)) uncover();
    if (awaited || covered) nextLook = setTimeout(look, LOOK_MS);
  }

  function cover(): void {
    covered = true;
    clearTimeout(wordless);
    screen.starting();
    root.style.display = "";
  }

  // The website's pagehide comes with this, and waits for a document: the waits end after it.
  function closeSite(): void {
    if (frame.parentNode) document.body.removeChild(frame);
    clearTimeout(nextLook);
    clearTimeout(limit);
    clearTimeout(wordless);
    cover();
    window.focus();
  }

  // The browser's error page looks like any other page that cannot be read. When the website answers,
  // the frame has a page that needs a window of its own, as a site opened with DevTools has.
  function lost(): void {
    closeSite();
    // (he left the app: nothing brings it back but he)
    if (document.hidden) {
      fail();
      return;
    }
    askSite(location.origin + "/robots.txt").then(relaunch, fail);
  }

  function relaunch(): void {
    relaunching = true;
    localStorage.setItem(FAILED, ELSEWHERE);
    const settle = function (answered: boolean): void {
      if (!relaunching) return;
      clearTimeout(unanswered);
      if (answered) {
        leave();
        return;
      }
      cancelRelaunch();
      fail();
    };
    const unanswered = setTimeout(function () {
      settle(false);
    }, ANSWER_LATEST_MS);
    sendToService(start.relauncher, "relaunch-debug", undefined, function (answer) {
      settle(answer.length > 0);
    });
  }

  // Else the service would bring the app back once it is left.
  function cancelRelaunch(): void {
    if (relaunching) sendToService(start.relauncher, "cancel");
    relaunching = false;
  }

  function uncover(): void {
    covered = false;
    clearTimeout(wordless);
    root.style.display = "none";
    giveKeys();
    lookForUpdate(start.service, function (update) {
      keepUpdate(localStorage, update);
    });
  }

  function open(): void {
    failed = false;
    screen.starting();
    frame = document.createElement("iframe");
    // for every origin: without one it is the address's own, which may only lead to the website's
    frame.allow = "autoplay *; encrypted-media *; fullscreen *";
    frame.src = start.website;
    frame.onload = function () {
      look();
      if (!frame.contentDocument) {
        lost();
        return;
      }
      // loaded, and no document of the website: an error page that this one may read
      if (awaited) fail();
      else if (covered) wordless = setTimeout(uncover, WORDS_LATEST_MS);
      else giveKeys();
    };
    document.body.appendChild(frame);
    awaitDocument();
  }

  function fail(): void {
    closeSite();
    failed = true;
    // No document of the website at all: its address may have changed, and the next start asks for it.
    // Not when one came and went, as it does each time the app closes.
    if (!modded && !localStorage.getItem(FAILED)) localStorage.setItem(FAILED, "1");
    screen.failed(true);
  }

  window.addEventListener("focus", keysToSite);
  window.addEventListener("keydown", function (event) {
    if (!covered) return;
    if (event.keyCode === BACK_KEY) {
      cancelRelaunch();
      leave();
    }
    if (event.keyCode === OK_KEY && failed) open();
  });
  open();
}

const holder = window as unknown as { __tizenshelfHost?: HostStart };
const start = holder.__tizenshelfHost;
const root = document.getElementById("os-start");
if (start && root) {
  delete holder.__tizenshelfHost;
  acceptMessageOptions();
  showSite(start, root);
}
