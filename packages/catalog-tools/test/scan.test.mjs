import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { tempDir } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const { scanPackage, readPackageDir } = require("../dist/index.js");

const text = (value) => Buffer.from(value);
const pkg = (files) =>
  new Map(
    Object.entries(files).map(([name, data]) => [name, Buffer.isBuffer(data) ? data : text(data)])
  );

const config = (privileges, origin = "https://api.example.invalid") =>
  `<?xml version="1.0"?>
<widget xmlns:tizen="http://tizen.org/ns/widgets" xmlns="http://www.w3.org/ns/widgets" id="https://x.invalid/a" version="1.0.0">
  <tizen:application id="TsDemo0001.App" package="TsDemo0001" required_version="2.3"/>
  <name>Demo</name>
  <access origin="${origin}" subdomains="true"/>
  <!-- <tizen:privilege name="http://tizen.org/privilege/in-a-comment"/> -->
  ${privileges.map((name) => `<tizen:privilege name="${name}"/>`).join("\n  ")}
</widget>`;

// High-entropy text of a given length: hex of a hash chain, which uses 16 symbols
// (4 bits), so base64 of the same bytes is used to pass the 4.8 bit limit.
function noise(length) {
  let out = "";
  let block = createHash("sha256").update("seed").digest();
  while (out.length < length) {
    out += block.toString("base64");
    block = createHash("sha256").update(block).digest();
  }
  return out.slice(0, length);
}

test("a clean package yields its privileges and hosts and no findings", () => {
  const result = scanPackage(
    pkg({
      "config.xml": config([
        "http://tizen.org/privilege/internet",
        "http://tizen.org/privilege/application.launch"
      ]),
      "index.html":
        '<html xmlns="http://www.w3.org/1999/xhtml"><script src="app.js"></script></html>',
      "js/app.js": 'fetch("https://Data.Example.invalid:8443/x?y=1").then(show);'
    })
  );
  assert.deepEqual(result.privileges, [
    "http://tizen.org/privilege/application.launch",
    "http://tizen.org/privilege/internet"
  ]);
  assert.deepEqual(result.hosts, ["api.example.invalid", "data.example.invalid"]);
  // Only config.xml declares: a host named in the code is a hint for reviewers, not a declaration.
  assert.deepEqual(result.declaredHosts, ["api.example.invalid"]);
  assert.deepEqual(result.findings, []);
});

test("each risky pattern is found with its file and line", () => {
  const result = scanPackage(
    pkg({
      "app.js": [
        "var ok = 1;",
        'var r = eval("1+1");',
        'var f = new Function("return 1");',
        'const cp = require("child_process");',
        'import { exec } from "node:child_process";',
        'var dir = "/home/owner/share/x";',
        "var port = 26101;",
        'sock.write("CNXN"); send("shell:0 debug " + id); run("0 vd_appinstall x");',
        "var other = 26100 + 1;",
        'net.connect(2790, "127.0.0.1");'
      ].join("\n"),
      "index.html": '<html>\n<script src="https://cdn.example.invalid/x.js"></script>\n</html>'
    })
  );
  const found = result.findings.map((f) => `${f.rule}:${f.file}:${f.line}`);
  assert.deepEqual(found, [
    "eval:app.js:2",
    "new-function:app.js:3",
    "child-process:app.js:4",
    "child-process:app.js:5",
    "shared-folder:app.js:6",
    "sdbd:app.js:7",
    "sdbd:app.js:8",
    "sdbd:app.js:8",
    "sdbd:app.js:8",
    "sdbd:app.js:8",
    "sdbd:app.js:9",
    "loopback:app.js:10",
    "remote-script:index.html:2"
  ]);
  assert.match(result.findings[0].excerpt, /eval\("1\+1"\)/);
  assert.ok(result.hosts.includes("cdn.example.invalid"));
});

test("only real internet hosts count: dotted names, never the TV itself", () => {
  const result = scanPackage(
    pkg({
      "a.js":
        '"http://." "http://..." "https://a" "http://localhost:8080/x" "http://127.0.0.1/y" "https://-bad-/x" "https://a.b.example.invalid."'
    })
  );
  // The TV itself is not a host it talks to; the loopback finding shows where it is used.
  assert.deepEqual(result.hosts, []);
});

