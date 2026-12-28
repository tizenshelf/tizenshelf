// SPDX-License-Identifier: GPL-3.0-only
// Strings. Every user-visible string goes through t(key, params).
//
// English is the source: each screen owns its strings in its own file and registers them at load,
//   addStrings({ "home.install": "Install" });
// Keys are "<screen>.<name>" (shared ones "common.<name>"). The other languages are the files in
// lang/ (key -> text); a key a language lacks shows the English text, a key nobody has shows itself.
//
// Messages are ICU-style:
//   "Hello {name}"                                    a value
//   "{count, plural, one {# app} other {# apps}}"     a count ("#" is the number; =0 {..} matches 0)
// A plural needs an `other` branch; the branches a language uses come from its CLDR rule.
//
// The language: setLanguage(codeOrTag) takes one of our codes ("it", "pt-BR", "sr-Latn") or any
// locale tag ("it_IT", "pt-PT"); applyLanguage(setting) takes the saved setting, where "auto" means
// the TV's own language (read once from tizen.systeminfo LOCALE by detectTvLocale()).
//
// The TV page does not carry the dictionaries (they were three quarters of its script): the page
// build writes each one as lang-<file>.js beside page.js, and choosing a language loads that one
// file. Until it is there, t() shows English and stringsPending() holds the first screen back;
// onStrings() hears when it arrives, to draw again. Anywhere else (the tests, the phone page) the
// dictionaries are required as they are, at once.

import { LANGUAGES, type Language } from "./lang";

export { LANGUAGES };
let source: Record<string, string> = {};
let current: Language = LANGUAGES[0];
let tvTag = "en";

// Set by the TV page's build (build-page.mjs): load lang-<file>.js instead of requiring the JSON.
declare const TIZENSHELF_PAGE: boolean | undefined;
const loaded: Record<string, Record<string, string> | undefined> = { en: {} };
const loading: Record<string, boolean> = {};
const arrived: (() => void)[] = [];
let shownOnce = false;

/**
 * page-rtl.css, the twins of page.css's rules that name a side: the TV page loads it with its first
 * right-to-left language. A right-to-left language is shown only once its rules are there, and then
 * <html> turns right to left: no frame has its words without its layout. (Anywhere else the
 * stylesheet has the twins already.)
 */
let rtlRules: "none" | "loading" | "here" =
  typeof TIZENSHELF_PAGE === "undefined" || !TIZENSHELF_PAGE ? "here" : "none";

function dictOf(lang: Language): Record<string, string> | undefined {
  if (lang.rtl && rtlRules !== "here") return undefined;
  return lang.dict ?? loaded[lang.file];
}

function showDirection(): void {
  if (typeof document === "undefined") return;
  document.documentElement.lang = current.code;
  document.documentElement.dir = current.rtl && rtlRules === "here" ? "rtl" : "ltr";
}

function receive(file: string, dict: Record<string, string>): void {
  loaded[file] = dict;
  arrived.slice().forEach(function (fn) {
    fn();
  });
}

function loadRtlRules(): void {
  if (rtlRules !== "none") return;
  rtlRules = "loading";
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = "page-rtl.css";
  // A file that does not load leaves the layout as it is, never a page that waits for good.
  link.onload = link.onerror = function () {
    rtlRules = "here";
    showDirection();
    arrived.slice().forEach(function (fn) {
      fn();
    });
  };
  document.head.appendChild(link);
}

function load(lang: Language): void {
  if (lang.rtl) loadRtlRules();
  if (dictOf(lang) || loading[lang.file]) return;
  loading[lang.file] = true;
  if (typeof TIZENSHELF_PAGE === "undefined" || !TIZENSHELF_PAGE) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const all = (require("./lang/dicts") as typeof import("./lang/dicts")).DICTS;
    loaded[lang.file] = all[lang.file] ?? {};
    return;
  }
  const script = document.createElement("script");
  script.src = "lang-" + lang.file + ".js";
  // A file that does not load leaves English, never a page that waits for good.
  script.onerror = function () {
    receive(lang.file, {});
  };
  document.head.appendChild(script);
}

if (typeof window !== "undefined") {
  (window as unknown as { __osStrings?: typeof receive }).__osStrings = receive;
}

/** Calls `fn` each time a language's strings arrive (draw again then); returns the unsubscriber. */
export function onStrings(fn: () => void): () => void {
  arrived.push(fn);
  return function () {
    const at = arrived.indexOf(fn);
    if (at >= 0) arrived.splice(at, 1);
  };
}

