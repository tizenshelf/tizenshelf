// SPDX-License-Identifier: GPL-3.0-only
// The few lines the page runs in the browser: show the current view, send what the person does,
// and keep what only the page knows: the open sheet, the step acknowledged, the time waited.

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

export const CLIENT_SCRIPT = `(function () {
  var base = location.pathname.replace(/[^/]*$/, "");
  var app = document.getElementById("app");
  var last = "";
  var step = app.getAttribute("data-step");
  var arts = [];
  var scanned = false;
  var started = false;
  var misses = 0;
  var still = 0;
  var late = 0;
  var waiting = false;
  var morph = ${morph.toString()};
  var paint = ${paint.toString()};
  function visible(selector) {
    var all = app.querySelectorAll(selector);
    for (var i = 0; i < all.length; i++) if (all[i].getClientRects().length) return all[i];
    return null;
  }
  function heading() {
    var h = visible(".hl");
    if (h) h.focus({ preventScroll: true });
  }
  // A new part of the same step (the TV answered, then the sign-in) enters as a new step does.
  function enter() {
    app.className = "";
    app.style.setProperty("--since", "0ms");
    if (app.offsetWidth >= 0) app.className = "in";
  }
  // The window onto the TV holds 1000 x 720 of the TV's units at any size (Art.kt, cameraOf): Home and
  // Apps from their left margin, Home down to its tiles' labels, Apps from its title.
  function fit() {
    var win = visible(".win");
    if (!win) return;
    var html = document.documentElement;
    var root = html.style;
    root.setProperty("--ww", String(win.clientWidth));
    root.setProperty("--wh", String(win.clientHeight));
    var scale = Math.min(win.clientWidth / 1000, win.clientHeight / 720);
    if (!scale) return;
    var across = win.clientWidth / scale;
    var down = win.clientHeight / scale;
    root.setProperty("--left", String(across >= 1648 ? 824 : Math.min(76 + across / 2, 1648 - across / 2)));
    root.setProperty("--home", String(918 - down / 2));
    root.setProperty("--apps", String(Math.max(392, 24 + down / 2)));
    var z = String(scale);
    if (root.getPropertyValue("--z") === z) return;
    html.removeAttribute("data-fit");
    root.setProperty("--z", z);
    requestAnimationFrame(function () { requestAnimationFrame(function () { html.setAttribute("data-fit", ""); }); });
  }
  addEventListener("resize", fit);
  var calm = matchMedia("(prefers-reduced-motion: reduce)");
  // What the server's markup cannot carry: the bar's share, the window's scale, a digit that lands.
  function settle(first) {
    var waves = app.querySelectorAll(".pb[data-p]");
    for (var i = 0; i < waves.length; i++) waves[i].style.setProperty("--p", waves[i].getAttribute("data-p"));
    // The new tile's share, as a custom property: the page may carry no inline style.
    var wins = app.querySelectorAll(".win[data-share]");
    for (var k = 0; k < wins.length; k++) wins[k].style.setProperty("--share", wins[k].getAttribute("data-share"));
    fit();
    // A part typed into a box of the TV's dialog drops in from above, as the key reaches the TV.
    var digits = app.querySelectorAll(".tb .v");
    for (var j = 0; j < digits.length; j++) {
      var now = digits[j].textContent;
      if (!first && arts[j] !== undefined && arts[j] !== now && digits[j].animate) {
        digits[j].animate(calm.matches ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 0, transform: "translateY(-${String(motion.drop)}px)" }, { opacity: 1, transform: "none" }], { duration: calm.matches ? ${String(motion.reduced)} : 220, easing: "${motion.decelerate}" });
      }
      arts[j] = now;
    }
    var now = app.getAttribute("data-step");
    if (now !== step || first) {
      step = now;
      started = false;
      if (!first) {
        ["data-open", "data-noanswer", "data-tab", "data-still", "data-late"].forEach(function (name) { app.removeAttribute(name); });
        if (now === "find" || now === "developer-mode") app.removeAttribute("data-ack");
      }
      if (!first) heading();
    }
    // The wait for the TV starts once the address is typed (its line shows then): Check again and
    // the likeliest question come 30 seconds after it, what usually went wrong after three minutes.
    // The lock step needs none: the engine says when its answer is late (lockLate).
    // A TV that is off is restarting, which takes longer than 30 seconds: it is asked after three minutes.
    var waits = step === "developer-mode" && !!app.querySelector(".acts.stack.wait") && (app.querySelector("[data-off]") ? "off" : "on");
    if (waits !== waiting) {
      waiting = waits;
      clearTimeout(still);
      clearTimeout(late);
      app.removeAttribute("data-late");
      app.removeAttribute("data-still");
      if (waits) {
        late = setTimeout(function () { app.setAttribute("data-late", ""); }, waits === "off" ? 180000 : 30000);
        still = setTimeout(function () { app.setAttribute("data-still", ""); }, 180000);
      }
    }
    if (!scanned && app.querySelector("[data-autoscan]")) {
      scanned = true;
      send({ type: "scan" });
    }
    // Signed in after Continue: the certificate is in hand and the install starts by itself.
    var start = app.querySelector(".on-ready [data-ack][data-act]");
    if (!started && start && app.hasAttribute("data-ack")) {
      started = true;
      send(JSON.parse(start.getAttribute("data-act")));
    }
  }
  // A new step or a new headline is a fade through: the old words fade out, then the new ones
  // fade in. A redraw within the same words changes only what differs.
  var leaving = 0;
  var pending = "";
  var drawn = "";
  var told = "";
  function part(pattern, html) {
    var found = pattern.exec(html);
    return found ? found[1] : "";
  }
  function moved(html) {
    var step = /data-step="([a-z-]+)"/;
    var title = /<h1 class="hl"[^>]*>([^<]*)</;
    return drawn && (part(step, html) !== part(step, drawn) || part(title, html) !== part(title, drawn));
  }
  function draw(html) {
    var sameStep = part(/data-step="([a-z-]+)"/, html) === app.getAttribute("data-step");
    var fade = moved(html);
    drawn = html;
    paint(app, html, ${String(motion.enterWindow)});
    if (fade && sameStep) {
      enter();
      // The button that was pressed went with the old words: focus goes on at the new ones.
      if (document.activeElement === document.body) heading();
    }
    settle(false);
    // New words start at their title.
    if (fade) scrollTo(0, 0);
    // What the TV wants of the person stands under a button: with large text, or in a low window, that
    // may be under the edge. A line that only says what goes on moves nothing.
    var said = app.querySelector(".said.ask,.said.bad");
    if (said && said.textContent !== told) said.scrollIntoView({ block: "nearest" });
    told = said ? said.textContent : "";
  }
  function show(html) {
    pending = html;
    if (leaving) return;
    if (!moved(html)) return draw(html);
    app.classList.add("out");
    leaving = setTimeout(function () {
      leaving = 0;
      draw(pending);
    }, ${String(motion.fadeOut)});
  }
  function refresh() {
    fetch(base + "view", { cache: "no-store" })
      .then(function (r) {
        if (!r.ok) throw new Error(String(r.status));
        return r.text();
      })
      .then(function (html) {
        misses = 0;
        app.removeAttribute("data-offline");
        if (html === last) return;
        last = html;
        show(html);
      })
      .catch(function () {
        // Three misses in a row: the installer is not running any more, and the page says so.
        misses += 1;
        if (misses >= 3) app.setAttribute("data-offline", "");
      });
  }
  function send(action) {
    return fetch(base + "act", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(action)
    }).then(refresh, refresh);
  }
  function close() {
    var open = app.getAttribute("data-open");
    if (!open) return;
    app.removeAttribute("data-open");
    var opener = visible('[data-open="' + open + '"]');
    if (opener) opener.focus();
  }
  document.addEventListener("click", function (event) {
    var target = event.target.closest("[data-quit],[data-settings],[data-update],[data-open],[data-close],[data-ack],[data-choose],[data-signin],[data-act]");
    if (!target || target.disabled) return;
    if (target.hasAttribute("data-update")) {
      fetch(base + "update", { method: "POST" });
      return;
    }
    if (target.hasAttribute("data-quit")) {
      fetch(base + "quit", { method: "POST" });
      return;
    }
    if (target.hasAttribute("data-settings")) {
      fetch(base + "network-settings", { method: "POST" });
      return;
    }
    if (target.hasAttribute("data-open")) {
      var name = target.getAttribute("data-open");
      app.setAttribute("data-open", name);
      var field = visible('[data-form="' + name + '"] input, [data-form="' + name + '"] textarea');
      if (field) field.focus();
      return;
    }
    if (target.hasAttribute("data-close")) return close();
    if (target.hasAttribute("data-signin")) {
      app.setAttribute("data-tab", "");
      app.removeAttribute("data-noanswer");
      return;
    }
    if (target.hasAttribute("data-ack")) {
      app.setAttribute("data-ack", "");
      enter();
      heading();
    }
    if (target.hasAttribute("data-choose")) {
      var chosen = app.querySelector('input[name="tv"]:checked');
      if (chosen) send({ type: "choose", ip: chosen.value });
      return;
    }
    if (target.hasAttribute("data-act")) send(JSON.parse(target.getAttribute("data-act")));
  });
  document.addEventListener("submit", function (event) {
    event.preventDefault();
    var form = event.target;
    var kind = form.getAttribute("data-form");
    var input = form.querySelector("input, textarea");
    var value = input ? input.value.trim() : "";
    if (!value) return input && input.focus();
    if (kind === "address") send({ type: "address", ip: value });
    else if (kind === "paste") send({ type: "answer", text: value });
  });
  // A step back has no button: Alt+Left, or the mouse's back button, takes it where one exists.
  function back() {
    if (!app.querySelector("[data-can-back]")) return;
    // Back from the sign-in goes to "Your TV trusts this computer"; anywhere else, a step back.
    if (step === "sign-in" && app.hasAttribute("data-ack")) {
      app.removeAttribute("data-ack");
      app.removeAttribute("data-open");
      enter();
      heading();
    } else send({ type: "back" });
  }
  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape") close();
    // A key that is held down repeats: it is one step back.
    if (event.repeat) return;
    if ((event.altKey && event.key === "ArrowLeft") || event.key === "BrowserBack") back();
  });
  document.addEventListener("mouseup", function (event) {
    if (event.button === 3) back();
  });
  // Back from Samsung's tab: an answer that has not come within a few seconds is not coming by itself.
  window.addEventListener("focus", function () {
    if (!app.hasAttribute("data-tab")) return;
    setTimeout(function () {
      if (!app.hasAttribute("data-tab")) return;
      app.removeAttribute("data-tab");
      if (step === "sign-in" && app.querySelector("[data-idle]")) app.setAttribute("data-noanswer", "");
    }, 3000);
  });
  if (!(window.CSS && CSS.registerProperty)) document.documentElement.classList.add("plain");
  setInterval(refresh, 1000);
  // A host that runs the engine in this page says when its state changed.
  window.addEventListener("tizenshelf-state", refresh);
  settle(true);
  refresh();
})();`;
