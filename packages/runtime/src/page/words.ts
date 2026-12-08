// SPDX-License-Identifier: GPL-3.0-only
// The words of a page that stands alone (the offer in an app, the update screen): every language's
// own few strings, put in by the build (scripts/words.mjs) as one JSON text each, so only the
// language shown is parsed.

export type Words = Record<string, string | undefined>;

/** Maps a locale tag ("it-IT", "pt_PT", "sr-Latn-RS") to the code of a language in `all`, "en" when none fits. */
export function wordsCode(all: Record<string, string>, tag: string): string {
  const parts = tag.replace(/_/g, "-").toLowerCase().split("-");
  let code = parts[0];
  if (code === "pt") code = parts[1] === "pt" ? "pt-PT" : "pt-BR";
  else if (code === "sr" && parts.indexOf("latn") > 0) code = "sr-Latn";
  return Object.prototype.hasOwnProperty.call(all, code) ? code : "en";
}

/** The strings of the language that fits `tag`. */
export function wordsFor(all: Record<string, string>, tag: string): Words {
  return JSON.parse(all[wordsCode(all, tag)]) as Words;
}

/** Whether the language that fits `tag` is written from right to left. */
export function isRightToLeft(tag: string): boolean {
  return /^ar\b/i.test(tag);
}

/**
 * The text of `key` with `{name}` put in. In a right-to-left sentence the name is set apart from
 * the sentence's direction, so a Latin name with its version stays whole.
 */
export function say(words: Words, key: string, name = ""): string {
  const text = words[key] ?? "";
  const own = /[\u0590-\u08ff]/.test(text) ? "\u2068" + name + "\u2069" : name;
  return text.replace("{name}", () => own);
}
