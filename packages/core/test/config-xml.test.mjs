import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { configXml, xml: xmlReader } = require("../dist/index.js");
const { buildConfigXml, checkOnlyManifest, readConfigXml, unknownParts } = configXml;

const base = {
  packageId: "TsCoreTst1",
  appName: "TizenShelf core test",
  version: "1.2.3",
  widgetId: "https://example.invalid/TsCoreTst1",
  contentSrc: "index.html",
  icon: "icon.png",
  privileges: ["http://tizen.org/privilege/internet"],
  accessOrigins: ["*"],
  allowNavigation: ["*"]
};

test("builds a config that reads back", () => {
  const xml = buildConfigXml(base);
  assert.match(xml, /<tizen:application id="TsCoreTst1\.App" package="TsCoreTst1"/);
  assert.match(xml, /required_version="2\.3"/);
  assert.match(xml, /<tizen:profile name="tv-samsung"\/>/);
  assert.match(xml, /screen-orientation="landscape"/);
  assert.match(xml, /background-support="enable"/);
  assert.deepEqual(readConfigXml(xml), {
    packageId: "TsCoreTst1",
    appName: "TizenShelf core test",
    version: "1.2.3",
    privileges: ["http://tizen.org/privilege/internet"],
    appId: "TsCoreTst1.App"
  });
});

test("escapes characters that would break the xml", () => {
  const config = {
    ...base,
    appName: 'Fish & <Chips> "X"',
    accessOrigins: ["https://a.example/?x=1&y=2"]
  };
  const xml = buildConfigXml(config);
  assert.ok(!xml.includes("<Chips>"));
  assert.ok(xml.includes("Fish &amp; &lt;Chips&gt; &quot;X&quot;"));
  assert.ok(xml.includes('origin="https://a.example/?x=1&amp;y=2"'));
  assert.equal(readConfigXml(xml).appName, config.appName);
});

test("values that would widen or break the config are refused", () => {
  const refused = [
    { privileges: ['http://tizen.org/privilege/a"b'] },
    { privileges: ["http://tizen.org/privilege/a&b"] },
    { privileges: ["https://tizen.org/privilege/internet"] },
    { privileges: ["http://evil.example/privilege/internet"] },
    { accessOrigins: ["http://insecure.example"] },
    { accessOrigins: ['https://a.example"/><x'] },
    { allowNavigation: ["https://a.example https://evil.example"] },
    { allowNavigation: ["*.example.com"] },
    { widgetId: "http://example.invalid/x" },
    { widgetId: 'https://x"y' }
  ];
  for (const change of refused) {
    assert.throws(
      () => buildConfigXml({ ...base, ...change }),
      (error) => error.code === "CONFIG_INVALID",
      JSON.stringify(change)
    );
  }
  buildConfigXml({
    ...base,
    privileges: ["http://developer.samsung.com/privilege/productinfo"],
    allowNavigation: ["https://a.example", "https://b.example"]
  });
});

test("comments and cdata are not read as config", () => {
  const xml = buildConfigXml(base);
  const comment =
    '<!-- <tizen:application id="X.App" package="Decoyxxxxx"/> <tizen:privilege name="http://tizen.org/privilege/evil"/> -->\n';
  const cdata = "<![CDATA[ <name>Decoy</name> <tizen:privilege name='x'/> ]]>\n";
  const read = readConfigXml(
    xml.replace("<widget", comment + "<widget").replace("<content", cdata + "<content")
  );
  assert.equal(read.packageId, "TsCoreTst1");
  assert.equal(read.appName, "TizenShelf core test");
  assert.deepEqual(read.privileges, ["http://tizen.org/privilege/internet"]);
});

test("a config with two applications, under any prefix, is refused on read", () => {
  const xml = buildConfigXml(base);
  for (const other of [
    '<tizen:application id="Other00000.App" package="Other00000" required_version="2.3"/>',
    '<t:application xmlns:t="http://tizen.org/ns/widgets" id="Other00000.App" package="Other00000"/>',
    '<application id="Other00000.App" package="Other00000"/>'
  ]) {
    assert.throws(
      () => readConfigXml(xml.replace("<content", other + "\n<content")),
      (error) => error.code === "CONFIG_INVALID",
      other
    );
  }
});

test("privileges are read whatever the quotes, a > in a value or a space before the close", () => {
  const xml = buildConfigXml(base).replace(
    "</widget>",
    '<tizen:privilege x=">" name="http://tizen.org/privilege/filesystem.write"/>\n' +
      "<tizen:privilege name='http://tizen.org/privilege/download'></tizen:privilege >\n" +
      '<t:privilege xmlns:t="http://tizen.org/ns/widgets" name="http://tizen.org/privilege/content.write"/>\n' +
      "</widget>"
  );
  assert.deepEqual(readConfigXml(xml).privileges, [
    "http://tizen.org/privilege/internet",
    "http://tizen.org/privilege/filesystem.write",
    "http://tizen.org/privilege/download",
    "http://tizen.org/privilege/content.write"
  ]);
});

test("a config with a doctype or a repeated package attribute is refused", () => {
  const xml = buildConfigXml(base);
  for (const changed of [
    xml.replace("<widget", '<!DOCTYPE widget [<!ENTITY p "x">]>\n<widget'),
    xml.replace('package="TsCoreTst1"', 'package="TsCoreTst1" tizen:package="Other00000"')
  ]) {
    assert.throws(
      () => readConfigXml(changed),
      (error) => error.code === "CONFIG_INVALID"
    );
  }
});

