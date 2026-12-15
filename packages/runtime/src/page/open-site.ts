// SPDX-License-Identifier: GPL-3.0-only
// Opens a site mod's site in a second window of this app and adds the mod's script to each new
// document of that window.

// The TV's web runtime gives a packed app's file:// page universal access, and a window the page
// opens stays in the same app: the page reaches the site's document as a DevTools session does,
// with no second start of the app.

interface ScriptPolicies {
  createPolicy(
    name: string,
    rules: { createScript(text: string): string }
  ): {
    createScript(text: string): unknown;
  };
}

type SiteWindow = Window & { trustedTypes?: ScriptPolicies };

// A site that never draws (no network) is not waited for longer than this.
const DOCUMENT_WAIT_MS = 60000;

/** Adds `script` to `doc` as an inline script: through a Trusted Types policy when the site's window has them. */
export function addScript(win: SiteWindow, doc: Document, script: string): void {
  const policy = win.trustedTypes
    ? win.trustedTypes.createPolicy("tizenshelf", {
        createScript: function (text) {
          return text;
        }
      })
    : null;
  const element = doc.createElement("script");
  element.text = policy ? (policy.createScript(script) as string) : script;
  doc.head.appendChild(element);
}

/**
 * Opens `website` black first (the TV shows black, not white, until the site draws) and adds
 * `script` to each document of the site once the site's page is parsed: a mod may use the body as
 * it starts (TizenTube's MutationObserver threw on a page still loading on Tizen 5.5 to 6.5). `failed` is called,
 * with the window closed again, when the window cannot be opened or reached or the first add
 * throws; after one add, a later document that cannot be reached is left as it is. `closed` is
 * called when the window closes: on Tizen 5.5 and 6.0 Back at the site's first screen closes it
 * instead of leaving the app. The function returned closes the window and ends the wait, with
 * neither call.
 */
export function openSite(
  website: string,
  script: string,
  failed: () => void,
  closed: () => void
): () => void {
  let stopped = false;
  let win: SiteWindow | null = null;
  const stop = function (): void {
    stopped = true;
    closeQuietly(win);
  };
  try {
    win = window.open("about:blank", "_blank");
    if (!win) throw new Error("no window");
    win.document.write(
      "<!doctype html><html style='background:#000'><body style='background:#000'></body></html>"
    );
    win.document.close();
    win.location.replace(website);
  } catch {
    closeQuietly(win);
    failed();
    return stop;
  }
  try {
    // Back at the site's root then leaves the app (Tizen 3.0 showed a white page with an opener).
    win.opener = null;
  } catch {
    // the site's Back then stays in the app, as with a site the app navigates to
  }
  addToEachPage(
    win,
    script,
    function () {
      closeQuietly(win);
      failed();
    },
    closed,
    function () {
      return stopped;
    }
  );
  return stop;
}

function closeQuietly(win: Window | null): void {
  try {
    if (win) win.close();
  } catch {
    // gone already
  }
}

// Waits for each new document of the site: it looks while one is awaited, and from one added
// document to the next only the window's pagehide wakes it (also when the window closes).
function addToEachPage(
  win: SiteWindow,
  script: string,
  failed: () => void,
  closed: () => void,
  stopped: () => boolean
): void {
  let added: Document | null = null;
  const waitForDocument = function (): void {
    const since = new Date().getTime();
    const look = function (): void {
      if (stopped()) return;
      if (win.closed) {
        closed();
        return;
      }
      let doc: Document;
      try {
        doc = win.document;
        if (doc === added || !/^https?:/.test(doc.URL) || doc.readyState === "loading") {
          if (new Date().getTime() - since < DOCUMENT_WAIT_MS) setTimeout(look, 0);
          return;
        }
        addScript(win, doc, script);
      } catch {
        if (!added) failed();
        return;
      }
      added = doc;
      win.addEventListener("pagehide", waitForDocument);
    };
    look();
  };
  waitForDocument();
}
