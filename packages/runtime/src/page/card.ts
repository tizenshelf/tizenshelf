// SPDX-License-Identifier: GPL-3.0-only
// The card that asks about an update: in an app, over the app's own screen, and in the store. Two
// buttons, the second one focused unless it is urgent, so a stray OK does nothing; or, without keys,
// the same words for six seconds.

// It runs inside other people's pages: its styles are its own file (a page's policy may refuse
// inline ones), it hangs on the root element (a page may move, scale or empty its body), and while
// it asks, every key stops before the page sees it.

/** The page's keys, as whoever shows the card reaches them before the page does. */
export interface Keys {
  /** Whether one was pressed already: the card then shows for six seconds and takes none. */
  pressed(): boolean;
  /** Sends every key event here. */
  hold(by: (event: KeyboardEvent) => void): void;
  /** The card needs them no more. */
  free(): void;
}

export interface Card {
  /** The document it shows in: this page's, or that of a window this page opened. */
  doc?: Document;
  /** The folder of offer.css, as the page reaches it. */
  base: string;
  icon: string;
  title: string;
  text: string;
  /** The text instead, when it shows without buttons: nothing happens by itself then. */
  note?: string;
  /** The buttons' words: what to do, and what does nothing. */
  now: string;
  later: string;
  rightToLeft: boolean;
  /** "Now" has the focus, not "later". */
  urgent?: boolean;
  keys: Keys;
  /**
   * The answer: true for "now". Also false when the card goes by itself; `shown` is false when it
   * never showed (its styles did not come, or it was taken away before they did).
   */
  done(now: boolean, shown: boolean): void;
}

const NOTE_MS = 6000;
// Until no key has come for this long, keys do nothing: one held down as the card opens is not an answer.
const REST_MS = 500;
// The release of the key that answered is kept from the page too, if it comes this soon.
const RELEASE_MS = 800;
const LEAVE_MS = 400;
const LEFT = 37;
const RIGHT = 39;
const OK = 13;
const BACK = 10009;
const ESCAPE = 27;

function box(parent: HTMLElement, name: string, text?: string): HTMLElement {
  const element = parent.ownerDocument.createElement("div");
  element.className = name;
  if (text !== undefined) element.textContent = text;
  parent.appendChild(element);
  return element;
}

// Without its styles there is no card: the page goes on as if nothing had been found.
function withStyle(card: Card, then: (styled: boolean) => void): void {
  const doc = card.doc || document;
  const link = doc.createElement("link");
  link.rel = "stylesheet";
  link.href = card.base + "offer.css";
  link.onload = function () {
    then(true);
  };
  link.onerror = function () {
    then(false);
  };
  doc.documentElement.appendChild(link);
}

// Draws the card; what it returns takes it away as "later", if it is still up.
function draw(card: Card): () => void {
  const asks = !card.keys.pressed();
  const doc = card.doc || document;
  const root = doc.createElement("div");
  root.className = "ts-offer" + (card.rightToLeft ? " r" : "");
  root.dir = card.rightToLeft ? "rtl" : "ltr";
  // The card is drawn for 1920 pixels; a page laid out for 1280 shows it at the same size on the TV.
  const k = (doc.defaultView || window).innerWidth / 1920;
  if (k > 0 && k !== 1) root.style.transform = "scale(" + String(k) + ")";
  const plate = box(root, "ts-plate");
  const icon = doc.createElement("img");
  icon.className = "ts-icon";
  icon.alt = "";
  icon.src = card.icon;
  plate.appendChild(icon);
  const words = box(plate, "ts-words");
  box(words, "ts-title", card.title);
  box(words, "ts-text", asks ? card.text : (card.note ?? card.text));
  const buttons: HTMLElement[] = [];
  if (asks) {
    const row = box(plate, "ts-buttons");
    [card.now, card.later].forEach(function (label) {
      const button = box(row, "ts-button");
      box(button, "ts-label", label);
      buttons.push(button);
    });
  }
  let at = 1;
  const focus = function (to: number): void {
    at = to;
    buttons.forEach(function (button, index) {
      button.className = "ts-button" + (index === at ? " f" : "");
    });
  };
  focus(card.urgent ? 0 : 1);
  // A frame of the page's own has the keys while it has the focus: the card takes it, and gives it back.
  const before = doc.activeElement as HTMLElement | null;
  const framed = asks && before !== null && before.tagName === "IFRAME";
  root.tabIndex = -1;
  doc.documentElement.appendChild(root);
  if (framed) root.focus();
  // The browser must have drawn it out of sight once for it to come in.
  root.getBoundingClientRect();
  plate.className = "ts-plate on";

  let closed = false;
  const close = function (now: boolean): void {
    if (closed) return;
    closed = true;
    plate.className = "ts-plate";
    setTimeout(function () {
      if (root.parentNode) root.parentNode.removeChild(root);
    }, LEAVE_MS);
    card.done(now, true);
  };
  if (!asks) {
    card.keys.free();
    setTimeout(function () {
      close(false);
    }, NOTE_MS);
    return function () {
      close(false);
    };
  }

  let awake = false;
  let answered = 0;
  let timer: ReturnType<typeof setTimeout>;
  const rest = function (): void {
    clearTimeout(timer);
    timer = setTimeout(function () {
      awake = true;
    }, REST_MS);
  };
  let released = false;
  const release = function (): void {
    if (released) return;
    released = true;
    card.keys.free();
    if (framed) before.focus();
  };
  const answer = function (now: boolean, code: number): void {
    answered = code;
    setTimeout(release, RELEASE_MS);
    close(now);
  };
  const onKey = function (event: KeyboardEvent): void {
    event.preventDefault();
    event.stopImmediatePropagation();
    const code = event.keyCode;
    if (answered) {
      if (event.type === "keyup" && code === answered) release();
      return;
    }
    if (!awake) {
      rest();
      return;
    }
    if (event.type !== "keydown" || event.repeat) return;
    if (code === LEFT || code === RIGHT) focus((code === LEFT) !== card.rightToLeft ? 0 : 1);
    else if (code === OK) answer(at === 0, code);
    else if (code === BACK || code === ESCAPE) answer(false, code);
  };
  timer = setTimeout(function () {
    awake = true;
  }, REST_MS);
  card.keys.hold(onKey);
  return function () {
    if (closed) return;
    release();
    close(false);
  };
}

/** Shows the card. What it returns takes the card away, as "later", when it is no longer the question. */
export function showCard(card: Card): () => void {
  let away: (() => void) | null = null;
  let dropped = false;
  const drop = function (): void {
    if (dropped) return;
    dropped = true;
    card.keys.free();
    card.done(false, false);
  };
  withStyle(card, function (styled) {
    if (dropped) return;
    if (styled) away = draw(card);
    else drop();
  });
  return function () {
    // (before its styles came, there is nothing to take away yet)
    if (away) away();
    else drop();
  };
}