/** True until the first language shown has its strings, so the first screen is never in English by mistake. */
export function stringsPending(): boolean {
  if (shownOnce) return false;
  shownOnce = dictOf(current) !== undefined;
  return !shownOnce;
}

export function addStrings(dict: Record<string, string>): void {
  for (const key in dict) source[key] = dict[key];
}
/** The English source strings registered so far (what lang/en.json is exported from). */
export function sourceStrings(): Record<string, string> {
  return { ...source };
}
export function resetStrings(): void {
  source = {};
  setLanguage("en");
}

/** Maps a locale tag ("it_IT", "pt-BR", "sr-Latn-RS", "zh-TW") to one of our language codes ("en" when none fits). */
export function pickLanguage(tag: string): string {
  const parts = tag.replace(/_/g, "-").toLowerCase().split("-");
  const whole = parts.slice(0, 2).join("-");
  const base = parts[0];
  if (base === "pt") return parts[1] === "pt" ? "pt-PT" : "pt-BR";
  if (base === "sr") return parts.indexOf("latn") > 0 ? "sr-Latn" : "sr";
  for (const lang of LANGUAGES) if (lang.code.toLowerCase() === whole) return lang.code;
  for (const lang of LANGUAGES)
    if (lang.code.toLowerCase().split("-")[0] === base) return lang.code;
  return "en";
}

export function setLanguage(tag: string): void {
  const code = pickLanguage(tag);
  if (code === current.code) return;
  // pickLanguage only gives codes of LANGUAGES
  for (const lang of LANGUAGES) if (lang.code === code) current = lang;
  load(current);
  showDirection();
}
export function language(): string {
  return current.code;
}
/** Whether the page is right to left now (see rtlRules). */
export function isRtl(): boolean {
  return current.rtl && rtlRules === "here";
}
/** Uses a saved setting: "auto" is the TV's language, anything else a code. */
export function applyLanguage(setting: string): void {
  // A snapshot without the setting (a fake service, an old one) follows the TV too.
  setLanguage(setting && setting !== "auto" ? setting : tvTag);
}
interface TizenLocale {
  systeminfo?: {
    getPropertyValue(
      property: string,
      ok: (value: { language?: string }) => void,
      fail?: () => void
    ): void;
  };
}
/**
 * Reads the TV's language (tizen.systeminfo LOCALE, else the browser's); `done` runs when it is
 * another one than the page was drawn in so far (re-render then).
 */
export function detectTvLocale(done?: () => void): void {
  const drawn = pickLanguage(tvTag);
  const known = (tag: string | undefined): void => {
    if (tag) tvTag = tag;
    if (done && pickLanguage(tvTag) !== drawn) done();
  };
  // `globalThis` is Chrome 71+; `window` exists on every TV browser.
  const tizen =
    typeof window !== "undefined"
      ? (window as unknown as { tizen?: TizenLocale }).tizen
      : undefined;
  const browser = typeof navigator !== "undefined" ? navigator.language : undefined;
  if (browser) tvTag = browser;
  try {
    if (tizen?.systeminfo) {
      tizen.systeminfo.getPropertyValue(
        "LOCALE",
        (value) => {
          known(value.language ?? browser);
        },
        () => {
          known(browser);
        }
      );
      return;
    }
  } catch {
    // fall through to the browser's language
  }
  known(browser);
}

// CLDR plural categories for whole numbers: one flat switch over the rule names, as CLDR lists
// them, each case one rule side by side.
function category(rule: Language["plural"], n: number): string {
  const m10 = n % 10;
  const m100 = n % 100;
  switch (rule) {
    case "none":
      return "other";
    case "one":
      return n === 1 ? "one" : "other";
    case "fr":
      return n === 0 || n === 1 ? "one" : "other";
    case "south-slavic":
      if (m10 === 1 && m100 !== 11) return "one";
      return m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? "few" : "other";
    case "ru":
      if (m10 === 1 && m100 !== 11) return "one";
      return m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? "few" : "many";
    case "cs":
      if (n === 1) return "one";
      return n >= 2 && n <= 4 ? "few" : "other";
    case "pl":
      if (n === 1) return "one";
      return m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? "few" : "many";
    case "lt":
      if (m10 === 1 && (m100 < 11 || m100 > 19)) return "one";
      return m10 >= 2 && (m100 < 11 || m100 > 19) ? "few" : "other";
    case "ar":
      if (n === 0) return "zero";
      if (n === 1) return "one";
      if (n === 2) return "two";
      if (m100 >= 3 && m100 <= 10) return "few";
      return m100 >= 11 ? "many" : "other";
  }
}

