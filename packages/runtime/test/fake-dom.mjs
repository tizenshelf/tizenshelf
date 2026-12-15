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
  get ownerDocument() {
    return { createElement: (tagName) => new FakeElement(tagName) };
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
  set innerHTML(value) {
    this.children = [];
    this.own = value;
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
    hint: root.find("p")?.textContent ?? null,
    delay: root.find("i")?.style.animationDelay ?? null
  };
}
