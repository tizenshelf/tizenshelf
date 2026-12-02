// Small helpers for the Node 4 floor (no Array#includes).
// Written for TizenShelf (GPL-3.0).

export function contains(list: readonly string[], value: string): boolean {
  return list.some(function (item) {
    return item === value;
  });
}
