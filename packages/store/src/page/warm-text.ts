// SPDX-License-Identifier: GPL-3.0-only
// The first app page opened after the store starts paid one long layout (about 250 ms on a TV,
// about 25 ms once warmed) that the second did not: the text's first shaping at the app page's
// sizes and weights, once per document. Laying the same styles out once while Home rests takes it
// out of the key's way.

/** How long Home has rested before the block is laid out. */
export const WARM_AFTER_MS = 2500;
const WORDS = "Hamburgefonstiv 0123456789";
/** The app page's text, by element and class, outermost first (app-view.tsx, app-parts.tsx). */
const PARTS: [string, string, number][] = [
  ["div", "ap", -1],
  ["div", "ap-tx", 0],
  ["h2", "", 1],
  ["div", "dev", 1],
  ["p", "tag", 1],
  ["div", "os-btn pri ap-pri", 0],
  ["div", "ap-sec", 0],
  ["h3", "", 6],
  ["p", "ap-desc", 6]
];

/**
 * Lays out one hidden, zero-size block with the app page's text styles (its inside as wide as
 * the screen, so lines break as they do there) and removes it a frame later.
 */
export function warmText(): void {
  const box = document.createElement("div");
  box.setAttribute("aria-hidden", "true");
  box.style.cssText =
    "position:absolute;left:0;top:0;width:0;height:0;overflow:hidden;visibility:hidden";
  const made: HTMLElement[] = [];
  for (const [name, cls, parent] of PARTS) {
    const el = document.createElement(name);
    if (cls) el.setAttribute("class", cls);
    if (parent < 0) el.style.width = "1920px";
    // (only the leaves carry words)
    if (!PARTS.some((p) => p[2] === made.length)) el.appendChild(document.createTextNode(WORDS));
    (parent < 0 ? box : made[parent]).appendChild(el);
    made.push(el);
  }
  document.body.appendChild(box);
  // (read: the layout happens now, not in the next frame)
  box.getBoundingClientRect();
  requestAnimationFrame(() => {
    if (box.parentNode) box.parentNode.removeChild(box);
  });
}

let warmed = false;

/** For Home's effect: the warm-up once Home has rested, once for the document; returns its cancel. */
export function warmOnRest(): (() => void) | undefined {
  if (warmed) return undefined;
  const timer = setTimeout(() => {
    if (warmed) return;
    warmed = true;
    warmText();
  }, WARM_AFTER_MS);
  return () => {
    clearTimeout(timer);
  };
}
