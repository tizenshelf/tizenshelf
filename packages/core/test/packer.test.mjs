import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const core = require("../dist/index.js");
const { packModule, repackWgt, readConfigXml, validateEntry, packageIdFor, parseXml, attributeOf } =
  {
    ...core,
    readConfigXml: core.configXml.readConfigXml
  };
const { plainTile } = require("../dist/plain-tile.js");
const here = path.dirname(fileURLToPath(import.meta.url));
const tizentubeManifest = readFileSync(path.join(here, "fixtures", "tizentube-package.json"));

const runtime = {
  pageShim: Buffer.from("/* shim */"),
  serviceRuntime: Buffer.from("/* service runtime */"),
  startScreen: Buffer.from(
    '<!doctype html><html><head><link rel="stylesheet" href="{{o}}start.css"></head>' +
      '<body><h1>{{name}}</h1>{{start}}<script src="{{o}}shim.js" {{attrs}}></script></body></html>'
  ),
  markPng: Buffer.from([0x89, 0x50, 0x4e, 0x47]),
  assets: new Map([["start.css", Buffer.from("body{}")]])
};

function entryFor(id, kind, extra = {}) {
  return validateEntry({
    id,
    name: "Demo <App>",
    summary: "A demo.",
    category: "video",
    kind,
    source: { type: "npm", package: "demo", version: "1.0.0", maintainers: ["a"] },
    artifact: { url: "https://example.invalid/d.tgz", sha256: "a".repeat(64), size: 10 },
    author: { name: "A", confirmed: true },
    badge: "reviewed",
    privileges: ["http://tizen.org/privilege/application.launch"],
    hosts: ["api.example.com", "localhost", "127.0.0.1"],
    minTizen: "5.5",
    debugStart: false,
    rollout: { approvedBy: "human", mergedAt: "2026-12-01T00:00:00Z" },
    ...extra
  });
}

const pkgJson = (value) => Buffer.from(JSON.stringify(value));

function appModule(extra = {}) {
  return new Map([
    [
      "package.json",
      pkgJson({
        name: "demo-app",
        version: "10.9.300",
        appName: "Demo",
        packageType: "app",
        appPath: "app/index.html",
        keys: ["Menu"],
        serviceFile: "svc.js",
        ...extra
      })
    ],
    ["app/index.html", Buffer.from("<html><body>app</body></html>")],
    ["svc.js", Buffer.from("module.exports = 1;")]
  ]);
}

function modsModule(extra = {}) {
  return new Map([
    [
      "package.json",
      pkgJson({
        name: "demo-mod",
        version: "2.0.0-beta.1",
        appName: "Demo",
        packageType: "mods",
        websiteURL: "https://youtube.com/tv",
        main: "dist/user.js",
        serviceFile: "dist/service.js",
        ...extra
      })
    ],
    ["dist/user.js", Buffer.from("console.log(1)")],
    ["dist/service.js", Buffer.from("module.exports = 2;")]
  ]);
}

const names = (files) => [...files.keys()];
const text = (files, name) => files.get(name).toString("utf8");

test("an app module is packed with the layout of a widget of its own", () => {
  const entry = entryFor("demo-app", "tizenbrew-app");
  const files = packModule({ entry, files: appModule(), counter: 3, runtime });
  assert.deepEqual(
    names(files)
      .filter((name) => !name.startsWith("module/"))
      .sort(),
    [
      "config.xml",
      "index.html",
      "service/service.js",
      "tizenshelf/app.json",
      "tizenshelf/mark.png",
      "tizenshelf/shim.js",
      "tizenshelf/start.css",
      "tizenshelf/start.html",
      "tizenshelf/tile.png"
    ]
  );
  assert.deepEqual(
    names(files)
      .filter((name) => name.startsWith("module/"))
      .sort(),
    ["module/app/index.html", "module/package.json", "module/svc.js"]
  );
  const config = text(files, "config.xml");
  const id = packageIdFor("demo-app");
  assert.match(config, new RegExp(`<tizen:application id="${id}\\.App" package="${id}"`));
  assert.match(config, new RegExp(`<tizen:service id="${id}\\.Svc"`));
  // The module's own service runs on: a second id would start it twice.
  assert.ok(!config.includes(".Svc2") && !text(files, "index.html").includes("other-service"));
  assert.match(config, /version="1\.0\.3"/);
  assert.match(config, /<name>Demo &lt;App&gt;<\/name>/);
  // Only https hosts become origins; the CSP is the entry's hosts and nothing else.
  assert.match(config, /<access origin="https:\/\/api\.example\.com"/);
  assert.ok(!config.includes('origin="*"'));
  assert.match(
    config,
    /default-src &apos;self&apos; https:\/\/api\.example\.com; script-src &apos;self&apos; https:\/\/api\.example\.com/
  );
  const app = JSON.parse(text(files, "tizenshelf/app.json"));
  assert.equal(app.appPath, "module/app/index.html");
  assert.equal(app.serviceFile, "module/svc.js");
  assert.equal(app.moduleVersion, "10.9.300");
  assert.deepEqual(app.hosts, ["api.example.com", "localhost", "127.0.0.1"]);
  assert.deepEqual(app.keys, ["Menu"]);
  assert.equal(text(files, "service/service.js"), "/* service runtime */");
  assert.match(
    text(files, "index.html"),
    /data-mode="app" data-package="[^"]+" data-entry="demo-app" data-name="Demo &lt;App&gt;" data-version="10.9.300" data-app-path="module\/app\/index.html" data-keys="Menu"/
  );
  assert.match(text(files, "index.html"), /href="tizenshelf\/start\.css"/);
  assert.match(text(files, "tizenshelf/start.html"), /href="start\.css"/);
  assert.match(text(files, "index.html"), /<div class="icon"><span>D<\/span><\/div>/);
  assert.match(text(files, "tizenshelf/start.css"), /#os-start \.icon\{background-image:linear/);
});

