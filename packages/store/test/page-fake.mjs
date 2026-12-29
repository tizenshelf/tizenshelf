import { createHmac } from "node:crypto";

// A fake store service for the page tests: the token appears after some reads, /state fails until the
// service is started.
export function fakeIo(options = {}) {
  const log = { started: 0, tokenReads: 0, requests: [], waits: 0, now: 0 };
  let up = false;
  const state = {
    apps: [],
    queue: [],
    catalog: null,
    settings: { firstRunDone: true },
    certificate: {},
    health: null
  };
  let onEvent = null;
  let openCount = 0;
  const io = {
    readToken: async () => (++log.tokenReads > (options.tokenAfter ?? 0) ? "tok" : null),
    readPortNote: async () => options.portNote ?? null,
    startService: async () => {
      log.started++;
      up = true;
    },
    request: async (method, path, token, body) => {
      log.requests.push([method, path, token, body]);
      if (!up) throw new Error("network");
      if (path.startsWith("/whoami")) {
        if (token !== "") throw new Error("the token must not go to /whoami");
        const nonce = path.split("=")[1];
        const secret = options.impostor ? "other" : "tok";
        return {
          status: 200,
          body: { proof: createHmac("sha256", secret).update(nonce).digest("hex") }
        };
      }
      if (path === "/state") return { status: 200, body: structuredClone(state) };
      if (path === "/undo")
        return { status: 409, body: { code: "UNDO_EXPIRED", message: "Too late" } };
      return { status: 200, body: { ok: true } };
    },
    openEvents: (path, handler, onError, onOpen) => {
      openCount++;
      onEvent = { handler, onError, onOpen };
      return { close() {} };
    },
    nonce: () => "0123456789abcdef0123456789abcdef",
    now: () => log.now,
    wait: async (ms) => {
      log.waits++;
      log.now += ms;
    }
  };
  return { io, log, state, events: () => onEvent, opens: () => openCount };
}

/**
 * A canvas's 2D context that draws nothing: every call is taken, gradients take colour stops, and
 * the pixels read back are a flat mid grey (new ones clear). `calls` lists the method names, in order.
 */
export function fakeContext() {
  const calls = [];
  const target = {
    calls,
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
    getImageData: (x, y, w, h) => ({ data: new Array(w * h * 4).fill(128) }),
    createImageData: (w, h) => ({ data: new Array(w * h * 4).fill(0) })
  };
  return new Proxy(target, {
    get(obj, name) {
      if (name in obj) {
        if (typeof obj[name] === "function") calls.push(name);
        return obj[name];
      }
      if (typeof name !== "string") return undefined;
      return () => {
        calls.push(name);
      };
    },
    set(obj, name, value) {
      obj[name] = value;
      return true;
    }
  });
}

/** The page's clock (performance.now) read from `now` from here on; Node 18 has it read-only. */
export function setClock(now) {
  Object.defineProperty(performance, "now", { configurable: true, writable: true, value: now });
}

