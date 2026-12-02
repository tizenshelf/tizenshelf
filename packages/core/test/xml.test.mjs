import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { parseXml, attributeOf } = require("../dist/index.js");

const names = (xml) => parseXml(xml).map((element) => element.name);
const refused = (xml, message) =>
  assert.throws(() => parseXml(xml), { code: "CONFIG_INVALID" }, message ?? xml);

test("a tag ends at the first > outside quotes, in either quote style", () => {
  const [root, privilege, access] = parseXml(
    `<widget><tizen:privilege x=">" name='http://tizen.org/privilege/a'/>` +
      `<access y='">' origin="https://evil.example"></access ></widget >`
  );
  assert.equal(root.local, "widget");
  assert.equal(privilege.local, "privilege");
  assert.equal(attributeOf(privilege, "name"), "http://tizen.org/privilege/a");
  assert.equal(attributeOf(privilege, "x"), ">");
  assert.equal(access.parent, 0);
  assert.equal(attributeOf(access, "origin"), "https://evil.example");
});

test("comments, CDATA and processing instructions hold no elements", () => {
  const xml =
    '﻿<?xml version="1.0" encoding="utf-8"?>\n<!-- <a/> -->\n<w><?pi <b/> ?>' +
    "<n><![CDATA[<c/> & text]]> &amp; more &#x41;&#66;</n></w>\n<!-- after -->\n";
  assert.deepEqual(names(xml), ["w", "n"]);
  assert.equal(parseXml(xml)[1].text, "<c/> & text & more AB");
});

test("attribute values are decoded and their whitespace normalised", () => {
  const [element] = parseXml('<a v="x&#10;y\r\nz\tw &lt;&gt;&quot;&apos;&#x1F600;"/>');
  assert.equal(attributeOf(element, "v"), "x\ny z w <>\"'\u{1F600}");
});

test("positions cover each attribute and each element with its close tag", () => {
  const xml = "<w a=\"1\">\n  <p n='2'>t</p>\n  <q/>\n</w>";
  const [w, p, q] = parseXml(xml);
  assert.equal(xml.slice(p.start, p.end), "<p n='2'>t</p>");
  assert.equal(xml.slice(p.attributes[0].start, p.attributes[0].end), "n='2'");
  assert.equal(xml.slice(q.start, q.end), "<q/>");
  assert.equal(xml.slice(w.closeStart, w.end), "</w>");
  assert.equal(q.closeStart, q.end);
});

test("documents another parser could read differently are refused", () => {
  for (const xml of [
    '<!DOCTYPE w [<!ENTITY e "<privilege/>">]><w>&e;</w>',
    "<w>&e;</w>",
    "<w>a & b</w>",
    '<w a="&#0;"/>',
    "<w>\u0001</w>",
    '<?xml version="1.0" encoding="UTF-16"?><w/>',
    ' <?xml version="1.0"?><w/>',
    '<w a="1" a="2"/>',
    '<w tizen:package="A" package="B"/>',
    '<w a="1"b="2"/>',
    "<w a=1/>",
    '<w a="<"/>',
    "<w><a></b></w>",
    "<w>",
    "<w/><w/>",
    "text<w/>",
    "<w/>text",
    "<w><!-- a -- b --></w>",
    "<w><!-- a ---></w>",
    "<w>]]></w>",
    "<![CDATA[x]]><w/>",
    "<w a='1'/>",
    "<1w/>",
    "<a:b:c/>",
    ""
  ]) {
    refused(xml);
  }
});

test("namespace declarations are kept apart from attributes", () => {
  const [w] = parseXml('<w xmlns:name="urn:x" xmlns="urn:y" name="n"/>');
  assert.equal(attributeOf(w, "name"), "n");
  assert.equal(attributeOf(w, "xmlns"), undefined);
});

test("unclosed constructs, a nameless instruction and a bare attribute are refused by name", () => {
  for (const [xml, message] of [
    ["<w><!-- never closed</w>", /a comment is not closed/],
    ["<w><![CDATA[x</w>", /a CDATA section is not closed/],
    ['<w a="1/>', /attribute value is not closed/],
    ["<?1x?><w/>", /a processing instruction without a target/],
    ["<w></w x>", /a close tag is not closed/],
    ["<w a/>", /an attribute without a value/]
  ]) {
    assert.throws(() => parseXml(xml), { code: "CONFIG_INVALID", message }, xml);
  }
});