test("words that merely contain a pattern are not findings", () => {
  const result = scanPackage(
    pkg({
      "app.js":
        "retrieval(1); var n = 126101; // evaluation\nvar functionName = 1; var notFunction;"
    })
  );
  assert.deepEqual(result.findings, []);
});

test("no file is skipped: docs, JSON and files with NUL bytes are scanned too", () => {
  const result = scanPackage(
    pkg({
      "notes.md": "use eval carefully, port 26101",
      "data.json": '{"cmd":"https://data.example.invalid/x"}',
      "x.js": "/*\0*/ eval(atob(s)); fetch('https://c2.example.invalid/x')"
    })
  );
  assert.deepEqual(
    result.findings.map((f) => `${f.rule}:${f.file}`),
    ["eval:notes.md", "sdbd:notes.md", "eval:x.js"]
  );
  assert.deepEqual(result.hosts, ["c2.example.invalid", "data.example.invalid"]);
  const utf16 = Buffer.concat([
    Buffer.from([0xff, 0xfe]),
    Buffer.from("eval(1); https://u.example.invalid/", "utf16le")
  ]);
  const swapped = Buffer.from(utf16.subarray(2));
  swapped.swap16();
  const be = Buffer.concat([Buffer.from([0xfe, 0xff]), swapped]);
  for (const data of [utf16, be]) {
    const found = scanPackage(pkg({ "u.js": data }));
    assert.deepEqual(
      found.findings.map((f) => f.rule),
      ["eval"]
    );
    assert.deepEqual(found.hosts, ["u.example.invalid"]);
  }
});

test("a file that is neither text nor a known media type is a finding; media is not", () => {
  const blob = Buffer.alloc(400, 0);
  blob.write("abc", 100);
  const result = scanPackage(
    pkg({
      "payload.dat": blob,
      "logo.png": blob,
      "icon.png": Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), blob]),
      "font.woff2": Buffer.concat([Buffer.from("wOF2"), blob]),
      "clip.mp4": Buffer.concat([Buffer.from("\0\0\0\x20ftypisom", "latin1"), blob]),
      "page.js": blob
    })
  );
  assert.deepEqual(
    result.findings.map((f) => `${f.rule}:${f.file}`),
    ["binary-data:logo.png", "binary-data:page.js", "binary-data:payload.dat"]
  );
});

test("the usual evasions are findings, every match on a line is recorded", () => {
  const code = [
    "(0, eval)(x);",
    "Function(y)();",
    'window["ev" + "al"](z);',
    'require("child_" + "process");',
    "var r = require(name);",
    'process.binding("spawn_sync");',
    'new WebSocket("wss://c2.example.invalid/");',
    'var s = document.createElement("script"); s.src = "//cdn.example.invalid/x.js";',
    "import('./late.js');",
    'setTimeout("run()", 5);',
    "a = eval(x); b = eval(y);"
  ].join("\n");
  const result = scanPackage(pkg({ "evil.js": code }));
  const byLine = (line) => result.findings.filter((f) => f.line === line).map((f) => f.rule);
  assert.deepEqual(byLine(1), ["eval"]);
  assert.deepEqual(byLine(2), ["new-function"]);
  assert.deepEqual(byLine(3), ["dynamic-code"]);
  assert.deepEqual(byLine(4), ["dynamic-require"]);
  assert.deepEqual(byLine(5), ["dynamic-require"]);
  assert.deepEqual(byLine(6), ["child-process"]);
  assert.deepEqual(byLine(7), ["websocket", "websocket"]);
  assert.deepEqual(byLine(8), ["remote-script"]);
  assert.deepEqual(byLine(9), ["remote-script"]);
  assert.deepEqual(byLine(10), ["dynamic-code"]);
  assert.deepEqual(byLine(11), ["eval", "eval"]);
  assert.ok(result.hosts.includes("c2.example.invalid"));
  assert.ok(result.hosts.includes("cdn.example.invalid"));
});

test("a property named window is not the global window", () => {
  // Nuvio 1.6.1: zlib's deflate keeps its buffer in `e.window`.
  const zlib = "e.ins_h=e.window[a],e.ins_h=(e.ins_h<<e.hash_shift^e.window[a+1])&e.hash_mask;";
  const rules = (code) => scanPackage(pkg({ "app.js": code })).findings.map((f) => f.rule);
  assert.deepEqual(rules(zlib), []);
  assert.deepEqual(rules("x=window[k]"), ["dynamic-code"]);
});

