// SPDX-License-Identifier: GPL-3.0-only
// The tile of an app without an icon, in the store and on the app's own start screen: its first
// letter on a gradient picked from the entry id, so the same app has the same colour everywhere.
// An app that is only tried has two letters.

const GRADIENTS: [string, string][] = [
  ["#ff6a4f", "#d0221f"],
  ["#3a2873", "#120b28"],
  ["#2a8cc4", "#0c2f4d"],
  ["#6f3a8f", "#311845"],
  ["#ff8a3d", "#b23a17"],
  ["#2f9e6e", "#124a35"],
  ["#497cfd", "#162a73"],
  ["#da83be", "#6d2a57"]
];

/** The two colours of the letter tile of `entryId`. */
export function letterGradient(entryId: string): [string, string] {
  let n = 0;
  for (let i = 0; i < entryId.length; i += 1) n = (n * 31 + entryId.charCodeAt(i)) % 2147483647;
  return GRADIENTS[n % GRADIENTS.length];
}

/** The CSS background of the letter tile of `entryId`. */
export function letterTileBackground(entryId: string): string {
  const pair = letterGradient(entryId);
  return "linear-gradient(155deg," + pair[0] + "," + pair[1] + ")";
}

/** Two letters: "TL", "Ko". Four of the apps that wait begin with a T. */
export function letters(name: string): string {
  const words = name
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .split(/[\s\-_.,:;!?/\\|()[\]{}+&'"\u2019]+/)
    .filter((w) => w !== "");
  // (a letter outside the first plane is two characters)
  const first = (w: string): string =>
    /^[\ud800-\udbff][\udc00-\udfff]/.test(w) ? w.slice(0, 2) : w.charAt(0);
  if (words.length > 1) return first(words[0]).toUpperCase() + first(words[1]).toUpperCase();
  const one = first(words[0] ?? "?");
  return one.toUpperCase() + first((words[0] ?? "").slice(one.length));
}