test("a site modification is packed with the site, its script and a wildcard origin", () => {
  const entry = entryFor("demo-mod", "tizenbrew-mods", { debugStart: true });
  const files = packModule({
    entry,
    files: modsModule({ evaluateScriptOnDocumentStart: true }),
    counter: 1,
    runtime
  });
  const config = text(files, "config.xml");
  assert.match(config, /<access origin="\*"/);
  assert.match(
    config,
    /<tizen:allow-navigation>https:\/\/api\.example\.com \*<\/tizen:allow-navigation>/
  );
  // the TV's own policy would refuse the website's scripts and the start screen's icon
  assert.ok(
    config.includes("default-src * data: blob: &apos;unsafe-inline&apos; &apos;unsafe-eval&apos;")
  );
  const app = JSON.parse(text(files, "tizenshelf/app.json"));
  assert.deepEqual(
    [app.websiteURL, app.main, app.debugStart, app.evaluateScriptOnDocumentStart],
    ["https://youtube.com/tv", "module/dist/user.js", true, true]
  );
  assert.match(
    text(files, "index.html"),
    /data-mode="mods".*data-website="https:\/\/youtube\.com\/tv" data-main="module\/dist\/user\.js" data-document-start="1"/
  );
  assert.ok(files.has("module/dist/service.js"));
});

test("a service module is packed too", () => {
  const entry = entryFor("demo-svc", "tizenbrew-service");
  const modules = new Map([
    [
      "package.json",
      pkgJson({
        name: "s",
        version: "0.1.0",
        appName: "S",
        packageType: "service",
        serviceFile: "svc.js"
      })
    ],
    ["svc.js", Buffer.from("x")]
  ]);
  const files = packModule({ entry, files: modules, counter: 2, runtime });
  assert.equal(JSON.parse(text(files, "tizenshelf/app.json")).serviceFile, "module/svc.js");
  assert.match(text(files, "index.html"), /data-mode="service"/);
});

test("TizenTube's real manifest packs with its keys and script", () => {
  const modules = new Map([
    ["package.json", tizentubeManifest],
    ["dist/userScript.js", Buffer.from("1")],
    ["dist/service.js", Buffer.from("2")]
  ]);
  const files = packModule({
    entry: entryFor("tizentube", "tizenbrew-mods", { debugStart: true }),
    files: modules,
    counter: 1,
    runtime
  });
  const app = JSON.parse(text(files, "tizenshelf/app.json"));
  assert.equal(app.keys.length, 8);
  assert.equal(app.moduleVersion, "1.15.2");
});

test("paths that leave the package, or are not in it, are refused", () => {
  const entry = entryFor("demo-app", "tizenbrew-app");
  for (const appPath of [
    "../x",
    "../../etc/x",
    "/etc/passwd",
    "a/../../x",
    "C:x",
    "a\\b",
    "a//b",
    "app/missing.html"
  ]) {
    assert.throws(
      () => packModule({ entry, files: appModule({ appPath }), counter: 1, runtime }),
      (error) => error.code === "PACK_INVALID",
      JSON.stringify(appPath)
    );
  }
  const mods = entryFor("demo-mod", "tizenbrew-mods", { debugStart: true });
  assert.throws(
    () =>
      packModule({ entry: mods, files: modsModule({ main: "../../etc/x" }), counter: 1, runtime }),
    { code: "PACK_INVALID" }
  );
  assert.throws(
    () =>
      packModule({
        entry: mods,
        files: modsModule({ serviceFile: "/abs.js" }),
        counter: 1,
        runtime
      }),
    { code: "PACK_INVALID" }
  );
  assert.throws(() => packModule({ entry, files: new Map(), counter: 1, runtime }), {
    code: "PACK_INVALID"
  });
  assert.throws(() => packModule({ entry: mods, files: appModule(), counter: 1, runtime }), {
    code: "PACK_INVALID"
  });
  assert.equal(
    packModule({
      entry,
      files: appModule({ appPath: "./app/index.html" }),
      counter: 1,
      runtime
    }).has("index.html"),
    true
  );
});