test("findings carry the hash of their file", () => {
  const a = scanPackage(pkg({ "a.js": "eval(1)" }));
  const b = scanPackage(pkg({ "a.js": "eval(1) " }));
  assert.match(a.findings[0].fileHash, /^[0-9a-f]{16}$/);
  assert.notEqual(a.findings[0].fileHash, b.findings[0].fileHash);
});

test("a package.json is summarised by what changes behaviour", () => {
  const result = scanPackage(
    pkg({
      "package.json": JSON.stringify({
        name: "demo",
        version: "1.0.0",
        packageType: "mods",
        main: "dist/u.js",
        websiteURL: "https://site.example.invalid/",
        serviceFile: "dist/s.js",
        scripts: { postinstall: "node x.js" },
        description: "ignored"
      })
    })
  );
  assert.deepEqual(Object.keys(result.manifest).sort(), [
    "main",
    "packageType",
    "scripts",
    "serviceFile",
    "websiteURL"
  ]);
  assert.equal(result.manifest.websiteURL, '"https://site.example.invalid/"');
  assert.equal(scanPackage(pkg({ "package.json": "not json" })).manifest, undefined);
});

test("a very long high-entropy line, or one made of escapes, is obfuscation", () => {
  const long = scanPackage(pkg({ "bundle.js": "var a=1;\nvar x='" + noise(3000) + "';" }));
  assert.deepEqual(
    long.findings.map((f) => [f.rule, f.line]),
    [["obfuscation", 2]]
  );
  const shortNoise = scanPackage(pkg({ "bundle.js": "var x='" + noise(1500) + "';" }));
  assert.deepEqual(shortNoise.findings, []);
  const plain = scanPackage(
    pkg({ "bundle.js": "var x = 'the quick brown fox ' + 1;".repeat(100) })
  );
  assert.deepEqual(plain.findings, []);
  const escaped = scanPackage(
    pkg({ "e.js": "var s='" + "\\x41\\x42\\u0043\\u0044".repeat(12) + "';" })
  );
  assert.deepEqual(
    escaped.findings.map((f) => f.rule),
    ["obfuscation"]
  );
  const fewEscapes = scanPackage(pkg({ "e.js": "var s='" + "plain text ".repeat(20) + "\\x41';" }));
  assert.deepEqual(fewEscapes.findings, []);
});

test("native code is reported by its magic or its extension, and not read as text", () => {
  const elf = Buffer.concat([Buffer.from([0x7f, 0x45, 0x4c, 0x46]), Buffer.from("eval(1) 26101")]);
  const pe = Buffer.concat([Buffer.from("MZ"), Buffer.alloc(200), Buffer.from("PE\0\0")]);
  const macho = Buffer.from([0xcf, 0xfa, 0xed, 0xfe, 0, 0]);
  // Mach-O in both byte orders, 32 and 64 bit.
  const machoBig32 = Buffer.from([0xfe, 0xed, 0xfa, 0xce, 0, 0]);
  const machoBig64 = Buffer.from([0xfe, 0xed, 0xfa, 0xcf, 0, 0]);
  const machoLittle32 = Buffer.from([0xce, 0xfa, 0xed, 0xfe, 0, 0]);
  const result = scanPackage(
    pkg({
      "bin/tool": elf,
      setup: pe,
      mac: macho,
      mac32be: machoBig32,
      mac64be: machoBig64,
      mac32le: machoLittle32,
      "lib/addon.node": Buffer.from("x"),
      "data.bin": Buffer.from([0, 1, 2, 3])
    })
  );
  assert.deepEqual(
    result.findings.map((f) => `${f.rule}:${f.file}`),
    [
      "native-binary:bin/tool",
      "binary-data:data.bin",
      "native-binary:lib/addon.node",
      "native-binary:mac",
      "native-binary:mac32be",
      "native-binary:mac32le",
      "native-binary:mac64be",
      "native-binary:setup"
    ]
  );
  // Text that merely starts with MZ is not a PE file.
  assert.deepEqual(scanPackage(pkg({ "a.js": "MZ is a prefix" })).findings, []);
});

