// SPDX-License-Identifier: GPL-3.0-only
// The phones that are in, from the page's side. The page tells the service which screen it shows, and
// it follows what a person does on a phone: letters go into Search, an install takes Home to its app. It follows only
// from Home and Search, and only when nobody has pressed a key of the remote for a while.

import type { JobView, PhoneLink, Showing } from "./api";
import { focus } from "./focus";
import { router } from "./router";
import { keepQr, phoneText } from "./search-qr";

/** The remote's person has the screen for this long after a key. */
const HANDS_OFF_MS = 10000;
/** What is shown is told once no key has come for this long: a new screen has opened by then. */
const QUIET_MS = 1000;
/** A card that is still to be drawn is tried for again after this long, so many times. */
const TRY = { ms: 25, times: 40 };

let lastKey = -HANDS_OFF_MS;
/** No key was pressed since the page started. */
export const untouched = (): boolean => lastKey < 0;
/** False until the page has started (tests of the store alone have no page). */
let linked = false;
let send: ((view: Showing) => Promise<void>) | null = null;
/** What the code for a phone says: it is asked for in a quiet moment, before Search shows it. */
let scan = "";
let told: Showing["page"] | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;

const PAGES: Record<string, Showing["page"] | undefined> = {
  home: "home",
  search: "search",
  find: "search",
  // (the code to scan, as Search has it)
  invite: "search",
  app: "app",
  "my-apps": "apps",
  settings: "settings"
};

const shown = (): Showing["page"] =>
  document.hidden ? "other" : (PAGES[router.current().name] ?? "other");

function tell(): void {
  timer = undefined;
  // (out of sight: at once, such a page may get no more time)
  const left = document.hidden ? 0 : lastKey + QUIET_MS - Date.now();
  if (left > 0) {
    timer = setTimeout(tell, left);
    return;
  }
  if (scan) keepQr(scan);
  const page = shown();
  if (!send || told === page) return;
  told = page;
  // (a service that is away is told again when it answers: tellShowing)
  send({ page }).catch(() => undefined);
}

/** Something on the screen changed. */
function showingChanged(): void {
  if (send && linked) timer = timer ?? setTimeout(tell, QUIET_MS);
}

/** The service answers (`to`), or its stream broke: what it knew of the screen may be gone. */
export function tellShowing(to: ((view: Showing) => Promise<void>) | null): void {
  if (to) send = to;
  told = null;
  showingChanged();
}

const follows = (): boolean =>
  Date.now() - lastKey >= HANDS_OFF_MS &&
  !document.hidden &&
  ["home", "search", "find"].includes(router.current().name);

/** Search, while it is open, takes the letters itself. */
let typing: ((text: string) => void) | null = null;
export function onPhoneLetters(take: ((text: string) => void) | null): void {
  typing = take;
}
/** Somebody types on a phone; `text` is all of it, and somebody else's: it is only ever shown. */
export function phoneTyped(text: string): void {
  if (!follows()) return;
  if (typing) typing(text);
  else if (text !== "") router.go("search", { q: text, by: "phone" });
}

/** Home's card of the app, once it is drawn; not after a key or another screen. */
function toCard(id: string, tries = 0): void {
  if (!follows() || router.current().name !== "home") return;
  if (focus.set("home-card-" + id) || focus.set("home-all-" + id) || tries >= TRY.times) return;
  setTimeout(() => {
    toCard(id, tries + 1);
  }, TRY.ms);
}

let known: string[] | null = null;
/** Each new state: an install that a phone started is shown, and who is there. */
export function phoneState(queue: JobView[], phone: PhoneLink | null): void {
  const mine = queue
    .filter((job) => job.reason === "phone" && job.kind === "install")
    .map((job) => job.entryId);
  // (one that ran before the store opened is no news)
  const fresh = known === null ? undefined : mine.find((id) => !known?.includes(id));
  known = mine;
  if (fresh !== undefined && follows()) {
    if (router.current().name !== "home") router.go("home");
    toCard(fresh);
  }
  const was = scan;
  scan = phone ? phoneText(phone) : "";
  if (scan !== was) showingChanged();
}

/** Starts to listen: once, when the page starts. */
export function linkPhones(): void {
  linked = true;
  window.addEventListener(
    "keydown",
    () => {
      lastKey = Date.now();
    },
    true
  );
  router.subscribe(showingChanged);
  document.addEventListener("visibilitychange", () => {
    if (timer !== undefined) clearTimeout(timer);
    tell();
  });
}
