// SPDX-License-Identifier: GPL-3.0-only
// Small helpers for the Node 4 floor (no Array#includes).

export function contains(list: readonly string[], value: string): boolean {
  return list.some(function (item) {
    return item === value;
  });
}