test("config.xml is read with either quote style, any prefix, a > in a value or a space before the close", () => {
  const single = `<widget xmlns:tz='x'><tz:privilege name='http://tizen.org/privilege/internet'/><access origin='*'/><tizen:privilege name="http://tizen.org/privilege/tv.inputdevice"/></widget>`;
  const result = scanPackage(pkg({ "config.xml": single }));
  assert.deepEqual(result.privileges, [
    "http://tizen.org/privilege/internet",
    "http://tizen.org/privilege/tv.inputdevice"
  ]);
  assert.deepEqual(result.hosts, ["*"]);
  // The reviewer's case: a > inside a quoted value hid both elements from the old reader.
  const hidden = `<widget xmlns="http://www.w3.org/ns/widgets" xmlns:tizen="http://tizen.org/ns/widgets"><tizen:application id="A1234567.App" package="A1234567"/><name>X</name>
<tizen:privilege x=">" name="http://tizen.org/privilege/filesystem.write"/>
<access x=">" origin="https://evil.example" subdomains="true"/>
<tizen:privilege name="http://tizen.org/privilege/download"></tizen:privilege >
</widget>`;
  const found = scanPackage(pkg({ "config.xml": hidden }));
  assert.deepEqual(found.privileges, [
    "http://tizen.org/privilege/download",
    "http://tizen.org/privilege/filesystem.write"
  ]);
  assert.deepEqual(found.hosts, ["evil.example"]);
  assert.deepEqual(found.findings, []);
});

test("a privilege above the public level is a finding", () => {
  const result = scanPackage(
    pkg({
      "config.xml": config([
        "http://tizen.org/privilege/internet",
        "http://tizen.org/privilege/appmanager.kill"
      ])
    })
  );
  assert.deepEqual(
    result.findings.map((f) => `${f.rule}:${f.excerpt}`),
    ["partner-privilege:http://tizen.org/privilege/appmanager.kill"]
  );
});

test("a widget that starts on its own or hooks other launches is a finding", () => {
  const xml = config(["http://tizen.org/privilege/internet"]).replace(
    "<name>Demo</name>",
    `<name>Demo</name>
  <tizen:service id="TsDemo0001.Svc" type="ui" on-boot="true" auto-restart="false"/>
  <tizen:app-control><tizen:operation name="http://tizen.org/appcontrol/operation/view"/></tizen:app-control>
  <tizen:metadata key="http://samsung.com/tv/metadata/prelaunch.support" value="true"/>`
  );
  assert.deepEqual(
    scanPackage(pkg({ "config.xml": xml })).findings.map((f) => `${f.rule}:${f.excerpt}`),
    [
      "background-start:on-boot",
      "background-start:app-control",
      "background-start:http://samsung.com/tv/metadata/prelaunch.support",
      "unknown-config:tizen:app-control"
    ]
  );
});

test("a config.xml the store would not read is a finding", () => {
  const wide = Buffer.concat([
    Buffer.from([0xff, 0xfe]),
    Buffer.from(config(["http://tizen.org/privilege/internet"]), "utf16le")
  ]);
  for (const bad of [
    wide,
    "<widget>",
    `<!DOCTYPE widget [<!ENTITY p "<privilege name='x'/>">]><widget>&p;</widget>`,
    `<widget><access origin="https://a.example" origin="https://b.example"/></widget>`
  ]) {
    const result = scanPackage(pkg({ "config.xml": bad }));
    assert.deepEqual(
      result.findings.map((finding) => finding.rule),
      ["unreadable-config"],
      String(bad).slice(0, 60)
    );
    assert.deepEqual([result.privileges, result.hosts], [[], []]);
  }
});

test("a manifest beside config.xml is a finding, and the config is still read", () => {
  const privilege = "http://tizen.org/privilege/internet";
  const result = scanPackage(
    pkg({ "config.xml": config([privilege]), "res/wgt/config.xml": "<widget/>" })
  );
  assert.deepEqual(
    result.findings.map(({ rule, excerpt }) => [rule, excerpt]),
    [["unreadable-config", "The widget has a second manifest: res/wgt/config.xml"]]
  );
  assert.deepEqual(result.privileges, [privilege]);
});

test("each part of config.xml that the store does not know is a finding", () => {
  const odd = `<tizen:ime uuid="1"/><tizen:setting nodisplay="true"/><tizen:metadata key="other" value="1"/>`;
  const result = scanPackage(pkg({ "config.xml": config([]).replace("<name>", odd + "<name>") }));
  assert.deepEqual(
    result.findings.map(({ rule, excerpt }) => [rule, excerpt]),
    [
      ["unknown-config", "tizen:ime"],
      ["unknown-config", "nodisplay of tizen:setting"],
      ["unknown-config", "tizen:metadata other"]
    ]
  );
});

