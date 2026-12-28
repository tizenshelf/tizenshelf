// SPDX-License-Identifier: GPL-3.0-only
// Languages by their own names, as an app's page lists them: the store's, and those that an app of
// the catalog may offer beside them. (Chromium 47 has no Intl.DisplayNames.)

import { LANGUAGES } from "./lang";

const OTHERS: Record<string, string | undefined> = {
  af: "Afrikaans",
  az: "Azərbaycanca",
  be: "Беларуская",
  bg: "Български",
  bn: "বাংলা",
  cy: "Cymraeg",
  "en-gb": "English (UK)",
  "en-us": "English (US)",
  eo: "Esperanto",
  "es-419": "Español (Latinoamérica)",
  et: "Eesti",
  eu: "Euskara",
  fa: "فارسی",
  fil: "Filipino",
  "fr-ca": "Français (Canada)",
  ga: "Gaeilge",
  gl: "Galego",
  gsw: "Schwiizerdütsch",
  gu: "ગુજરાતી",
  he: "עברית",
  hi: "हिन्दी",
  hy: "Հայերեն",
  id: "Bahasa Indonesia",
  is: "Íslenska",
  ka: "ქართული",
  kk: "Қазақша",
  km: "ខ្មែរ",
  kn: "ಕನ್ನಡ",
  ko: "한국어",
  lb: "Lëtzebuergesch",
  lv: "Latviešu",
  mk: "Македонски",
  ml: "മലയാളം",
  mn: "Монгол",
  mr: "मराठी",
  ms: "Bahasa Melayu",
  mt: "Malti",
  nb: "Norsk bokmål",
  ne: "नेपाली",
  nn: "Norsk nynorsk",
  no: "Norsk",
  pa: "ਪੰਜਾਬੀ",
  pt: "Português",
  ro: "Română",
  si: "සිංහල",
  sk: "Slovenčina",
  sl: "Slovenščina",
  sq: "Shqip",
  sv: "Svenska",
  sw: "Kiswahili",
  ta: "தமிழ்",
  te: "తెలుగు",
  uk: "Українська",
  ur: "اردو",
  uz: "Oʻzbekcha",
  "zh-cn": "中文（简体）",
  "zh-hans": "中文（简体）",
  "zh-hk": "中文（香港）"
};

/** The language's own name: of the tag, else of the language without its region; null for none known. */
export function languageName(tag: string): string | null {
  const named = (code: string): string | null =>
    OTHERS[code] ?? LANGUAGES.find((l) => l.code.toLowerCase() === code)?.name ?? null;
  const code = tag.toLowerCase();
  return named(code) ?? named(code.split("-")[0]);
}

/** Every name there is, once. */
export const languageNames = (): string[] =>
  LANGUAGES.map((l) => l.name)
    .concat(Object.keys(OTHERS).map((code) => OTHERS[code] ?? ""))
    .filter((name, i, all) => all.indexOf(name) === i);