test("a bad package id or version is refused", () => {
  assert.throws(
    () => buildConfigXml({ ...base, packageId: "short" }),
    (error) => error.code === "CONFIG_INVALID"
  );
  assert.throws(
    () => buildConfigXml({ ...base, version: "1.2.300" }),
    (error) => error.code === "CONFIG_INVALID"
  );
  assert.throws(
    () => buildConfigXml({ ...base, version: "1.2" }),
    (error) => error.code === "CONFIG_INVALID"
  );
});

test("the spike's V4 widget is written and read back", () => {
  const xml = buildConfigXml({
    packageId: "TsSpikeV4A",
    appName: "S1 V4 debug",
    version: "0.0.1",
    widgetId: "https://spike.tizenshelf/TsSpikeV4A",
    contentSrc: "index.html",
    icon: "icon.png",
    privileges: [
      "http://tizen.org/privilege/internet",
      "http://tizen.org/privilege/application.launch",
      "http://tizen.org/privilege/tv.inputdevice"
    ],
    accessOrigins: ["*"],
    allowNavigation: ["*"],
    service: { src: "service/service.js", name: "S1 V4 debug service" }
  });
  assert.match(xml, /<feature name="http:\/\/tizen\.org\/feature\/web\.service"\/>/);
  assert.match(xml, /<tizen:service id="TsSpikeV4A\.Svc" type="ui"/);
  assert.match(xml, /<tizen:content src="service\/service\.js"\/>/);
  assert.match(xml, /<access origin="\*" subdomains="true"\/>/);
  const read = readConfigXml(xml);
  assert.equal(read.packageId, "TsSpikeV4A");
  assert.equal(read.version, "0.0.1");
  assert.equal(read.privileges.length, 3);
});

test("a content security policy and a given service id are written", () => {
  const xml = buildConfigXml({
    ...base,
    csp: "default-src 'self'",
    service: { id: "TsCoreTst1.Other", src: "s.js", name: "s" }
  });
  assert.match(xml, /<tizen:content-security-policy>default-src &apos;self&apos;</);
  assert.match(xml, /<tizen:service id="TsCoreTst1\.Other"/);
  // and read back as the TV applies it, entities decoded
  assert.equal(readConfigXml(xml).csp, "default-src 'self'");
  assert.equal(readConfigXml(buildConfigXml(base)).csp, undefined);
});

test("a config without package, version or name is refused on read", () => {
  assert.throws(
    () => readConfigXml("<widget/>"),
    (error) => error.code === "CONFIG_INVALID"
  );
});

test("a config without a package, a version or a name is refused", () => {
  const xml = buildConfigXml(base);
  for (const changed of [
    xml.replace(' package="TsCoreTst1"', ""),
    xml.replace(' version="1.2.3"', ""),
    xml.replace("<name>TizenShelf core test</name>", "")
  ]) {
    assert.throws(
      () => readConfigXml(changed),
      (error) =>
        error.code === "CONFIG_INVALID" && /no package, version or name/.test(error.message)
    );
  }
});

test("a widget with a manifest besides its config.xml is refused", () => {
  checkOnlyManifest(["config.xml", "helper/config.xml", "res/a.xml", "www/manifest.json"]);
  for (const name of [
    "tizen-manifest.xml",
    "Tizen-Manifest.XML",
    "tizen-manifest.xml/a",
    "res/wgt/config.xml",
    "RES/wgt/Config.xml/",
    "delta_info.xml"
  ]) {
    assert.throws(
      () => checkOnlyManifest(["config.xml", name]),
      { code: "PACK_INVALID", message: /second manifest/ },
      name
    );
  }
});

test("parts of a config.xml are known by namespace and name; the rest is listed", () => {
  const unknown = (inner, root = "") =>
    unknownParts(
      xmlReader.parseXml(
        `<widget xmlns="http://www.w3.org/ns/widgets" xmlns:tizen="http://tizen.org/ns/widgets"${root}>${inner}</widget>`
      )
    ).map((part) => part.what);
  const resume = "http://samsung.com/appcontrol/operation/eden_resume";
  assert.deepEqual(unknownParts(xmlReader.parseXml(buildConfigXml(base))), []);
  assert.deepEqual(
    unknown(
      `<z:setting xmlns:z="http://tizen.org/ns/widgets" context-menu="enable"/>
       <tizen:app-control><tizen:src name="a.html" reload="disable"/><tizen:operation name="${resume}"/></tizen:app-control>
       <description xml:lang="it">x</description><access origin="*" x=">"/>`
    ),
    []
  );
  const cases = [
    // the same name in another namespace, or in none
    ["<setting/>", "setting"],
    ["<tizen:content src='a.html'/>", "tizen:content"],
    ["<tizen:setting xmlns:tizen='urn:x'/>", "tizen:setting"],
    ["<y:setting/>", "y:setting"],
    // what an unknown part holds is not listed again
    ["<tizen:ime uuid='1'><tizen:language>en</tizen:language></tizen:ime>", "tizen:ime"],
    ["<content src='a.html'/><content src='b.html'/>", "content"],
    ["<tizen:setting nodisplay='true'/>", "nodisplay of tizen:setting"],
    ["<tizen:setting tizen:encryption='enable'/>", "tizen:encryption of tizen:setting"],
    ["<tizen:metadata key='other' value='1'/>", "tizen:metadata other"],
    ["<feature name='http://tizen.org/feature/other'/>", "feature http://tizen.org/feature/other"],
    [
      "<tizen:service id='A.b'><tizen:category name='other'/></tizen:service>",
      "tizen:category other"
    ],
    [
      `<tizen:app-control><tizen:operation name="${resume}"/><tizen:operation name="other"/></tizen:app-control>`,
      "tizen:app-control"
    ]
  ];
  for (const [inner, what] of cases) assert.deepEqual(unknown(inner), [what], inner);
  assert.deepEqual(unknown("", ' defaultlocale="it"'), ["defaultlocale of widget"]);
});