/** The plural category ("one", "few", ...) of a whole number in the language with this code. */
export function pluralCategory(code: string, n: number): string {
  return category((LANGUAGES.find((lang) => lang.code === code) ?? LANGUAGES[0]).plural, n);
}

/** Index of the "}" closing the "{" at `open`, or -1. */
function closing(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "{") depth++;
    else if (text[i] === "}" && --depth === 0) return i;
  }
  return -1;
}

function format(text: string, params: Record<string, string | number>, lang: Language): string {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const open = text.indexOf("{", i);
    if (open < 0) break;
    const end = closing(text, open);
    if (end < 0) break;
    out += text.slice(i, open);
    const body = text.slice(open + 1, end);
    const comma = body.indexOf(",");
    const name = (comma < 0 ? body : body.slice(0, comma)).trim();
    if (!Object.prototype.hasOwnProperty.call(params, name)) {
      out += text.slice(open, end + 1);
    } else if (comma < 0) {
      out += String(params[name]);
    } else {
      out += plural(body.slice(comma + 1), Number(params[name]), lang, params);
    }
    i = end + 1;
    // a value that ends in a full stop ("nov. 30.") at the end of a sentence: one stop, not two
    if (out.endsWith(".") && /^\.(?!\.)/.test(text.slice(i))) i++;
  }
  return out + text.slice(i);
}

/** `plural, one {..} other {..}` for the count `n`. */
function plural(
  spec: string,
  n: number,
  lang: Language,
  params: Record<string, string | number>
): string {
  let rest = spec.replace(/^\s*plural\s*,/, "");
  const branches: Partial<Record<string, string>> = {};
  for (;;) {
    const open = rest.indexOf("{");
    if (open < 0) break;
    // the spec sits between one pair of braces, so every brace in it has its pair
    const end = closing(rest, open);
    branches[rest.slice(0, open).trim()] = rest.slice(open + 1, end);
    rest = rest.slice(end + 1);
  }
  const branch =
    branches["=" + String(n)] ?? branches[category(lang.plural, n)] ?? branches.other ?? "";
  return format(branch.replace(/#/g, String(n)), params, lang);
}

/** The text for `key` in the current language: translated, else English, else the key itself. */
export function t(key: string, params?: Record<string, string | number>): string {
  const own = Object.prototype.hasOwnProperty;
  const dict = dictOf(current) ?? {};
  const text = own.call(dict, key) ? dict[key] : own.call(source, key) ? source[key] : key;
  return params ? format(text, params, current) : text;
}

addStrings({
  "common.install": "Install",
  "common.again": "Install again",
  "app.otherKey": "An earlier TizenShelf installed it. Its updates need a new install.",
  "common.open": "Open",
  "common.update": "Update",
  // one app's state, in a row: not a button, not a heading of many apps
  "common.installed": "Installed",
  "common.updateAvailable": "Update available",
  "common.details": "Details",
  // the hint under a scroll region while more of it is below
  "common.moreBelow": "More below",
  // the primary button while an install or update runs: it opens My apps, where the progress is
  "common.remove": "Remove",
  "common.undo": "Undo",
  "common.back": "Back",
  "common.verified": "Verified",
  "common.reviewed": "Reviewed",
  "common.community": "Not reviewed",
  "common.video": "Video",
  "common.audio": "Audio",
  "common.photos": "Photos",
  "common.tools": "Tools",
  "common.games": "Games",
  "common.developers": "Developers",
  "rail.home": "Home",
  "rail.search": "Search",
  "rail.myApps": "My apps",
  "rail.settings": "Settings",
  "start.impostor.title": "Another app is in TizenShelf's way",
  "start.impostor.body": "Restart the TV, or remove the app you installed last.",
  // another app (often an old copy of the store) holds the port the store's service listens on
  "start.port.title": "Another app is in TizenShelf's way",
  "start.port.body": "Restart the TV, or remove the app you installed last, then try again.",
  // nothing answered for 30 s
  "start.silent.title": "TizenShelf is not answering",
  "start.silent.body": "Try again. If it still does not answer, restart the TV.",
  // the one button on those two screens
  "start.retry": "Try again",
  "notice.failed": "That did not work. Try again in a moment.",
  "notice.away": "Updating, back in a moment.",
  "notice.restart": "Restart the TV to finish the update.",
  "notice.UNDO_EXPIRED": "It is too late to undo that."
});