test("the widget version comes from the counter, never from the module's version", () => {
  for (const [files, entry, version] of [
    [appModule(), entryFor("demo-app", "tizenbrew-app"), "10.9.300"],
    [modsModule(), entryFor("demo-mod", "tizenbrew-mods", { debugStart: true }), "2.0.0-beta.1"]
  ]) {
    const packed = packModule({ entry, files, counter: 257, runtime });
    const config = text(packed, "config.xml");
    assert.match(config, /<widget [^>]*version="1\.1\.1"/);
    assert.ok(!config.includes(version));
    assert.equal(JSON.parse(text(packed, "tizenshelf/app.json")).moduleVersion, version);
  }
  assert.throws(
    () =>
      packModule({
        entry: entryFor("demo-app", "tizenbrew-app"),
        files: appModule(),
        counter: 65536,
        runtime
      }),
    { code: "VERSION_EXHAUSTED" }
  );
});

test("the packed config reads back the store's id and the privileges", () => {
  const files = packModule({
    entry: entryFor("demo-app", "tizenbrew-app"),
    files: appModule(),
    counter: 1,
    runtime
  });
  const read = readConfigXml(text(files, "config.xml"));
  assert.equal(read.packageId, packageIdFor("demo-app"));
  // The module's service gets its own private folder; a TV gives none without the file privileges.
  assert.deepEqual([...read.privileges].sort(), [
    "http://tizen.org/privilege/application.launch",
    "http://tizen.org/privilege/filesystem.read",
    "http://tizen.org/privilege/filesystem.write",
    "http://tizen.org/privilege/internet",
    "http://tizen.org/privilege/tv.inputdevice"
  ]);
});

const wgtConfig = `<?xml version="1.0" encoding="UTF-8"?>
<widget xmlns:tizen="http://tizen.org/ns/widgets" xmlns="http://www.w3.org/ns/widgets" id="https://old.example/OldPkg1234" version="9.9.9" viewmodes="maximized">
  <tizen:application id="OldPkg1234.Main" package="OldPkg1234" required_version="2.3"/>
  <content src="web/index.html"/>
  <icon src="icon.png"/>
  <name>Old</name>
  <access origin="*" subdomains="true"/>
  <tizen:allow-navigation>*</tizen:allow-navigation>
  <tizen:privilege name="http://tizen.org/privilege/internet"/>
  <tizen:privilege name="http://tizen.org/privilege/application.launch"/>
  <tizen:privilege name="http://tizen.org/privilege/systemsettings"/>
  <!-- <tizen:privilege name="http://tizen.org/privilege/in-a-comment"/> -->
  <tizen:service id="OldPkg1234.Svc" type="ui"><tizen:content src="svc.js"/></tizen:service>
  <tizen:profile name="tv-samsung"/>
</widget>
`;

function wgtFiles() {
  return new Map([
    ["config.xml", Buffer.from(wgtConfig)],
    ["web/index.html", Buffer.from("<html><head></head><body><p>hi</p></body></html>")],
    ["icon.png", Buffer.from([1, 2, 3])],
    ["svc.js", Buffer.from("x")],
    ["author-signature.xml", Buffer.from("<old/>")],
    ["signature1.xml", Buffer.from("<old/>")]
  ]);
}

test("the catalog's version is in every app, in place of a widget's own metadata of that name", () => {
  const written = (files) =>
    parseXml(text(files, "config.xml"))
      .filter((element) => attributeOf(element, "key") === "tizenshelf.version")
      .map((element) => attributeOf(element, "value"));
  const entry = entryFor("demo-wgt", "wgt", { hosts: [], privileges: [] });
  entry.source.version = "v1.8.2-beta.1+7";
  const files = wgtFiles();
  files.set(
    "config.xml",
    Buffer.from(
      wgtConfig.replace(
        "<name>Old</name>",
        `<name>Old</name><x:metadata xmlns:x="http://tizen.org/ns/widgets" value='9.9.9' key='tizenshelf.version'></x:metadata>
  <tizen:metadata key="tizenshelf.version" value="8.8.8"/>`
      )
    )
  );
  assert.deepEqual(written(repackWgt({ entry, files, counter: 1, runtime })), ["v1.8.2-beta.1+7"]);
  const app = entryFor("demo-app", "tizenbrew-app");
  assert.deepEqual(written(packModule({ entry: app, files: appModule(), counter: 1, runtime })), [
    "1.0.0"
  ]);
});

test("where a tried app is from is in it, and no other app can say so", () => {
  const written = (files) =>
    parseXml(text(files, "config.xml"))
      .filter((element) => attributeOf(element, "key") === "tizenshelf.trial")
      .map((element) => attributeOf(element, "value"));
  const files = wgtFiles();
  const claim = `<name>Old</name><tizen:metadata key="tizenshelf.trial" value="ab"/>`;
  files.set("config.xml", Buffer.from(wgtConfig.replace("<name>Old</name>", claim)));
  const widget = { entry: entryFor("demo-wgt", "wgt"), files, counter: 1, runtime };
  assert.deepEqual(written(repackWgt(widget)), []);
  assert.deepEqual(written(repackWgt({ ...widget, trial: "cd" })), ["cd"]);
  const app = { entry: entryFor("demo-app", "tizenbrew-app"), files: appModule(), counter: 1 };
  assert.deepEqual(written(packModule({ ...app, runtime, trial: "cd" })), ["cd"]);
  assert.deepEqual(written(packModule({ ...app, runtime })), []);
});

