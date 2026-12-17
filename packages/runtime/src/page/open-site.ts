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

type SiteWindow = Window & {
  trustedTypes?: ScriptPolicies;
  PerformancePaintTiming?: unknown;
};

// A site that never draws (no network) is not waited for longer than this.
const DOCUMENT_WAIT_MS = 60000;
/** How often the page looks whether the window has drawn, until it has. */
const PAINT_LOOK_MS = 16;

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

/** What the page does at each step of a site's window. */
export interface SiteSteps {
  /**
   * Draws the window's first document, which shows until the site's first paint, and calls `go`
   * when the site may load: at once, or after a question drawn there (an update offer).
   */
  draw: (doc: Document, go: () => void) => void;
  /** The window has put a frame on the screen: from now on it shows no white. */
  painted: () => void;
  /** The site's first page has the script. */
  added: () => void;
  /** The window could not be opened or reached, or the first add threw; the window is closed. */
  failed: () => void;
  /** The window closed: on Tizen 5.5 and 6.0 Back at the site's first screen closes it. */
  closed: () => void;
  /**
   * The window went behind another app (Home). The TV does not show it again when the app is
   * opened again (Tizen 9: black), but it shows the page once the window is closed.
   */
  hidden: () => void;
}

/**
 * Opens a window whose first document `steps.draw` draws, then `website` in it when the draw says
 * so, and adds `script` to each document of the site once the site's page is parsed: a mod may use the body as it starts
 * (TizenTube's MutationObserver threw on a page still loading on Tizen 5.5 to 6.5). After one add,
 * a later document that cannot be reached is left as it is. The function returned closes the
 * window and ends the wait, with no further step.
 */
export function openSite(website: string, script: string, steps: SiteSteps): () => void {
  let stopped = false;
  let win: SiteWindow | null = null;
  const stop = function (): void {
    stopped = true;
    closeQuietly(win);
  };
  const isStopped = function (): boolean {
    return stopped;
  };
  const failed = function (): void {
    closeQuietly(win);
    steps.failed();
  };
  try {
    win = window.open("about:blank", "_blank");
  } catch {
    // as no window
  }
  if (!win) {
    failed();
    return stop;
  }
  const site = win;
  const go = function (): void {
    if (stopped) return;
    try {
      site.location.replace(website);
    } catch {
      failed();
      return;
    }
    addToEachPage(
      site,
      script,
      {
        draw: steps.draw,
        painted: steps.painted,
        added: steps.added,
        failed: failed,
        closed: steps.closed,
        hidden: steps.hidden
      },
      isStopped
    );
  };
  try {
    steps.draw(site.document, go);
    // after the draw: document.write takes the listeners off its document
    whenHidden(site, steps.hidden, isStopped);
  } catch {
    failed();
    return stop;
  }
  try {
    // Back at the site's root then leaves the app (Tizen 3.0 showed a white page with an opener).
    site.opener = null;
  } catch {
    // the site's Back then stays in the app, as with a site the app navigates to
  }
  whenPainted(site, steps.painted, isStopped);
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
  steps: SiteSteps,
  stopped: () => boolean
): void {
  let added: Document | null = null;
  const waitForDocument = function (): void {
    const since = new Date().getTime();
    const look = function (): void {
      if (stopped()) return;
      if (win.closed) {
        steps.closed();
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
        if (!added) steps.failed();
        return;
      }
      if (!added) steps.added();
      added = doc;
      win.addEventListener("pagehide", waitForDocument);
      whenHidden(win, steps.hidden, stopped);
    };
    look();
  };
  waitForDocument();
}

// Calls `hidden` when the window's current document goes hidden behind another app (Home): the
// window lost the focus first (blur), and no navigation began (beforeunload or pagehide). Tizen 4.0
// sends no blur before hidden when it closes the window to open the app again, and 4.0 and 6.0 do
// not hide the window at Home. `hidden` comes as a microtask, once the window's own listener has
// returned: Tizen 9's runtime crashed when the window was closed inside it.
function whenHidden(win: SiteWindow, hidden: () => void, stopped: () => boolean): void {
  const doc = win.document;
  let unloading = false;
  let away = false;
  const goes = function (): void {
    unloading = true;
  };
  // beforeunload comes as a navigation starts, before any unload step; a history navigation
  // may skip it and come with pagehide only
  win.addEventListener("beforeunload", goes);
  win.addEventListener("pagehide", goes);
  win.addEventListener("blur", function () {
    away = true;
  });
  win.addEventListener("focus", function () {
    away = false;
  });
  doc.addEventListener("visibilitychange", function () {
    if (!doc.hidden || !away || unloading) return;
    void Promise.resolve().then(function () {
      if (!win.closed && !stopped()) hidden();
    });
  });
}

// Calls `painted` once the window's document has a frame on the screen: its first paint entry, which
// the engine adds once the frame is shown (Paint Timing, Chromium 60 and later: Tizen 5.0 on), or
// else two animation frames of one document. A document that goes before then starts the look
// again with the next one.
function whenPainted(win: SiteWindow, painted: () => void, stopped: () => boolean): void {
  let asked: Document | null = null;
  let framed: Document | null = null;
  const look = function (): void {
    if (stopped() || win.closed) return;
    try {
      const doc = win.document;
      if (win.PerformancePaintTiming) {
        if (win.performance.getEntriesByType("paint").length) {
          painted();
          return;
        }
      } else if (framed === doc) {
        painted();
        return;
      } else if (asked !== doc) {
        asked = doc;
        win.requestAnimationFrame(function () {
          win.requestAnimationFrame(function () {
            if (win.document === doc) framed = doc;
          });
        });
      }
    } catch {
      // A document the page cannot read: no telling, so no wait (a first one fails the open).
      painted();
      return;
    }
    setTimeout(look, PAINT_LOOK_MS);
  };
  look();
}
