// SPDX-License-Identifier: GPL-3.0-only
// A small, strict XML reader for widget config files: elements, attributes and text.

// Every reader of a config.xml (the store's readConfigXml, the packer that
// rewrites a catalog widget and the catalog's scanner) goes through parseXml,
// so all of them see the same elements. A tag ends at the first ">" outside
// quotes; comments, CDATA and processing instructions are read as such. What
// it does not fully read refuses the document instead of being guessed at: a
// DOCTYPE (and with it any entity but the five predefined ones), an encoding
// other than UTF-8, a malformed or unbalanced tag, an attribute given twice
// (also under two prefixes, which the TV's parser reads as one name),
// characters XML does not allow, and anything outside the root element but
// comments and processing instructions. The list holds names as written:
// namespaceOf resolves a prefix, and the other callers match an element by its
// local name under any prefix.

import { codedError } from "./errors";

export interface XmlAttribute {
  /** As written, prefix included. */
  name: string;
  /** Without the prefix. */
  local: string;
  /** Decoded, whitespace normalised as an XML parser does. */
  value: string;
  /** The span of `name="value"` in the text. */
  start: number;
  end: number;
}

export interface XmlElement {
  name: string;
  local: string;
  attributes: XmlAttribute[];
  /** The parent's index in the list, -1 for the root. */
  parent: number;
  /** The open tag spans start to openEnd, the whole element start to end. */
  start: number;
  openEnd: number;
  /** Where the close tag starts; openEnd for an empty-element tag. */
  closeStart: number;
  end: number;
  /** The element's own text and CDATA, decoded; its children's text is not included. */
  text: string;
}

const NAME = /^[A-Za-z_][A-Za-z0-9._-]*(?::[A-Za-z_][A-Za-z0-9._-]*)?$/;
// Control characters and the two non-characters XML does not allow.
const FORBIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/;
const PREDEFINED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function bad(message: string): Error {
  return codedError("CONFIG_INVALID", "The config.xml is not read: " + message);
}

function isSpace(char: string): boolean {
  return char === " " || char === "\t" || char === "\r" || char === "\n";
}

function localName(name: string): string {
  return name.slice(name.indexOf(":") + 1);
}