test("a catalog widget keeps its files, gets the store's id and version and loses undeclared privileges", () => {
  const entry = entryFor("demo-wgt", "wgt", {
    privileges: [
      "http://tizen.org/privilege/internet",
      "http://tizen.org/privilege/application.launch"
    ],
    hosts: ["api.example.com"]
  });
  // An entry that got past validation with a partner privilege still does not get it.
  entry.privileges.push("http://tizen.org/privilege/appmanager.kill");
  const files = repackWgt({ entry, files: wgtFiles(), counter: 300, runtime });
  const config = text(files, "config.xml");
  const id = packageIdFor("demo-wgt");
  assert.match(
    config,
    new RegExp(`<widget [^>]*id="https://tizenshelf.invalid/app/${id}" version="1\\.1\\.44"`)
  );
  assert.match(config, new RegExp(`<tizen:application id="${id}\\.Main" package="${id}"`));
  assert.match(config, new RegExp(`<tizen:service id="${id}\\.Svc"`));
  assert.ok(!config.includes("OldPkg1234"));
  assert.ok(!config.includes("systemsettings"));
  assert.ok(!config.includes('origin="*"'));
  assert.match(config, /<access origin="https:\/\/api\.example\.com"/);
  // The widget declared allow-navigation, so it keeps the TV's policy mode, with the store's list.
  assert.match(
    config,
    /<tizen:allow-navigation>https:\/\/api\.example\.com<\/tizen:allow-navigation>/
  );
  assert.match(config, /<content src="web\/index.html"\/>/);
  assert.match(config, /<tizen:profile name="tv-samsung"\/>/);
  assert.deepEqual(readConfigXml(text(files, "config.xml")).privileges.sort(), [
    "http://tizen.org/privilege/application.launch",
    "http://tizen.org/privilege/internet"
  ]);
  assert.ok(!config.includes("filesystem"));
  assert.ok(!config.includes("appmanager"));
  // The widget gets the store's own notice-only service and its page is told to talk to it.
  assert.match(config, new RegExp(`<tizen:service id="${id}\\.TsNotice"`));
  assert.match(config, new RegExp(`<tizen:service id="${id}\\.TsNotice2"`));
  assert.match(config, /<feature name="http:\/\/tizen\.org\/feature\/web\.service"\/>/);
  assert.ok(
    files.get("tizenshelf-service/service.js").equals(Buffer.from("/* service runtime */"))
  );
  assert.match(
    text(files, "web/index.html"),
    new RegExp(`data-service="${id}\\.TsNotice" data-other-service="${id}\\.TsNotice2"`)
  );
  assert.deepEqual(
    names(files).filter((name) => /signature/.test(name)),
    []
  );
  assert.ok(files.get("icon.png").equals(Buffer.from([1, 2, 3])));
  assert.ok(files.get("svc.js").equals(Buffer.from("x")));
  assert.equal(files.has("service/service.js"), false);
  const page = text(files, "web/index.html");
  assert.match(
    page,
    /<head><script src="\.\.\/tizenshelf\/shim\.js" data-mode="notice" data-package="[^"]+" data-service="[^"]+" data-other-service="[^"]+" data-name="Demo &lt;App&gt;" data-version="9\.9\.9" data-old-package="OldPkg1234" data-icon="\.\.\/icon\.png"><\/script>\n<\/head><body><p>hi/
  );
});

test("a repacked widget keeps the policy mode its author chose", () => {
  const entry = entryFor("demo-wgt", "wgt", { hosts: ["api.example.com"], privileges: [] });
  const repack = (elements) =>
    text(
      repackWgt({
        entry,
        files: new Map([
          [
            "config.xml",
            Buffer.from(
              wgtConfig.replace("  <tizen:allow-navigation>*</tizen:allow-navigation>\n", elements)
            )
          ],
          ["web/index.html", Buffer.from("<html><head></head><body></body></html>")]
        ]),
        counter: 1,
        runtime
      }),
      "config.xml"
    );
  // Without a policy element the TV keeps the widget in the access-list mode: inline scripts run.
  const plain = repack("");
  assert.ok(!plain.includes("allow-navigation"));
  assert.ok(!plain.includes("content-security-policy"));
  assert.match(plain, /<access origin="https:\/\/api\.example\.com" subdomains="true"\/>/);
  // A policy of its own stays, and the navigation list is the store's.
  const policy = "default-src 'self'";
  const strict = repack(
    `  <tizen:content-security-policy>${policy}</tizen:content-security-policy>\n`
  );
  assert.ok(strict.includes(`content-security-policy>${policy}<`));
  assert.match(
    strict,
    /<tizen:allow-navigation>https:\/\/api\.example\.com<\/tizen:allow-navigation>/
  );
});

test("a start page that only sends the TV on gets no shim; the page it sends it to does", () => {
  const entry = entryFor("demo-wgt", "wgt", { hosts: [], privileges: [] });
  const files = wgtFiles();
  const refresh = (url) =>
    Buffer.from(
      '<head><meta charset="utf-8"><meta content="0; url=' + url + '" http-equiv="refresh"></head>'
    );
  files.set("web/index.html", refresh("www/home.html"));
  files.set("web/www/home.html", Buffer.from("<body>app</body>"));
  const out = repackWgt({ entry, files, counter: 1, runtime });
  assert.ok(!text(out, "web/index.html").includes("shim.js"));
  assert.match(
    text(out, "web/www/home.html"),
    /<script src="\.\.\/\.\.\/tizenshelf\/shim\.js" [^>]*data-icon="\.\.\/\.\.\/icon\.png"/
  );
  for (const url of ["https://site.invalid/a.html", "missing.html", "../config.xml"]) {
    files.set("web/index.html", refresh(url));
    const page = text(repackWgt({ entry, files, counter: 1, runtime }), "web/index.html");
    assert.ok(page.includes("shim.js"), url);
  }
});