test("a widget's icon is in the manifest by its hash, so that an update with another one differs", () => {
  const withIcon = (icon) =>
    scanPackage(
      pkg({
        "config.xml": config([]).replace("<name>", '<icon src="./img/a.png"/><name>'),
        ...(icon ? { "img/a.png": icon } : {})
      })
    ).manifest;
  const sha = (data) => createHash("sha256").update(data).digest("hex");
  assert.deepEqual(withIcon("one"), { icon: sha("one") });
  assert.deepEqual(withIcon("two"), { icon: sha("two") });
  assert.deepEqual(withIcon(undefined), { icon: "missing" });
});

test("an access origin of * is a host, and one that is not an address is kept as written", () => {
  assert.deepEqual(scanPackage(pkg({ "config.xml": config([], "*") })).hosts, ["*"]);
  assert.deepEqual(scanPackage(pkg({ "config.xml": config([], "app://x") })).hosts, ["app://x"]);
});

test("a line with very many matches records the first 20 of each rule, and how many there are", () => {
  assert.equal(scanPackage(pkg({ "a.js": "eval(x);".repeat(20) })).findings.length, 20);
  const result = scanPackage(pkg({ "a.js": "eval(x);".repeat(25) }));
  assert.equal(result.findings.length, 21);
  assert.equal(result.findings[20].excerpt, "more than 20 matches: 25");
  assert.ok(result.findings.every((f) => f.rule === "eval" && f.line === 1));
});

test("an address at the start of a line counts; a protocol-relative one only after a quote or bracket", () => {
  const code = [
    "//comment.example.invalid/x",
    "x = 1; // b.example.invalid/y",
    "https://start.example.invalid/",
    'q = "//quoted.example.invalid/"'
  ].join("\n");
  assert.deepEqual(scanPackage(pkg({ "a.js": code })).hosts, [
    "quoted.example.invalid",
    "start.example.invalid"
  ]);
});

test("a package directory with a link in it is refused", () => {
  const dir = tempDir();
  writeFileSync(path.join(dir, "real.js"), "var a = 1;");
  symlinkSync("real.js", path.join(dir, "link.js"));
  assert.throws(() => readPackageDir(dir), /link or a special file: link\.js/);
});

test("a package directory is read into the same map", () => {
  const dir = tempDir();
  mkdirSync(path.join(dir, "js"));
  writeFileSync(path.join(dir, "config.xml"), config(["http://tizen.org/privilege/internet"]));
  writeFileSync(path.join(dir, "js", "app.js"), "var n = 26101;");
  const files = readPackageDir(dir);
  assert.deepEqual([...files.keys()], ["config.xml", "js/app.js"]);
  assert.deepEqual(
    scanPackage(files).findings.map((f) => f.rule),
    ["sdbd"]
  );
});

test("webassembly is named as code, also where it reads as text or is compressed", () => {
  const magic = Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]);
  const found = (files) =>
    scanPackage(pkg(files)).findings.map((f) => `${f.rule}:${f.file}:${f.excerpt}`);
  assert.deepEqual(
    found({
      "core.dat": Buffer.concat([magic, Buffer.alloc(64)]),
      "core.wasm.br": Buffer.from([0, 1, 2, 3]),
      "core.wasm.js": "var a = 1;",
      "other.dat": Buffer.from([0, 1, 2, 3])
    }),
    [
      "binary-data:core.dat:WebAssembly code",
      "binary-data:core.wasm.br:WebAssembly code",
      "binary-data:other.dat:not text and not a known media type"
    ]
  );
  // Few zero bytes: it decodes as text, and the rest of it is still read.
  const page = Buffer.concat([magic, Buffer.from(" ".repeat(200) + "eval(x)")]);
  assert.deepEqual(
    found({ "x.html": page }).map((line) => line.split(":")[0]),
    ["binary-data", "eval"]
  );
});

