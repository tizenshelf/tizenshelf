import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { devPack, configXml, zip } = require("../dist/index.js");

const runtime = {
  pageShim: Buffer.from("/* shim */"),
  serviceRuntime: Buffer.from("/* service */"),
  devLoader: Buffer.from("/* dev loader */"),
  startScreen: Buffer.from(
    '<html><body><h1>{{name}}</h1><script src="{{o}}shim.js" {{attrs}}></script></body></html>'
  ),
  markPng: Buffer.from([1, 2, 3]),
  assets: new Map([["start.css", Buffer.from("body{}")]])
};
const input = {
  id: "my-mod",
  name: "My <Mod>",
  version: "1.2.3",
  appPath: "app/index.html",
  devUrl: "http://192.0.2.9:4567",
  counter: 1,
  runtime
};

test("a dev app has its own id range, a DEV name, the dev loader and none of the module", () => {
  const files = devPack.packDevModule(input);
  const id = devPack.devPackageIdFor("my-mod");
  assert.match(id, /^TsDev[A-Z2-7]{5}$/);
  const config = configXml.readConfigXml(files.get("config.xml").toString("utf8"));
  assert.equal(config.packageId, id);
  assert.equal(config.appName, "DEV My <Mod>");
  assert.equal(config.version, "1.0.1");
  const page = files.get("index.html").toString("utf8");
  assert.match(page, /src="tizenshelf\/dev-loader\.js"/);
  assert.match(page, /data-dev-url="http:\/\/192\.0\.2\.9:4567"/);
  assert.match(page, /data-app-path="app\/index\.html"/);
  assert.match(page, /DEV My &lt;Mod&gt;/);
  assert.ok(!page.includes("shim.js"));
  assert.equal(files.get("tizenshelf/dev-loader.js").toString(), "/* dev loader */");
  assert.ok(
    ![...files.keys()].some((name) => name.startsWith("module/") || name.includes("service"))
  );
  assert.equal(JSON.parse(files.get("tizenshelf/app.json")).dev, true);
  // The result is a plain widget file list.
  assert.ok(zip.writeZip([...files].map(([name, data]) => ({ name, data }))).length > 0);
});

test("a dev app refuses an odd address, id, start page or a runtime without the loader", () => {
  const bad = (change, message) =>
    assert.throws(() => devPack.packDevModule({ ...input, ...change }), message);
  bad({ devUrl: "https://192.0.2.9:4567" }, /dev server address/);
  bad({ devUrl: "http://example.com:80" }, /dev server address/);
  bad({ id: "X" }, /dev app id/);
  bad({ appPath: "../x.html" }, /leaves the module/);
  bad({ appPath: "/x.html" }, /leaves the module/);
  bad({ runtime: { ...runtime, devLoader: undefined } }, /no dev loader/);
});

test("a dev app passes its keys to the loader and points its pages at the runtime files", () => {
  const startScreen = Buffer.from(
    '<link href="{{o}}start.css"><script src="{{o}}shim.js" {{attrs}}></script>'
  );
  const files = devPack.packDevModule({
    ...input,
    keys: ["MediaPlayPause", "ColorF0Red"],
    runtime: { ...runtime, startScreen, assets: undefined }
  });
  const index = files.get("index.html").toString("utf8");
  assert.match(index, /data-keys="MediaPlayPause,ColorF0Red"/);
  assert.match(index, /href="tizenshelf\/start\.css"/);
  assert.match(files.get("tizenshelf/start.html").toString("utf8"), /href="start\.css"/);
  // Without assets in the runtime, only the loader, the pictures and app.json sit beside the pages.
  assert.deepEqual([...files.keys()].filter((name) => name.startsWith("tizenshelf/")).sort(), [
    "tizenshelf/app.json",
    "tizenshelf/dev-loader.js",
    "tizenshelf/mark.png",
    "tizenshelf/start.html",
    "tizenshelf/tile.png"
  ]);
  // No keys: no data-keys attribute at all.
  assert.ok(!devPack.packDevModule(input).get("index.html").toString().includes("data-keys"));
});
