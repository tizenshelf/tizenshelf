// SPDX-License-Identifier: GPL-3.0-only
// The languages of the page: the 28 locales of TizenBrew's UI, one dictionary file each (file names
// as in TizenBrew's src/lang). English is the source language and lives in the screens' own
// addStrings() calls; lang/en.json is the exported copy for translators
// (scripts/translate-missing.mjs keeps it in step). The dictionaries are not imported here: the TV
// page loads only the one it shows (see i18n.ts).
// "plural" names the CLDR plural rules the language uses (see i18n.ts).

export type PluralRule = "none" | "one" | "fr" | "ru" | "south-slavic" | "cs" | "pl" | "lt" | "ar";
export interface Language {
  code: string;
  file: string;
  /** The language's own name, as the picker shows it. */
  name: string;
  rtl: boolean;
  plural: PluralRule;
  /** The strings, when the language brings them itself; otherwise i18n loads lang/<file>.json. */
  dict?: Record<string, string>;
}

export const LANGUAGES: Language[] = [
  { code: "en", file: "en", name: "English", rtl: false, plural: "one" },
  { code: "it", file: "it", name: "Italiano", rtl: false, plural: "one" },
  { code: "ar", file: "ar-sa", name: "العربية", rtl: true, plural: "ar" },
  {
    code: "bs",
    file: "bs_BA",
    name: "Bosanski",
    rtl: false,
    plural: "south-slavic"
  },
  { code: "ca", file: "cat", name: "Català", rtl: false, plural: "one" },
  { code: "cs", file: "cs", name: "Čeština", rtl: false, plural: "cs" },
  { code: "da", file: "da", name: "Dansk", rtl: false, plural: "one" },
  { code: "de", file: "de", name: "Deutsch", rtl: false, plural: "one" },
  { code: "el", file: "el", name: "Ελληνικά", rtl: false, plural: "one" },
  { code: "es", file: "es", name: "Español", rtl: false, plural: "one" },
  { code: "fi", file: "fi", name: "Suomi", rtl: false, plural: "one" },
  { code: "fr", file: "fr", name: "Français", rtl: false, plural: "fr" },
  {
    code: "hr",
    file: "hr_HR",
    name: "Hrvatski",
    rtl: false,
    plural: "south-slavic"
  },
  { code: "hu", file: "hu", name: "Magyar", rtl: false, plural: "one" },
  { code: "ja", file: "ja", name: "日本語", rtl: false, plural: "none" },
  { code: "lt", file: "lt", name: "Lietuvių", rtl: false, plural: "lt" },
  { code: "nl", file: "nl", name: "Nederlands", rtl: false, plural: "one" },
  { code: "pl", file: "pl", name: "Polski", rtl: false, plural: "pl" },
  {
    code: "pt-BR",
    file: "pt-br",
    name: "Português (Brasil)",
    rtl: false,
    plural: "fr"
  },
  {
    code: "pt-PT",
    file: "pt-pt",
    name: "Português (Portugal)",
    rtl: false,
    plural: "one"
  },
  { code: "ru", file: "ru", name: "Русский", rtl: false, plural: "ru" },
  {
    code: "sr",
    file: "sr_SP",
    name: "Српски",
    rtl: false,
    plural: "south-slavic"
  },
  {
    code: "sr-Latn",
    file: "sr_SR",
    name: "Srpski",
    rtl: false,
    plural: "south-slavic"
  },
  { code: "th", file: "th", name: "ไทย", rtl: false, plural: "none" },
  {
    code: "tlh",
    file: "tlh_KL",
    name: "tlhIngan Hol",
    rtl: false,
    plural: "one"
  },
  { code: "tr", file: "tr", name: "Türkçe", rtl: false, plural: "one" },
  { code: "vi", file: "vi", name: "Tiếng Việt", rtl: false, plural: "none" },
  { code: "zh", file: "zh", name: "中文（繁體）", rtl: false, plural: "none" }
];
