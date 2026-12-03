// The few lines the page runs in the browser: show the current view, send clicks, copy text.
// Written for TizenShelf (GPL-3.0).

import { motion } from "./tokens";

// The little of the DOM these two use; the package builds without the DOM types.
interface Box {
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
  setAttribute(name: string, value: string): void;
  className: string;
  innerHTML: string;
  offsetWidth: number;
  style: { setProperty(name: string, value: string): void };
  classList: { add(name: string): void; remove(...names: string[]): void };
  closest(selector: string): Box | null;
  getBoundingClientRect(): { left: number; top: number; width: number; height: number };
  ownerDocument: { createElement(name: string): Box & Tree };
}

/** The little of a DOM node `morph` uses. */
export interface Tree {
  nodeType: number;
  nodeName: string;
  nodeValue: string | null;
  childNodes: ArrayLike<Tree>;
  lastChild: Tree | null;
  attributes?: ArrayLike<{ name: string; value: string }>;
  getAttribute?(name: string): string | null;
  setAttribute?(name: string, value: string): void;
  removeAttribute?(name: string): void;
  isEqualNode(other: Tree): boolean;
  cloneNode(deep: boolean): Tree;
  appendChild(node: Tree): unknown;
  replaceChild(node: Tree, old: Tree): unknown;
  removeChild(node: Tree): unknown;
}

/**
 * Makes `into` look like `from` and touches only what differs: a node that is the same before and
 * after stays in the page, so it does not flash, lose focus or restart its animation.
 */
export function morph(into: Tree, from: Tree): void {
  const now = into.childNodes;
  const next = from.childNodes;
  for (let index = 0; index < next.length; index++) {
    const old = now[index];
    const node = next[index];
    if (index >= now.length) into.appendChild(node.cloneNode(true));
    else if (old.isEqualNode(node)) continue;
    else if (old.nodeType === 3 && node.nodeType === 3) old.nodeValue = node.nodeValue;
    else if (old.nodeType === 1 && old.nodeName === node.nodeName) {
      const wanted = node.attributes ?? [];
      const had = old.attributes ?? [];
      for (let at = had.length - 1; at >= 0; at--) {
        if (node.getAttribute?.(had[at].name) === null) old.removeAttribute?.(had[at].name);
      }
      for (let at = 0; at < wanted.length; at++) {
        if (old.getAttribute?.(wanted[at].name) !== wanted[at].value) {
          old.setAttribute?.(wanted[at].name, wanted[at].value);
        }
      }
      morph(old, node);
    } else into.replaceChild(node.cloneNode(true), old);
  }
  while (now.length > next.length && into.lastChild) into.removeChild(into.lastChild);
}

/**
 * Puts a new view in place. A new step plays its entrance; any other redraw changes only what
 * differs, so the entrance and the loops run on untouched and nothing jumps.
 * Shared with the phone app; written to run as it is in any browser the page supports.
 */
export function paint(app: Box & Tree, html: string, enterMs: number): void {
  const found = /data-step="([a-z-]+)"/.exec(html);
  const step = found ? found[1] : "";
  const now = Date.now();
  let start = false;
  // The first view came with the page and has been entering since the page started.
  if (!app.hasAttribute("data-at")) {
    start = true;
    app.setAttribute(
      "data-at",
      String(now - (typeof performance !== "undefined" ? performance.now() : 0))
    );
  }
  if (app.getAttribute("data-step") !== step) {
    start = true;
    app.setAttribute("data-step", step);
    app.setAttribute("data-at", String(now));
    // A new step plays its entrance from the start, even if the last one had not finished.
    app.className = "";
  }
  if (start) {
    const since = now - Number(app.getAttribute("data-at"));
    // Reading the width makes the browser see the class go before it comes back.
    app.className = app.offsetWidth >= 0 && since < enterMs ? "in" : "";
    app.style.setProperty("--since", String(-since) + "ms");
  }
  const view = app.ownerDocument.createElement("div");
  view.innerHTML = html;
  morph(app, view);
}

/** A ripple that starts where the finger or the pointer went down and holds while it stays down. */
export function press(event: { target: unknown; clientX: number; clientY: number }): void {
  const start = event.target as Box | null;
  const element = start?.closest("button.card,.btn,.chip,.link");
  if (!element) return;
  const box = element.getBoundingClientRect();
  const x = event.clientX - box.left;
  const y = event.clientY - box.top;
  const reach =
    2 *
    Math.sqrt(Math.pow(Math.max(x, box.width - x), 2) + Math.pow(Math.max(y, box.height - y), 2));
  element.style.setProperty("--rx", String(x) + "px");
  element.style.setProperty("--ry", String(y) + "px");
  element.style.setProperty("--rs", String(reach) + "px");
  element.classList.remove("rip", "up");
  // Reading the width restarts the animation of a quick second press.
  if (element.offsetWidth >= 0) element.classList.add("rip");
}

/** The finger or the pointer came up (or the press became a scroll): the ripple fades. */
export function release(root: { querySelectorAll(selector: string): ArrayLike<Box> }): void {
  const held = root.querySelectorAll(".rip");
  for (let index = 0; index < held.length; index++) held[index].classList.add("up");
}

export const CLIENT_SCRIPT = `(function () {
  var base = location.pathname.replace(/[^/]*$/, "");
  var app = document.getElementById("app");
  var last = "";
  var morph = ${morph.toString()};
  var paint = ${paint.toString()};
  var press = ${press.toString()};
  var release = ${release.toString()};
  function typing() {
    var field = document.querySelector("textarea");
    return !!field && (field.value !== "" || document.activeElement === field);
  }
  function refresh() {
    fetch(base + "view", { cache: "no-store" })
      .then(function (r) { return r.text(); })
      .then(function (html) {
        if (html === last || typing()) return;
        last = html;
        paint(app, html, ${String(motion.enterWindow)});
      })
      .catch(function () {});
  }
  function send(action) {
    return fetch(base + "act", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(action)
    }).then(refresh, refresh);
  }
  document.addEventListener("pointerdown", press);
  ["pointerup", "pointercancel"].forEach(function (name) {
    document.addEventListener(name, function () { release(document); });
  });
  document.addEventListener("click", function (event) {
    var target = event.target.closest("[data-copy],[data-act]");
    if (!target) return;
    if (target.hasAttribute("data-copy")) {
      var text = target.getAttribute("data-copy");
      if (navigator.clipboard) navigator.clipboard.writeText(text);
      target.textContent = "Copied";
      target.classList.add("ok");
      return;
    }
    var action = JSON.parse(target.getAttribute("data-act"));
    if (target.hasAttribute("data-text")) {
      var field = document.querySelector(target.getAttribute("data-text"));
      action.text = field ? field.value : "";
      if (field) field.value = "";
    }
    send(action);
  });
  setInterval(refresh, 1000);
  refresh();
})();`;
