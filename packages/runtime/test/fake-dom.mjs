// A small fake of the page's elements, for the scripts that draw the start screen (start-screen.ts)
// when they run in a test sandbox.
export class FakeElement {
  constructor(tagName) {
    this.tagName = tagName;
    this.children = [];
    this.style = {};
    this.attributes = {};
    this.className = "";
    this.own = "";
    this.parentNode = null;
  }
  appendChild(child) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  removeChild(child) {
    this.children = this.children.filter((own) => own !== child);
    child.parentNode = null;
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }
  getAttribute(name) {
    return this.attributes[name] ?? null;
  }
  cloneNode() {
    const copy = new FakeElement(this.tagName);
    Object.assign(copy, this, { children: [], attributes: { ...this.attributes } });
    this.children.forEach((child) => copy.appendChild(child.cloneNode()));
    return copy;
  }
  /** Enough of the real thing to see what a page is made of. */
  get outerHTML() {
    const escaped = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;");
    const src = this.src ? ` src="${escaped(this.src)}"` : "";
    const inner = escaped(this.own) + this.children.map((child) => child.outerHTML).join("");
    return `<${this.tagName}${src}>${inner}</${this.tagName}>`;
  }
  getElementsByTagName(tagName) {
    const found = this.find(tagName);
    return found ? [found] : [];
  }
  querySelector(tagName) {
    return this.find(tagName);
  }
  get firstChild() {
    return this.children[0] ?? null;
  }
  /** Reads the plain markup of core's start-markup.ts. */
  set innerHTML(value) {
    this.children = [];
    this.own = "";
    const open = [this];
    for (const [, end, tag, attributes, text] of value.matchAll(/<(\/?)(\w+)([^>]*)>|([^<]+)/g)) {
      if (text) open[0].own += text;
      else if (end) open.shift();
      else {
        const element = open[0].appendChild(new FakeElement(tag));
        element.className = /class="([^"]*)"/.exec(attributes)?.[1] ?? "";
        element.src = /src="([^"]*)"/.exec(attributes)?.[1];
        if (tag !== "img") open.unshift(element);
      }
    }
  }
  set textContent(value) {
    this.children = [];
    this.own = value;
  }
  get textContent() {
    return this.own + this.children.map((child) => child.textContent).join("");
  }
  /** The first element below this one with `tagName`, or null. */
  find(tagName) {
    for (const child of this.children) {
      if (child.tagName === tagName) return child;
      const below = child.find(tagName);
      if (below) return below;
    }
    return null;
  }
}

/** What a start screen in `root` shows: its class, icon, title, hint and line. */
export function startShown(root) {
  const icon = root.find("div");
  const picture = icon && icon.find("img");
  const letter = icon && icon.find("span");
  return {
    className: root.className,
    dir: root.getAttribute("dir"),
    background: root.style.background,
    lang: root.getAttribute("lang"),
    icon: picture ? picture.src : null,
    tile: letter ? icon.style.backgroundImage + " " + letter.textContent : null,
    title: root.find("h1")?.textContent ?? null,
    hint: root.find("p")?.textContent ?? null
  };
}

/** A page's storage over the plain object `items`. */
export function fakeStorage(items = {}) {
  return {
    getItem: (key) => items[key] ?? null,
    setItem: (key, value) => (items[key] = String(value)),
    removeItem: (key) => delete items[key]
  };
}