test("a widget made to hold the packer up costs no more than its size", () => {
  const entry = entryFor("demo-wgt", "wgt", { hosts: [], privileges: [] });
  const privilege = '<tizen:privilege name="http://tizen.org/privilege/internet"/>';
  const page = (html) => ["web/index.html", html];
  const made = {
    "a redirect without an end": (n) => page("<meta http-equiv=refresh ".repeat(n * 250)),
    "a charset without an end": (n) => page("<head>" + "<meta charset ".repeat(n * 450)),
    "a head without an end": (n) => page("<head ".repeat(n * 10000)),
    "many body ends": (n) => page("</body>".repeat(n * 10000)),
    "many privileges": (n) => [
      "config.xml",
      wgtConfig.replace(privilege, privilege.repeat(n * 2500))
    ]
  };
  // Processor time: the clock also counts how long a busy machine lets this program wait.
  const cost = ([name, text]) => {
    const files = wgtFiles();
    files.set(name, Buffer.from(text));
    const before = process.cpuUsage();
    repackWgt({ entry, files, counter: 1, runtime });
    const { user, system } = process.cpuUsage(before);
    return (user + system) / 1000;
  };
  // Four times the text is four times the work, and sixteen times for a packer that reads the
  // text again from each tag. Below 20 ms the work is too small to compare.
  for (const [name, make] of Object.entries(made)) {
    const [one, four] = [cost(make(1)), cost(make(4))];
    assert.ok(four < 8 * Math.max(one, 20), `${name}: ${one} ms, and ${four} ms for four times it`);
  }
});

test("a catalog widget loses boot start, restarts, app-control hooks and prelaunch", () => {
  const entry = entryFor("demo-wgt", "wgt", { hosts: [], privileges: [] });
  const config = wgtConfig
    .replace(
      '<tizen:service id="OldPkg1234.Svc" type="ui">',
      `<tizen:service id="OldPkg1234.Svc" type="ui" on-boot="true" auto-restart='TRUE'>`
    )
    .replace(
      "<name>Old</name>",
      `<name>Old</name>
  <tizen:app-control><tizen:src name="index.html"/><tizen:operation name="http://samsung.com/appcontrol/operation/eden_resume"/></tizen:app-control>
  <tizen:metadata key="http://samsung.com/tv/metadata/prelaunch.support" value="true"/>
  <tizen:metadata key="http://samsung.com/tv/metadata/use.preview" value="bg_service"/>
  <tizen:metadata key="http://samsung.com/tv/metadata/devel.api.version" value="2.4"/>`
    );
  const files = wgtFiles();
  files.set("config.xml", Buffer.from(config));
  const out = text(repackWgt({ entry, files, counter: 1, runtime }), "config.xml");
  assert.match(
    out,
    /<tizen:service id="[^"]+\.Svc" type="ui" on-boot="false" auto-restart="false">/
  );
  assert.ok(!out.includes("app-control"));
  assert.ok(!out.includes("prelaunch"));
  assert.ok(!out.includes("use.preview"));
  assert.match(out, /devel\.api\.version/);
  // An entry that declares what the app needs keeps exactly that: here everything.
  const declared = entryFor("demo-wgt", "wgt", {
    hosts: [],
    privileges: [],
    background: ["app-control", "preview", "prelaunch", "service-start"]
  });
  const kept = text(repackWgt({ entry: declared, files, counter: 1, runtime }), "config.xml");
  assert.match(kept, /on-boot="true" auto-restart='TRUE'/);
  assert.match(kept, /<tizen:app-control>/);
  assert.match(kept, /prelaunch\.support/);
  assert.match(kept, /use\.preview/);
  // Only the preview: the rest still goes.
  const preview = entryFor("demo-wgt", "wgt", {
    hosts: [],
    privileges: [],
    background: ["preview"]
  });
  const some = text(repackWgt({ entry: preview, files, counter: 1, runtime }), "config.xml");
  assert.match(some, /use\.preview/);
  assert.ok(!some.includes("prelaunch") && !some.includes("app-control"));
  assert.match(some, /on-boot="false"/);
});

test("a repacked widget loses what the store does not know of its config.xml", () => {
  const files = wgtFiles();
  const odd = `<tizen:metadata key="other" value="1"/><tizen:app-widget package="TsVICTIM01"/>`;
  const config = wgtConfig
    .replace('<icon src="icon.png"/>', '<icon src="icon.png" odd="1"/>')
    .replace("<name>Old</name>", "<name>Old</name>" + odd);
  files.set("config.xml", Buffer.from(config));
  const entry = entryFor("demo-wgt", "wgt");
  const out = text(repackWgt({ entry, files, counter: 1, runtime }), "config.xml");
  assert.match(out, /<icon src="icon\.png"\s*\/>/);
  for (const gone of ["odd", "other", "app-widget"]) assert.ok(!out.includes(gone), gone);
});