// Character and predefined entity references; any other "&" refuses the document.
function decode(raw: string): string {
  return raw.replace(
    /&(?:#x([0-9A-Fa-f]+)|#([0-9]+)|([A-Za-z]+));|&/g,
    function (_all: string, hex?: string, decimal?: string, entity?: string) {
      if (entity) {
        if (!Object.prototype.hasOwnProperty.call(PREDEFINED, entity))
          throw bad("an entity other than the predefined five: &" + entity.slice(0, 40) + ";");
        return PREDEFINED[entity];
      }
      if (!hex && !decimal) throw bad("a bare '&'");
      const code = hex ? parseInt(hex, 16) : parseInt(String(decimal), 10);
      const allowed =
        code === 0x9 ||
        code === 0xa ||
        code === 0xd ||
        (code >= 0x20 && code <= 0xd7ff) ||
        (code >= 0xe000 && code <= 0xfffd) ||
        (code >= 0x10000 && code <= 0x10ffff);
      if (!allowed) throw bad("a reference to a character XML does not allow");
      if (code < 0x10000) return String.fromCharCode(code);
      const offset = code - 0x10000;
      return String.fromCharCode(0xd800 + (offset >> 10), 0xdc00 + (offset & 0x3ff));
    }
  );
}

// A state machine over the text: it reads best whole, in the order of the grammar it follows (and
// core takes no parser from outside: it has no runtime dependencies).
/** The elements of `text` in document order; the first is the root. */
export function parseXml(text: string): XmlElement[] {
  if (FORBIDDEN.test(text)) throw bad("it holds a character XML does not allow");
  const elements: XmlElement[] = [];
  const open: number[] = [];
  const begin = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  let rootClosed = false;
  let i = begin;

  function skipSpace(from: number): number {
    let at = from;
    while (at < text.length && isSpace(text.charAt(at))) at += 1;
    return at;
  }

  function readName(from: number): { name: string; end: number } {
    let at = from;
    while (at < text.length && !/[\s/>=]/.test(text.charAt(at))) at += 1;
    const name = text.slice(from, at);
    if (!NAME.test(name)) throw bad("a bad name: " + name.slice(0, 40));
    return { name: name, end: at };
  }

  function addText(raw: string): void {
    if (raw.includes("]]>")) throw bad("']]>' in text");
    if (!open.length) {
      if (!/^[ \t\r\n]*$/.test(raw)) throw bad("text outside the root element");
      return;
    }
    elements[open[open.length - 1]].text += decode(raw.replace(/\r\n?/g, "\n"));
  }

  function closed(marker: string, from: number, what: string): number {
    const at = text.indexOf(marker, from);
    if (at < 0) throw bad("a " + what + " is not closed");
    return at;
  }

  while (i < text.length) {
    const lt = text.indexOf("<", i);
    addText(text.slice(i, lt < 0 ? text.length : lt));
    if (lt < 0) break;
    if (text.startsWith("<!--", lt)) {
      const close = closed("-->", lt + 4, "comment");
      const body = text.slice(lt + 4, close);
      if (body.includes("--") || body.endsWith("-")) throw bad("'--' inside a comment");
      i = close + 3;
    } else if (text.startsWith("<![CDATA[", lt)) {
      if (!open.length) throw bad("CDATA outside the root element");
      const close = closed("]]>", lt + 9, "CDATA section");
      elements[open[open.length - 1]].text += text.slice(lt + 9, close).replace(/\r\n?/g, "\n");
      i = close + 3;
    } else if (text.startsWith("<!", lt)) {
      throw bad("a DOCTYPE or other declaration");
    } else if (text.startsWith("<?", lt)) {
      const close = closed("?>", lt + 2, "processing instruction");
      const body = text.slice(lt + 2, close);
      const target = /^[A-Za-z_][A-Za-z0-9._:-]*/.exec(body);
      if (!target) throw bad("a processing instruction without a target");
      if (target[0].toLowerCase() === "xml") {
        if (lt !== begin) throw bad("an XML declaration that is not at the start");
        const encoding = /\sencoding\s*=\s*(["'])(.*?)\1/.exec(body);
        if (encoding && encoding[2].toLowerCase() !== "utf-8")
          throw bad("an encoding other than UTF-8");
      }
      i = close + 2;
    } else if (text.charAt(lt + 1) === "/") {
      const read = readName(lt + 2);
      const end = skipSpace(read.end);
      if (text.charAt(end) !== ">") throw bad("a close tag is not closed");
      const index = open.pop();
      if (index === undefined || elements[index].name !== read.name)
        throw bad("a close tag that does not match: </" + read.name + ">");
      elements[index].closeStart = lt;
      elements[index].end = end + 1;
      if (!open.length) rootClosed = true;
      i = end + 1;
    } else {
      if (rootClosed) throw bad("more than one root element");
      const read = readName(lt + 1);
      const attributes: XmlAttribute[] = [];
      const seen: Record<string, boolean> = Object.create(null) as Record<string, boolean>;
      let at = read.end;
      let empty = false;
      for (;;) {
        const before = at;
        at = skipSpace(at);
        if (text.charAt(at) === ">") {
          at += 1;
          break;
        }
        if (text.startsWith("/>", at)) {
          at += 2;
          empty = true;
          break;
        }
        if (at === before || at >= text.length) throw bad("a tag is malformed: " + read.name);
        const attribute = readName(at);
        let quoteAt = skipSpace(attribute.end);
        if (text.charAt(quoteAt) !== "=") throw bad("an attribute without a value");
        quoteAt = skipSpace(quoteAt + 1);
        const quote = text.charAt(quoteAt);
        if (quote !== '"' && quote !== "'") throw bad("an attribute value without quotes");
        const close = closed(quote, quoteAt + 1, "attribute value");
        const raw = text.slice(quoteAt + 1, close);
        if (raw.includes("<")) throw bad("'<' in an attribute value");
        const local = localName(attribute.name);
        // xmlns:x declarations are kept apart from the attributes they could shadow.
        const key = /^xmlns(?::|$)/.test(attribute.name) ? attribute.name : local;
        if (seen[key]) throw bad("an attribute given twice: " + attribute.name);
        seen[key] = true;
        attributes.push({
          name: attribute.name,
          local: local,
          value: decode(raw.replace(/\r\n|[\r\n\t]/g, " ")),
          start: at,
          end: close + 1
        });
        at = close + 1;
      }
      const index = elements.length;
      elements.push({
        name: read.name,
        local: localName(read.name),
        attributes: attributes,
        parent: open.length ? open[open.length - 1] : -1,
        start: lt,
        openEnd: at,
        closeStart: at,
        end: at,
        text: ""
      });
      if (!empty) open.push(index);
      else if (!open.length) rootClosed = true;
      i = at;
    }
  }
  if (!elements.length || open.length) throw bad("the document is not complete");
  return elements;
}

/** An attribute's value by its local name under any prefix (namespace declarations aside). */
export function attributeOf(element: XmlElement, local: string): string | undefined {
  for (let i = 0; i < element.attributes.length; i += 1) {
    const attribute = element.attributes[i];
    if (attribute.local === local && !/^xmlns(?::|$)/.test(attribute.name)) return attribute.value;
  }
  return undefined;
}

/** The namespace that the element's prefix stands for; undefined when nothing declares it. */
export function namespaceOf(elements: XmlElement[], element: XmlElement): string | undefined {
  const colon = element.name.indexOf(":");
  const declaration = colon < 0 ? "xmlns" : "xmlns:" + element.name.slice(0, colon);
  let at = element;
  for (;;) {
    const found = at.attributes.find(function (attribute) {
      return attribute.name === declaration;
    });
    if (found || at.parent < 0) return found?.value;
    at = elements[at.parent];
  }
}
