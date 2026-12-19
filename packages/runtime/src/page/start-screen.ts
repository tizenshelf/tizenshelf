// SPDX-License-Identifier: GPL-3.0-only
// The start screen of a packed app (start.css), drawn by the app's own page and by the store while
// the TV closes the app and starts it again with DevTools: the app's icon or its letter tile,
// what happens, and the store's running line. Both draw it from here, so it is the same screen.

import { letterTileBackground } from "@tizenshelf/core/dist/letter-tile";
import { isRightToLeft, say, wordsCode, wordsFor, type Words } from "./words";

/** The longest icon (a data address) an app hands to the store with its start. */
export const START_ICON_MAX = 60000;

/** Reads a file of the package at once (Tizen 5.0 and later). */
export interface PackageFiles {
  openFile?(path: string, mode: string): { readData(): Uint8Array<ArrayBuffer>; close(): void };
}

/**
 * Adds the screen's font from the package file at `path`, ready for the first frame: a CSS font
 * loads only once a layout needs it, and the TV showed that first frame without the title. A TV that
 * cannot read it (before Tizen 5.0, or the read fails) loads it as start.css says.
 */
export function fontNow(files: PackageFiles | undefined, path: string): void {
  try {
    if (!files?.openFile) return;
    const file = files.openFile(path, "r");
    const bytes = file.readData();
    file.close();
    const fonts = document.fonts as unknown as { add(face: FontFace): void };
    fonts.add(new FontFace("Overpass", bytes, { weight: "400 900" }));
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
}

const COLOURS = /^(#[0-9a-f]{6}),(#[0-9a-f]{6})$/;

/** The screen's background for `colours` (as StartApp has them), or "" for the dark of start.css. */
export function startBackground(colours: string): string {
  const pair = COLOURS.exec(colours);
  return pair ? "linear-gradient(135deg," + pair[1] + "," + pair[2] + ")" : "";
}

export interface StartScreen {
  /** The icon alone. */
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
 * `tag`, from `all` (every language's words as JSON).
 */
export function drawStart(
  root: HTMLElement,
  app: StartApp,
  all: Record<string, string>,
  tag: string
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
  add(stage, "h1", "");
  add(stage, "p", "");
  add(add(stage, "div", "run"), "i", "");
  return screenIn(root, app.name, words);
}

/** The start screen of the app `name` that `root` holds already, as drawStart drew it. */
export function screenIn(root: HTMLElement, name: string, words: Words): StartScreen {
  const title = root.getElementsByTagName("h1")[0];
  const hint = root.getElementsByTagName("p")[0];
  const show = function (text: string, under: string, still: boolean): void {
    title.textContent = text;
    hint.textContent = under;
    root.className = "shown" + (still ? " still" : "");
  };
  return {
    starting: function () {
      // Nothing that moves or speaks: the pages of a start show this screen in turn, and it must not
      // change between them.
      show("", "", true);
    },
    failed: function (retry) {
      show(say(words, "start.app.failed", name), retry ? say(words, "start.app.retry") : "", true);
    },
    running: function () {
      show(say(words, "start.app.running", name), "", true);
    },
    say: function (text, still) {
      show(text, "", still);
    }
  };
}

function add(parent: HTMLElement, tag: string, className: string): HTMLElement {
  const element = document.createElement(tag);
  if (className) element.className = className;
  parent.appendChild(element);
  return element;
}