test("a repacked widget has the entry's name and no other", () => {
  const files = wgtFiles();
  const names = `<name xml:lang="it">Vecchio</name><name short="O">Old</name>`;
  files.set("config.xml", Buffer.from(wgtConfig.replace("<name>Old</name>", names)));
  const entry = entryFor("demo-wgt", "wgt");
  const out = text(repackWgt({ entry, files, counter: 1, runtime }), "config.xml");
  assert.equal(readConfigXml(out).appName, entry.name);
  assert.equal(out.match(/<name\b/g).length, 1);
});

test("privileges and access in every form XML allows are removed, and nothing hides in CDATA", () => {
  const config = `<?xml version="1.0"?>
<widget xmlns:tizen="http://tizen.org/ns/widgets" xmlns:t="http://tizen.org/ns/widgets" xmlns="http://www.w3.org/ns/widgets" id="https://old.example/x" version="1.0.0">
  <tizen:application id="OldPkg1234.Main" package="OldPkg1234" required_version="2.3"/>
  <content src="index.html"/>
  <name>Old</name>
  <access origin="*"></access>
  <access
    origin="https://other.example"
    subdomains="true"
  >
  </access>
  <access x=">" origin='https://evil.example'/>
  <tizen:privilege name="http://tizen.org/privilege/filesystem.write"></tizen:privilege >
  <tizen:privilege
    name="http://tizen.org/privilege/systemsettings"
  />
  <tizen:privilege x=">" name="http://tizen.org/privilege/content.write"/>
  <t:privilege name='http://tizen.org/privilege/download'/>
  <privilege name="http://tizen.org/privilege/externalstorage"/>
  <tizen:allow-navigation>*</tizen:allow-navigation>
  <![CDATA[ <tizen:privilege name="http://tizen.org/privilege/hidden"/> ]]>
  <tizen:feature name="http://tizen.org/feature/web.service"/>
</widget>`;
  const files = new Map([
    ["config.xml", Buffer.from(config)],
    ["index.html", Buffer.from("<html><body></body></html>")]
  ]);
  const out = text(
    repackWgt({
      entry: entryFor("demo-wgt", "wgt", { hosts: [], privileges: [] }),
      files,
      counter: 1,
      runtime
    }),
    "config.xml"
  );
  for (const gone of [
    "filesystem.write",
    "systemsettings",
    "content.write",
    "download",
    "externalstorage",
    'origin="*"',
    "other.example",
    "evil.example"
  ]) {
    assert.ok(!out.includes(gone), gone);
  }
  // Its allow-navigation is replaced by the store's list, which is empty for an entry without hosts.
  assert.equal(out.match(/allow-navigation/g).length, 2);
  assert.match(out, /<tizen:allow-navigation><\/tizen:allow-navigation>/);
  // CDATA is text: its markup is no element for any XML parser.
  const elements = core.xml.parseXml(out);
  assert.deepEqual(
    elements.filter((element) => element.local === "privilege").map((e) => e.attributes[0].value),
    ["http://tizen.org/privilege/application.launch"]
  );
  assert.deepEqual(readConfigXml(out).privileges, [
    "http://tizen.org/privilege/application.launch"
  ]);
  // The widget already has the web service feature: it is not added twice.
  assert.equal(out.match(/web\.service/g).length, 1);
});

test("a second application under any prefix, or another package's id, refuses the repack", () => {
  const entry = entryFor("demo-wgt", "wgt", { hosts: [], privileges: [] });
  const repack = (config) =>
    repackWgt({
      entry,
      files: new Map([
        ["config.xml", Buffer.from(config)],
        ["index.html", Buffer.from("<body></body>")]
      ]),
      counter: 1,
      runtime
    });
  const widget = (inner) =>
    `<widget xmlns="http://www.w3.org/ns/widgets" xmlns:tizen="http://tizen.org/ns/widgets" xmlns:t="http://tizen.org/ns/widgets" id='http://x/y' version="1.0.0">\n${inner}\n<content src="index.html"/><name>X</name></widget>`;
  for (const inner of [
    // The reviewer's case: a victim's application next to a single-quoted decoy.
    `<t:application id="TsVICTIM01.App" package="TsVICTIM01" required_version="2.3"/>\n<tizen:application id='Decoy12345.App' package="Decoy12345" required_version="2.3"/>`,
    `<tizen:application id="Decoy12345.App" package="Decoy12345"/><tizen:service id="TsVICTIM01.Svc"/>`,
    `<tizen:application id="TsVICTIM01.App" package="Decoy12345"/>`,
    `<access><tizen:application id="Decoy12345.App" package="Decoy12345"/></access>`
  ]) {
    assert.throws(() => repack(widget(inner)), { code: "PACK_INVALID" }, inner);
  }
  // Single-quoted ids and versions are rewritten and written in double quotes.
  const id = packageIdFor("demo-wgt");
  const out = text(
    repack(
      widget(
        `<tizen:application id='Decoy12345.App' package='Decoy12345'/><t:service id='Decoy12345.Svc'/>`
      ).replace('version="1.0.0"', "version='1.0.0'")
    ),
    "config.xml"
  );
  assert.ok(!out.includes("Decoy12345"));
  assert.match(
    out,
    new RegExp(`<widget [^>]*id="https://tizenshelf.invalid/app/${id}" version="1\\.0\\.1"`)
  );
  assert.match(out, new RegExp(`<tizen:application id="${id}\\.App" package="${id}"/>`));
  assert.match(out, new RegExp(`<t:service id="${id}\\.Svc"/>`));
});