// A document just big enough for preact to render into, so effects run as on the TV. No layout:
// every box is 0 x 0 at 0,0 unless `onElement` gives an element its own sizes.
export function fakeDocument(onElement = () => {}) {
  class Node {
    constructor(doc) {
      this.ownerDocument = doc;
      this.parentNode = null;
      this.childNodes = [];
    }
    get firstChild() {
      return this.childNodes[0] ?? null;
    }
    get nextSibling() {
      const all = this.parentNode ? this.parentNode.childNodes : [];
      return all[all.indexOf(this) + 1] ?? null;
    }
    insertBefore(node, before) {
      if (node.parentNode) node.parentNode.removeChild(node);
      const at = before ? this.childNodes.indexOf(before) : -1;
      if (at < 0) this.childNodes.push(node);
      else this.childNodes.splice(at, 0, node);
      node.parentNode = this;
      return node;
    }
    appendChild(node) {
      return this.insertBefore(node, null);
    }
    removeChild(node) {
      this.childNodes.splice(this.childNodes.indexOf(node), 1);
      node.parentNode = null;
      return node;
    }
    get textContent() {
      return this.nodeType === 3 ? this.data : this.childNodes.map((c) => c.textContent).join("");
    }
  }
  class Element extends Node {
    constructor(doc, name, ns) {
      super(doc);
      this.nodeType = 1;
      this.localName = name;
      this.namespaceURI = ns;
      this.attributes = {};
      this.listeners = {};
      this.style = {
        setProperty(key, value) {
          this[key] = value;
        }
      };
      this.offsetLeft = this.offsetTop = this.offsetWidth = this.offsetHeight = 0;
      this.offsetParent = null;
      this.scrollWidth = this.clientWidth = this.clientHeight = 0;
    }
    setAttribute(key, value) {
      this.attributes[key] = String(value);
    }
    getAttribute(key) {
      return this.attributes[key] ?? null;
    }
    removeAttribute(key) {
      delete this.attributes[key];
    }
    addEventListener(type, fn) {
      (this.listeners[type] ??= []).push(fn);
    }
    removeEventListener(type, fn) {
      const all = this.listeners[type] ?? [];
      if (all.includes(fn)) all.splice(all.indexOf(fn), 1);
    }
    dispatch(type, event = {}) {
      for (const fn of (this.listeners[type] ?? []).slice()) fn({ type, ...event });
    }
    get id() {
      return this.attributes.id ?? "";
    }
    set id(value) {
      this.attributes.id = value;
    }
    get className() {
      return this.attributes.class ?? "";
    }
    set className(value) {
      this.attributes.class = value;
    }
    get children() {
      return this.childNodes.filter((c) => c.nodeType === 1);
    }
    get firstElementChild() {
      return this.childNodes.find((c) => c.nodeType === 1) ?? null;
    }
    get parentElement() {
      return this.parentNode?.nodeType === 1 ? this.parentNode : null;
    }
    // Selectors: one class (".os-mq") or one attribute value ('[data-scroll="1"]'), all the page asks for.
    matches(selector) {
      const attr = /^\[([\w-]+)="(.*)"\]$/.exec(selector);
      if (attr) return this.attributes[attr[1]] === attr[2];
      return (this.attributes.class ?? "").split(" ").includes(selector.slice(1));
    }
    closest(selector) {
      for (let el = this; el; el = el.parentElement) if (el.matches(selector)) return el;
      return null;
    }
    querySelectorAll(selector) {
      const found = [];
      const walk = (node) => {
        for (const child of node.childNodes) {
          if (child.nodeType !== 1) continue;
          if (child.matches(selector)) found.push(child);
          walk(child);
        }
      };
      walk(this);
      return found;
    }
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] ?? null;
    }
    getBoundingClientRect() {
      return { top: 0, left: 0, width: 0, height: 0, right: 0, bottom: 0 };
    }
  }
  class Text extends Node {
    constructor(doc, data) {
      super(doc);
      this.nodeType = 3;
      this.data = String(data);
    }
  }
  const html = "http://www.w3.org/1999/xhtml";
  const doc = {
    createElement: (name) => doc.createElementNS(html, name),
    createElementNS(ns, name) {
      const el = new Element(doc, name, ns);
      if (name === "canvas") {
        el.getContext = () => fakeContext();
        el.toDataURL = (type) => "data:" + (type ?? "image/png") + ";base64,AA==";
        el.toBlob = (done, type) => {
          setTimeout(() => done(new Blob(["AA"], { type: type ?? "image/png" })), 1);
        };
      }
      if (name === "video") el.play = () => Promise.resolve();
      onElement(el);
      return el;
    },
    createTextNode: (data) => new Text(doc, data),
    // the page's own icon lookups use selector lists this document does not read: nothing found
    querySelector: (selector) =>
      /[ ,]/.test(selector) ? null : doc.documentElement.querySelector(selector),
    getElementById(id) {
      const find = (node) => {
        if (node.attributes?.id === id) return node;
        for (const child of node.childNodes) {
          const hit = find(child);
          if (hit) return hit;
        }
        return null;
      };
      return find(doc.documentElement);
    }
  };
  doc.documentElement = new Element(doc, "html", html);
  doc.head = doc.documentElement.appendChild(new Element(doc, "head", html));
  doc.body = doc.documentElement.appendChild(new Element(doc, "body", html));
  doc.addEventListener = doc.documentElement.addEventListener.bind(doc.documentElement);
  doc.removeEventListener = doc.documentElement.removeEventListener.bind(doc.documentElement);
  doc.dispatch = doc.documentElement.dispatch.bind(doc.documentElement);
  return doc;
}

// Taken before any test swaps the global for its own clock.
const realSetTimeout = setTimeout;
const realClearTimeout = clearTimeout;
// The timers that a draw waits for: Preact's own, and the short ones of the page.
const soon = new Set();
globalThis.setTimeout = function (run, ms = 0, ...args) {
  const timer = realSetTimeout(() => {
    soon.delete(timer);
    run(...args);
  }, ms);
  if (ms <= 60) soon.add(timer);
  return timer;
};
globalThis.clearTimeout = function (timer) {
  soon.delete(timer);
  realClearTimeout(timer);
};

/** Waits until the page has nothing left to draw: a slow machine only makes the wait longer. */
export async function settle() {
  do await new Promise((resolve) => realSetTimeout(resolve, 0));
  while (soon.size);
}

/**
 * Waits until `check()` is true, looking again each time the page's renders, effects and timers have
 * had a turn: a slow machine only makes the wait longer. Fails, naming `what`, after ten seconds.
 */
export async function until(check, what = "the condition") {
  const end = Date.now() + 10000;
  while (!check()) {
    if (Date.now() > end) throw new Error(what + " did not happen within 10 s");
    await new Promise((resolve) => realSetTimeout(resolve, 5));
  }
}