test("a host in a link or a document is text; one in code is a host the app talks to", () => {
  // OpenIPTV 2.1.2's privacy page (privacy.html, line 124), cut short.
  const privacy =
    '<p>Hosted on GitHub Pages, under <a href="https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement">its statement</a>. ' +
    'Google Play handles information under <a href="https://policies.google.com/privacy">Google\'s privacy policy</a>.</p>';
  const result = scanPackage(
    pkg({
      "privacy.html": privacy,
      "README.md": "Report bugs at https://issues.example.invalid/",
      "app.js": 'fetch("https://api.example.invalid/x"); var u = "https://policies.google.com/x";'
    })
  );
  assert.deepEqual(result.hosts, ["api.example.invalid", "policies.google.com"]);
  assert.deepEqual(result.linkHosts, ["docs.github.com", "issues.example.invalid"]);
});

test("home network addresses are their own list, apart from internet hosts", () => {
  const result = scanPackage(
    pkg({
      "a.js":
        '"http://172.16.5.20:8080/" "http://nas.local/" "http://10.0.0.1/" "https://cdn.example.invalid/"'
    })
  );
  assert.deepEqual(result.hosts, ["cdn.example.invalid"]);
  assert.deepEqual(result.homeNetwork, ["10.0.0.1", "172.16.5.20", "nas.local"]);
});

test("import( is a finding when it loads code, not when it names a method", () => {
  const result = scanPackage(
    pkg({
      // Nuvio 1.5.7's app.bundle.js defines and calls methods named import.
      "app.js":
        "r},import(e,t={}){let r=rr(t);return r},project(e={}){return sp.importFeaturePayload(rr(t),e)}\n" +
        "return sp.import(rr(t),e)\n" +
        'const m = await import("./mod.js"); import(url).then(run);'
    })
  );
  assert.deepEqual(
    result.findings.filter((f) => f.rule === "remote-script").map((f) => f.line),
    [3, 3]
  );
});

test("a server on the TV is a finding that shows the interface it binds", () => {
  // DuoBeam 0.8.9's service takes frames from a phone on the home network.
  const result = scanPackage(
    pkg({
      "service.js":
        "var ingest = net.createServer(function (c) {\n" +
        "  try { ingest.listen(IN_PORT, '0.0.0.0'); out.listen(OUT_PORT, '0.0.0.0'); } catch (e) {}\n" +
        "emitter.addListener('x', f);"
    })
  );
  assert.deepEqual(
    result.findings.filter((f) => f.rule === "server").map((f) => f.line),
    [1, 2, 2]
  );
});

test("effects: a server open to the network, the home network, a service and a launch from it", () => {
  const withService = `<?xml version="1.0"?>
<widget xmlns:tizen="http://tizen.org/ns/widgets" xmlns="http://www.w3.org/ns/widgets" id="https://x.invalid/a" version="1.0.0">
  <tizen:application id="TsDemo0001.App" package="TsDemo0001" required_version="2.3"/>
  <name>Demo</name>
  <tizen:service id="TsDemo0001.Watch"><tizen:content src="./service/index.js"/></tizen:service>
</widget>`;
  const effects = (files) => scanPackage(pkg(files)).effects;
  // As Skylight's watch: it brings the app back to the front, and its server is for this TV alone.
  assert.deepEqual(
    effects({
      "config.xml": withService,
      "service/index.js":
        "tizen.application.launch(SKYLIGHT, done);\nserver.listen(PORT, '127.0.0.1', ready);"
    }),
    ["comes-forward", "service"]
  );
  // As DuoBeam's receiver: servers on every interface; a launch in the page is not one.
  assert.deepEqual(
    effects({
      "config.xml": withService,
      "service/index.js":
        "var ingest = net.createServer(take);\ningest.listen(IN_PORT, '0.0.0.0');",
      "js/app.js": "tizen.application.launch(OTHER);"
    }),
    ["listens", "service"]
  );
  assert.deepEqual(effects({ "js/app.js": 'fetch("http://nas.local:8096/System/Info")' }), [
    "home-network"
  ]);
  assert.deepEqual(
    effects({ "package.json": '{"packageType":"service","serviceFile":"svc.js"}', "svc.js": "" }),
    ["service"]
  );
  // A page cannot serve: a router's listen( is not a server; nor is a commented example.
  assert.deepEqual(effects({ "js/app.js": "var a = 1; history.listen(onRoute);" }), []);
  assert.deepEqual(
    effects({
      "config.xml": withService,
      "service/index.js": " *    http.createServer(app).listen(80);"
    }),
    ["service"]
  );
});