test("text with replacement patterns in a module's name or version stays text", () => {
  const entry = entryFor("demo-app", "tizenbrew-app", { name: "A $& B $` C $' D $$" });
  const files = appModule({ version: "1.0.0" });
  const html = text(packModule({ entry, files, counter: 1, runtime }), "index.html");
  assert.match(html, /<h1>A \$&amp; B \$` C \$&#39; D \$\$<\/h1>/);
  assert.equal(html.match(/<script\b/g).length, 1);
});

test("a site modification without debugStart is refused, and an app path is encoded", () => {
  assert.throws(
    () =>
      packModule({
        entry: entryFor("demo-mod", "tizenbrew-mods", { debugStart: false }),
        files: modsModule(),
        counter: 1,
        runtime
      }),
    { code: "PACK_INVALID" }
  );
  const files = appModule({ appPath: "app/in dex#1.html" });
  files.set("app/in dex#1.html", Buffer.from("<html></html>"));
  const html = text(
    packModule({ entry: entryFor("demo-app", "tizenbrew-app"), files, counter: 1, runtime }),
    "index.html"
  );
  assert.match(html, /data-app-path="module\/app\/in%20dex#1\.html"/);
});

test("a widget with a file in the store's own folders is refused", () => {
  const entry = entryFor("demo-wgt", "wgt");
  const repackWith = (name) =>
    repackWgt({ entry, files: wgtFiles().set(name, Buffer.from("x")), counter: 1, runtime });
  for (const name of [
    "tizenshelf/app.json",
    "TizenShelf/x.js",
    "tizenshelf-SERVICE/a",
    "Tizenshelf"
  ])
    assert.throws(() => repackWith(name), { code: "PACK_INVALID", message: /its own/ }, name);
  for (const name of ["tizenshelf-log.js", "js/tizenshelf/x.js"]) repackWith(name);
});

test("a widget without a usable start page or config is refused", () => {
  const entry = entryFor("demo-wgt", "wgt");
  const second = wgtFiles();
  second.set("tizen-manifest.xml", Buffer.from("<manifest/>"));
  assert.throws(() => repackWgt({ entry, files: second, counter: 1, runtime }), {
    code: "PACK_INVALID",
    message: /second manifest/
  });
  const noPage = wgtFiles();
  noPage.delete("web/index.html");
  assert.throws(() => repackWgt({ entry, files: noPage, counter: 1, runtime }), {
    code: "PACK_INVALID"
  });
  const noConfig = wgtFiles();
  noConfig.delete("config.xml");
  assert.throws(() => repackWgt({ entry, files: noConfig, counter: 1, runtime }), {
    code: "PACK_INVALID"
  });
  const broken = wgtFiles();
  broken.set("config.xml", Buffer.from("<widget/>"));
  assert.throws(() => repackWgt({ entry, files: broken, counter: 1, runtime }), {
    code: "PACK_INVALID"
  });
  const plain = wgtFiles();
  plain.set("web/index.html", Buffer.from("<p>no body tag</p>"));
  assert.match(
    text(repackWgt({ entry, files: plain, counter: 1, runtime }), "web/index.html"),
    /<p>no body tag<\/p><script src="\.\.\/tizenshelf\/shim\.js"/
  );
  // Without a head it goes last in the body; with one, first, but after the page's charset.
  const place = (html) => {
    plain.set("web/index.html", Buffer.from(html));
    const page = text(repackWgt({ entry, files: plain, counter: 1, runtime }), "web/index.html");
    return page.replace(/<script src="[^"]*shim\.js"[^>]*><\/script>\n/, "SHIM");
  };
  assert.equal(
    place("<body><header></header></body></html>"),
    "<body><header></header>SHIM</body></html>"
  );
  assert.equal(
    place('<head lang="x"><title></title><meta charset="utf-8"><script></script></head>'),
    '<head lang="x"><title></title><meta charset="utf-8">SHIM<script></script></head>'
  );
  assert.equal(
    place('<head><script></script><meta charset="utf-8"></head>'),
    '<head>SHIM<script></script><meta charset="utf-8"></head>'
  );
});

test("no generated page has an inline script", () => {
  const generated = [
    packModule({
      entry: entryFor("demo-app", "tizenbrew-app"),
      files: appModule(),
      counter: 1,
      runtime
    }),
    packModule({
      entry: entryFor("demo-mod", "tizenbrew-mods", { debugStart: true }),
      files: modsModule(),
      counter: 1,
      runtime
    }),
    repackWgt({ entry: entryFor("demo-wgt", "wgt"), files: wgtFiles(), counter: 1, runtime })
  ];
  for (const files of generated) {
    for (const [name, data] of files) {
      if (!/\.html?$/.test(name) || name.startsWith("module/")) continue;
      const html = data.toString("utf8");
      for (const script of html.match(/<script\b[^>]*>/gi) ?? []) {
        assert.match(script, /\ssrc="/, `${name}: ${script}`);
      }
      assert.ok(!/<script[^>]*>[^<]+<\/script>/i.test(html), name);
    }
  }
});

test("a packed module's tile and start screen show the app's own icon when the store has it", () => {
  const entry = entryFor("demo-app", "tizenbrew-app");
  const icon = readFileSync(new URL("fixtures/icon-rgba.png", import.meta.url));
  const files = packModule({ entry, files: appModule(), counter: 1, runtime, icon });
  assert.ok(files.get("tizenshelf/icon.png").equals(icon));
  assert.match(text(files, "config.xml"), /<icon src="tizenshelf\/icon\.png"\/>/);
  // the icon's two hues, for the start screen's background (start-colours.test.mjs)
  assert.match(text(files, "index.html"), /data-colours="#[0-9a-f]{6},#[0-9a-f]{6}"/);
  // all of it is in the page and its style: the first picture does not wait for the script
  assert.match(
    text(files, "index.html"),
    /<main class="stage"><div class="icon"><img src="tizenshelf\/icon\.png" alt=""><\/div>/
  );
  assert.match(
    text(files, "tizenshelf/start.css"),
    /^body\{\}html\{background:#[0-9a-f]{6}\}\n#os-start\{background:linear-gradient\(135deg,#[0-9a-f]{6},#[0-9a-f]{6}\)\}\n$/
  );
  // the page's own colour lies between the two
  const [, first, second] = /data-colours="#(\w{6}),#(\w{6})"/.exec(text(files, "index.html"));
  const mean = [0, 2, 4].map((at) =>
    ((parseInt(first.substr(at, 2), 16) + parseInt(second.substr(at, 2), 16)) >> 1)
      .toString(16)
      .padStart(2, "0")
  );
  assert.ok(
    text(files, "tizenshelf/start.css").includes("html{background:#" + mean.join("") + "}")
  );
  const plain = packModule({ entry, files: appModule(), counter: 1, runtime });
  // without one the TV's list has its letter tile or that tile's colours, never the store's mark
  assert.equal(plain.get("tizenshelf/icon.png"), undefined);
  assert.match(text(plain, "config.xml"), /<icon src="tizenshelf\/tile\.png"\/>/);
  assert.ok(plain.get("tizenshelf/tile.png").equals(plainTile("demo-app")));
  const tile = Buffer.from("letters");
  const drawn = packModule({ entry, files: appModule(), counter: 1, runtime, tile });
  assert.ok(drawn.get("tizenshelf/tile.png").equals(tile));
  assert.equal(text(drawn, "index.html"), text(plain, "index.html"));
  // the page's own colour, which the TV shows before the screen is drawn: the dark of start.css
  assert.match(text(plain, "tizenshelf/start.css"), /^body\{\}html\{background:#0d0c0b\}\n/);
});

test("an app without a service or runtime assets, open to any host, packs without them", () => {
  const entry = entryFor("demo-open", "tizenbrew-app", {
    hosts: ["*", "api.example.com", "api.example.com"]
  });
  const modules = appModule({ serviceFile: undefined });
  modules.delete("svc.js");
  const files = packModule({
    entry,
    files: modules,
    counter: 1,
    runtime: { ...runtime, assets: undefined }
  });
  const config = text(files, "config.xml");
  // "*" stays a wildcard origin; a repeated host is one origin.
  assert.equal(config.match(/<access origin="\*"/g).length, 1);
  assert.equal(config.match(/<access origin="https:\/\/api\.example\.com"/g).length, 1);
  assert.equal(JSON.parse(text(files, "tizenshelf/app.json")).serviceFile, null);
  const other = packageIdFor("demo-open") + ".Svc2";
  assert.ok(config.includes(`<tizen:service id="${other}"`));
  assert.ok(text(files, "index.html").includes(`data-other-service="${other}"`));
  assert.ok(!files.has("tizenshelf/start.css"));
  assert.ok(!names(files).includes("module/svc.js"));
});

test("a catalog widget without an id or a content element gets the defaults", () => {
  const entry = entryFor("demo-wgt", "wgt", { hosts: ["api.example.com"] });
  const files = wgtFiles();
  files.set(
    "config.xml",
    Buffer.from(
      wgtConfig
        .replace(' id="https://old.example/OldPkg1234"', "")
        .replace('  <content src="web/index.html"/>\n', "")
    )
  );
  files.set("index.html", Buffer.from("<html><body>root</body></html>"));
  const out = repackWgt({ entry, files, counter: 2, runtime });
  const id = packageIdFor("demo-wgt");
  assert.match(
    text(out, "config.xml"),
    new RegExp(`<widget id="https://tizenshelf.invalid/app/${id}" [^>]*version="1\\.0\\.2"`)
  );
  // No content element: the start page is index.html at the root, and it gets the shim.
  assert.match(text(out, "index.html"), /<script src="tizenshelf\/shim\.js"/);
});
