import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { elf, makeTpk, packed, tpkManifest } from "./tpk-helper.mjs";

const require = createRequire(import.meta.url);
const {
  packageIdFor,
  readPkcs12,
  signCheckedWgt,
  tpk,
  trialPackageIdFor,
  zip
} = require("../dist/index.js");

const INTERNET = "http://tizen.org/privilege/internet";

function refuses(app, files, words) {
  return assert.rejects(tpk.openTpk(makeTpk(app, files)), (error) => {
    assert.equal(error.code, "PACK_INVALID", error.message);
    assert.match(error.message, words);
    return true;
  });
}

test("a .NET app says what it is", async () => {
  const facts = await tpk.openTpk(
    makeTpk({
      api: "6",
      label: '<label xml:lang="ru-ru">Игра</label><label>Quiz &amp; co</label>',
      inApp: '<splash-screens><splash-screen src="splash.png" type="img"/></splash-screens>',
      privileges: ["network.get", "internet", "appmanager.launch"]
    })
  );
  assert.deepEqual(facts, {
    packageId: "org.example.quiz",
    appId: "org.example.quiz",
    version: "1.1.0",
    appName: "Quiz & co",
    minTizen: "6.0",
    privileges: [
      "http://tizen.org/privilege/appmanager.launch",
      INTERNET,
      "http://tizen.org/privilege/network.get"
    ],
    exec: "Quiz.dll",
    dotnet: true,
    keepsRunning: false,
    machineCode: []
  });
});

test("a .NET app with a library, a C app, a C++ or Flutter app: each with its machine code", async () => {
  const library = { "lib/libcore.so": elf() };
  assert.deepEqual((await tpk.openTpk(makeTpk({}, library))).machineCode, ["lib/libcore.so"]);
  for (const attributes of ['type="capp"', 'type="c++app"', ""]) {
    const files = { "bin/quiz": elf(), "lib/libflutter.so": elf(), "bin/Quiz.dll": null };
    const facts = await tpk.openTpk(makeTpk({ exec: "quiz", attributes }, files));
    assert.equal(facts.dotnet, false);
    assert.deepEqual(facts.machineCode, ["bin/quiz", "lib/libflutter.so"]);
  }
});

test("an id with or without dots, and an app id that is the package id or under it", async () => {
  for (const [pkg, appId] of [
    ["org.omegatube.app", "org.omegatube.app"],
    ["NuvioTV002.Nuvio", "NuvioTV002.Nuvio"],
    ["StrOrigTV1", "StrOrigTV1.StremioOrigin"],
    ["org.my-app", "org.my-app.main.ui"]
  ]) {
    const facts = await tpk.openTpk(makeTpk({ pkg, appId }));
    assert.deepEqual([facts.packageId, facts.appId], [pkg, appId]);
  }
  for (const appId of ["org.example.quizzes", "org.example", "org.example.quiz/../x"]) {
    await refuses({ appId }, {}, /not under its package id/);
  }
});

test("an id that the TV's shell or its list of apps would misread is refused", async () => {
  for (const pkg of [
    "a",
    "1org.example",
    "org..example",
    "org.example-",
    "org example",
    "a;b",
    "x".repeat(51)
  ]) {
    await refuses({ pkg }, {}, /package id is not allowed/);
  }
});

