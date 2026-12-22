// SPDX-License-Identifier: GPL-3.0-only
// Small helpers for the Node 4 floor (no Array#includes).

export function contains(list: readonly string[], value: string): boolean {
  return list.some(function (item) {
    return item === value;
  });
}

/**
 * A stranger's text for the screen: one line of at most `max` characters, without the control
 * characters and without those that turn the reading direction around (a name could hide another).
 */
export function plain(value: unknown, max: number): string {
  return String(value)
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ")
    .replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, "")
    .trim()
    .slice(0, max);
}
