// SPDX-License-Identifier: GPL-3.0-only
// The start screen of a packed app (start.css), drawn by the app's own page and by the store while
// the TV closes the app and starts it again with DevTools: the app's icon or its letter tile,
// what happens, and the store's running line. Both draw it from here, so it is the same screen.

import { letterTileBackground } from "@tizenshelf/core/dist/letter-tile";
import { isRightToLeft, say, wordsCode, wordsFor, type Words } from "./words";

/** When the track begins to draw in (start.css .run). */
const DRAW_AT = 200;
/** When the track is drawn and its bar begins to sweep (start.css .run i). */
const LINE_AT = 840;
/** The longest icon (a data address) an app hands to the store with its start. */
export const START_ICON_MAX = 60000;

/** Reads a file of the package at once (Tizen 5.0 and later). */
export interface PackageFiles {
  openFile?(path: string, mode: string): { readData(): Uint8Array<ArrayBuffer>; close(): void };
}

/**
 * Adds the screen's font from the package file at `path` to `doc`, ready for the first frame: a CSS
 * font loads only once a layout needs it, and the TV showed that first frame without the title. A
 * TV that cannot read it (before Tizen 5.0, or the read fails) loads it as start.css says.
 */
export function fontNow(
  files: PackageFiles | undefined,
  path: string,
  doc: Document = document
): void {
  try {
    if (!files?.openFile) return;
    const file = files.openFile(path, "r");
    const bytes = file.readData();
    file.close();
    // A face of the document's own window: a window this page opened has its own.
    const view = doc.defaultView as unknown as { FontFace: typeof FontFace };
    const fonts = doc.fonts as unknown as { add(face: FontFace): void };
    fonts.add(new view.FontFace("Overpass", bytes, { weight: "400 900" }));
  } catch {
    // as start.css says
  }
}

export interface StartApp {
  name: string;
  /** The catalog entry's id: it picks the letter tile's colours. */
  entry: string;
  /** The address of the app's icon, or "" for its letter tile. */
  icon: string;
  /** The two colours from the app's icon ("#rrggbb,#rrggbb", packer start-colours.ts), or "". */
  colours?: string;
  /** The TV's launch screen showed the icon before this screen: it does not arrive again. */
  launchScreen?: boolean;
}

const COLOURS = /^(#[0-9a-f]{6}),(#[0-9a-f]{6})$/;

/** The screen's background for `colours` (as StartApp has them), or "" for the dark of start.css. */
export function startBackground(colours: string): string {
  const pair = COLOURS.exec(colours);
  return pair ? "linear-gradient(135deg," + pair[1] + "," + pair[2] + ")" : "";
}

export interface StartScreen {
  /** "Starting <name>…" with the running line. */
  starting(): void;
  /** "<name> could not start", with `retry` under it when given. */
  failed(retry: boolean): void;
  /** "<name> is running…": a service with nothing else to show. */
  running(): void;
  /** Any other words, with the running line or without it (the dev loader). */
  say(title: string, still: boolean): void;
}

/**
 * Draws the start screen into `root` (an empty element with the id os-start) in the language of
 * `tag`, from `all` (every language's words as JSON). With `since`, the time another page began to
 * show this screen, it takes that screen over as it is: no entrance, the line where it had got to.
 */
export function drawStart(
  root: HTMLElement,
  app: StartApp,
  all: Record<string, string>,
  tag: string,
  since?: number
): StartScreen {
  const words: Words = wordsFor(all, tag);
  root.setAttribute("lang", wordsCode(all, tag));
  if (isRightToLeft(tag)) root.setAttribute("dir", "rtl");
  root.style.background = startBackground(app.colours || "");
  const stage = add(root, "main", "stage");
  const icon = add(stage, "div", "icon");
  const tile = function (): void {
    icon.innerHTML = "";
    icon.style.backgroundImage = letterTileBackground(app.entry);
    add(icon, "span", "").textContent = app.name.charAt(0).toUpperCase();
  };
  if (app.icon) {
    const picture = add(icon, "img", "") as HTMLImageElement;
    picture.alt = "";
    picture.onerror = tile;
    picture.src = app.icon;
  } else tile();
  const title = add(stage, "h1", "");
  const hint = add(stage, "p", "");
  const track = add(stage, "div", "run");
  const car = add(track, "i", "");
  const now = new Date().getTime();
  const taken = since !== undefined && since > 0 && since <= now;
  // the track and its bar go on from where the other page had got to, so nothing jumps
  if (taken) {
    track.style.animationDelay = String(DRAW_AT - (now - since)) + "ms";
    car.style.animationDelay = String(LINE_AT - (now - since)) + "ms";
  }
  const show = function (text: string, under: string, still: boolean): void {
    title.textContent = text;
    hint.textContent = under;
    root.className =
      "shown" + (taken ? " cont" : "") + (app.launchScreen ? " ls" : "") + (still ? " still" : "");
  };
  return {
    starting: function () {
      // Under the TV's launch screen (its picture is this screen without words): the icon alone,
      // so the picture, this page and the site's window look the same until the site draws.
      if (app.launchScreen) show("", "", true);
      else show(say(words, "start.app", app.name), "", false);
    },
    failed: function (retry) {
      show(
        say(words, "start.app.failed", app.name),
        retry ? say(words, "start.app.retry") : "",
        true
      );
    },
    running: function () {
      show(say(words, "start.app.running", app.name), "", true);
    },
    say: function (text, still) {
      show(text, "", still);
    }
  };
}

function add(parent: HTMLElement, tag: string, className: string): HTMLElement {
  const element = parent.ownerDocument.createElement(tag);
  if (className) element.className = className;
  parent.appendChild(element);
  return element;
}