test("an id of Samsung's or of the store is refused", async () => {
  for (const pkg of ["org.tizen.browser", "com.samsung.tv.store", "Org.Tizen.x"]) {
    await refuses({ pkg }, {}, /is Samsung's/);
  }
  for (const pkg of [
    "TizenShelf",
    "TizenShlfU",
    "TizenShelf.App",
    packageIdFor("jellyfin"),
    trialPackageIdFor("jellyfin")
  ]) {
    await refuses({ pkg }, {}, /is the store's/);
  }
});

test("what starts by itself, or is more than one app, is refused", async () => {
  await refuses({ attributes: 'type="dotnet" on-boot="true"' }, {}, /starts by itself.*on-boot/);
  await refuses({ attributes: 'type="dotnet" auto-restart="1"' }, {}, /starts by itself.*auto-r/);
  await tpk.openTpk(makeTpk({ attributes: 'type="dotnet" on-boot="false"' }));
  const other = (name) => `<${name} appid="org.example.quiz.b" exec="B.dll" type="dotnet"/>`;
  for (const name of ["service-application", "watch-application", "widget-application"]) {
    await refuses({ inManifest: other(name) }, {}, /more than an app that a person opens/);
  }
  await refuses({ inManifest: other("ui-application") }, {}, /exactly one ui-application/);
  await refuses(
    { inApp: '<metadata key="http://samsung.com/tv/metadata/prelaunch.support" value="true"/>' },
    {},
    /before anyone opens it/
  );
});

test("a manifest that asks for something else is refused", async () => {
  for (const inApp of [
    '<app-control><operation name="x"/></app-control>',
    "<app-defined-privilege/>"
  ]) {
    await refuses({ inApp }, {}, /its ui-application has an element/);
  }
  await refuses({ inManifest: "<account/>" }, {}, /its manifest has an element <account>/);
  await refuses(
    { inManifest: '<shortcut-list><shortcut appid="x"/></shortcut-list>' },
    {},
    /its shortcut-list has an element/
  );
  await refuses({ attributes: 'type="webapp"' }, {}, /type is not known/);
  await refuses({ label: '<label xml:lang="en">Quiz</label>' }, {}, /no label/);
  await refuses({ label: "<label>Quiz</b>" }, {}, /manifest is not read/);
});

test("an app that keeps running after the person leaves it says so, and its entry must", async () => {
  const facts = (inApp) => tpk.openTpk(makeTpk({ inApp }));
  const metadata = (value) =>
    `<metadata key="http://samsung.com/tv/metadata/background.execution.support" value="${value}"/>`;
  const category = (value) => `<background-category value="${value}"/>`;
  for (const [inApp, runs] of [
    [category("background-network"), true],
    [category("media"), true],
    [metadata("true"), true],
    [metadata("false"), false],
    ["", false]
  ]) {
    assert.equal((await facts(inApp)).keepsRunning, runs, inApp);
  }
  await refuses({ inApp: category("system") }, {}, /background-category is not known/);
  await refuses({ inApp: "<background-category/>" }, {}, /has no value/);

  const app = await facts(category("media"));
  const entry = { package: app.packageId, privileges: app.privileges, minTizen: app.minTizen };
  assert.throws(() => tpk.checkTpkEntry(entry, app), /keeps running .* needs "service"/);
  tpk.checkTpkEntry({ ...entry, effects: ["service"] }, app);
});

test("a privilege that is not public is refused", async () => {
  for (const name of ["appmanager.kill", "packagemanager.admin", "vpnservice", "keygrab"]) {
    await refuses({ privileges: ["internet", name] }, {}, /privilege that the store does not give/);
  }
  await refuses(
    { privileges: ["http://developer.samsung.com/privilege/drminfo"] },
    {},
    /privilege that the store does not give/
  );
  await refuses({ privileges: ["internet", "internet"] }, {}, /asks twice/);
});

test("a version that Tizen does not take is refused", async () => {
  for (const version of ["1.0", "1.0.0.1", "256.0.0", "1.0.65536", "1.0.0-beta"]) {
    await refuses({ version }, {}, /not x\.y\.z/);
  }
});

test("the oldest TV is the newer of the package's version and its app's", async () => {
  const oldest = async (api, own) =>
    (await tpk.openTpk(makeTpk({ api, attributes: `type="dotnet" api-version="${own}"` })))
      .minTizen;
  assert.equal(await oldest("6.5", "9"), "9.0");
  assert.equal(await oldest("10.0", "6.5"), "10.0");
  await refuses({ api: "12" }, {}, /no Tizen version/);
});

test("a manifest for the TVs of 2017, which take no native app, counts as one for 2018", async () => {
  for (const api of ["3", "3.0", "4"]) {
    assert.equal((await tpk.openTpk(makeTpk({ api }))).minTizen, "4.0");
  }
});

test("code for another processor is refused, unless the TV's own stands beside it", async () => {
  const x86 = elf({ machine: 3 });
  for (const other of [x86, elf({ machine: 62, bits: 64 }), elf({ machine: 183, bits: 64 })]) {
    await refuses({}, { "lib/libcore.so": other }, /only for another processor/);
  }
  await refuses(
    {},
    { "lib/libcore.so": elf(), "lib/x86/libother.so": x86 },
    /only for another processor: lib\/x86\/libother\.so/
  );
  const both = { "lib/arm/libcore.so": elf(), "lib/x86/libcore.so": x86 };
  assert.equal((await tpk.openTpk(makeTpk({}, both))).machineCode.length, 2);
  // Named for a picture, cut short after its magic number, or stored without compression.
  await refuses({}, { "res/a.png": x86 }, /another processor/);
  await refuses({}, { "res/a.png": x86.subarray(0, 5) }, /another processor/);
  await refuses({}, { "res/a.png": { name: "res/a.png", data: x86 } }, /another processor/);
});

test("the file that it starts is there, and is what its type says", async () => {
  await refuses({}, { "bin/Quiz.dll": null }, /not in its bin folder/);
  await refuses({ exec: "../res/Quiz.dll" }, {}, /not in its bin folder/);
  await refuses(
    { exec: "quiz", attributes: 'type="capp"' },
    { "bin/quiz": Buffer.from("#!") },
    /not in/
  );
});

test("no manifest, two manifests, another package or a link in it: refused", async () => {
  await refuses({}, { "tizen-manifest.xml": null }, /has no tizen-manifest\.xml/);
  const other = Buffer.from('<widget package="org.example.quiz"/>');
  await refuses({}, { "tizen-manifest.xml": other }, /another root element/);
  await refuses({ exec: "" }, {}, /ui-application has no exec/);
  await refuses({}, { "config.xml": Buffer.from("<widget/>") }, /manifest of a widget too/);
  await refuses({}, { "res/more.TPK": Buffer.from("PK") }, /another package in it/);
  const link = packed("lib/a.so", Buffer.from("/etc/passwd"), 0o120777);
  await refuses({}, { "lib/a.so": link }, /has a link: lib\/a\.so/);

  const manifest = packed("tizen-manifest.xml", Buffer.from(tpkManifest()));
  const twice = zip.writeZip([manifest, manifest]);
  await assert.rejects(tpk.openTpk(twice), { code: "UNSUPPORTED_ZIP" });
  const outside = zip.writeZip([manifest, packed("../bin/Quiz.dll", Buffer.from("MZ"))]);
  await assert.rejects(tpk.openTpk(outside), { code: "UNSUPPORTED_ZIP" });
  const whole = makeTpk();
  await assert.rejects(tpk.openTpk(whole.subarray(0, whole.length - 30)), {
    code: "UNSUPPORTED_ZIP"
  });
});

test("an entry that says something else than the manifest is refused", async () => {
  const facts = await tpk.openTpk(makeTpk({}, { "lib/libcore.so": elf() }));
  const entry = {
    package: "org.example.quiz",
    privileges: [INTERNET],
    minTizen: "7.0",
    effects: ["machine-code"]
  };
  tpk.checkTpkEntry(entry, facts);
  tpk.checkTpkEntry({ ...entry, minTizen: "10.0" }, facts);
  for (const [change, words] of [
    [{ package: "org.example.other" }, /package id is not the entry's/],
    [{ privileges: [] }, /privileges are not/],
    [{ privileges: [INTERNET, "http://tizen.org/privilege/power"] }, /privileges are not/],
    [{ minTizen: "6.5" }, /needs Tizen 7\.0/],
    [{ effects: undefined }, /machine code/]
  ]) {
    assert.throws(() => tpk.checkTpkEntry({ ...entry, ...change }, facts), words);
  }
});

test("signing changes no file, and the signed package still says what it is", async () => {
  const fixture = (name) => readFileSync(new URL("fixtures/" + name, import.meta.url));
  const { password } = JSON.parse(fixture("identities.json"));
  const identity = {
    author: readPkcs12(fixture("author-forge.p12"), password),
    distributor: readPkcs12(fixture("distributor-forge.p12"), password)
  };
  const source = makeTpk({ pkg: "StrOrigTV1", appId: "StrOrigTV1.Origin" }, { "lib/a.so": elf() });
  const signed = await signCheckedWgt(source, identity);
  const after = zip.readZip(signed);
  assert.deepEqual(
    after.map((entry) => entry.name),
    ["signature1.xml", "author-signature.xml"].concat(zip.readZip(source).map((e) => e.name))
  );
  for (const before of zip.readZip(source)) {
    const same = after.find((entry) => entry.name === before.name);
    assert.ok(same.raw.equals(before.raw), before.name);
    assert.equal(same.externalAttributes, before.externalAttributes);
  }
  assert.equal(tpk.signedTpk(signed).appId, "StrOrigTV1.Origin");
  assert.equal(
    tpk.signedTpk(zip.writeZip([{ name: "config.xml", data: Buffer.from("") }])),
    undefined
  );
});
