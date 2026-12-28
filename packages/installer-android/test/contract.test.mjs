// SPDX-License-Identifier: GPL-3.0-only
// The native screens (android-src/*.kt) read the engine's state as JSON and send it actions by
// name. Nothing compiles the two together, so these names are checked here against the engine.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import test from "node:test";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const packages = path.join(here, "..", "..");
const { initialState } = require("@tizenshelf/installer/build/engine/types.js");

const read = (file) => fs.readFileSync(file, "utf8");
const sources = (dir) =>
  fs
    .readdirSync(dir)
    .filter((name) => name.endsWith(".ts"))
    .map((name) => read(path.join(dir, name)))
    .join("\n");
// The screens only: the plugin (TcpSocketPlugin.kt) speaks to the page, not to the engine's state.
const kotlin = fs
  .readdirSync(path.join(here, "..", "android-src"))
  .filter((name) => name.endsWith(".kt") && name !== "TcpSocketPlugin.kt")
  .map((name) => read(path.join(here, "..", "android-src", name)))
  .join("\n");
const engine = sources(path.join(packages, "installer", "src", "engine"));
const core = sources(path.join(packages, "core", "src"));
const all = (text, pattern) => [...text.matchAll(pattern)].map((match) => match[1]);

test("every state field the screens read is in the engine's state", () => {
  const types = read(path.join(packages, "installer", "src", "engine", "types.ts"));
  const tv = read(path.join(packages, "core", "src", "tv-discovery.ts"));
  // The page adds the update check's answer to the engine's state (src/app.ts).
  const updateCheck = read(path.join(packages, "installer", "src", "update-check.ts"));
  const top = [
    ...Object.keys(initialState("phone")),
    ...all(read(path.join(here, "..", "src", "app.ts")), /\.\.\.state, (\w+) \}/g)
  ];
  const fields = all(kotlin, /(?:opt\w+|text)\("(\w+)"/g);
  assert.ok(fields.includes("step") && fields.includes("problem"));
  for (const field of fields) {
    // Top-level fields by the engine's own initial state; nested ones (tv, progress, problem,
    // identity) by their declarations.
    const declared = new RegExp("\\b" + field + "\\??: ").test(types + tv + updateCheck);
    assert.ok(top.includes(field) || declared, "the engine has no state field " + field);
  }
});

test("every action the screens send is one the engine takes, with its fields", () => {
  const block = /export type Action =([\s\S]*?);\n/.exec(engine)[1];
  const actions = all(block, /type: "([\w-]+)"/g);
  const sent = all(kotlin, /Engine\.act\("([\w-]+)"/g);
  assert.ok(sent.length > 5);
  for (const action of sent) assert.ok(actions.includes(action), "no engine action " + action);
  for (const field of all(kotlin, /Engine\.act\("[\w-]+", "(\w+)" to/g)) {
    assert.match(block, new RegExp("; " + field + ": string"), "no action field " + field);
  }
});

test("every problem code and busy line the screens tell apart comes from the engine", () => {
  const codes = all(kotlin, /(?<!Suppress\()"([A-Z][A-Z_]{3,})"/g);
  assert.ok(codes.includes("HOST_IP_OTHER"));
  for (const code of codes) {
    const found = code.endsWith("_")
      ? (engine + core).includes('"' + code)
      : (engine + core).includes('"' + code + '"');
    assert.ok(found, "the engine never gives " + code);
  }
  for (const line of all(kotlin, /busy\?\.key == "([^"]+)"/g)) {
    assert.ok(engine.includes('"' + line + '"'), "the engine never says " + line);
  }
});

test("each host lets the page ask about the apps that the engine asks about", () => {
  const { STORE_APP_ID } = require("@tizenshelf/core/dist/tv-discovery.js");
  const { APPS_IDS } = require("@tizenshelf/core/dist/tv-remote.js");
  const hosts = [
    path.join(here, "..", "android-src", "TcpSocketPlugin.kt"),
    path.join(packages, "installer-desktop", "src-tauri", "src", "tcp.rs")
  ];
  for (const host of hosts) {
    const text = read(host);
    const apps = APPS_IDS.map((id) => `"${id}"`).join(", ");
    assert.match(text, new RegExp(`STORE_APP.* = "${STORE_APP_ID}"`), host);
    assert.match(text, new RegExp(`APPS_IDS.* = \\S*[([]${apps}[)\\]]`), host);
  }
});

test("no build logs the bridge: plugin calls carry Samsung's token and the certificate", () => {
  const config = JSON.parse(read(path.join(here, "..", "capacitor.config.json")));
  assert.equal(config.loggingBehavior, "none");
});

test("every help link opens a part of the troubleshooting page that exists", () => {
  const docs = read(path.join(packages, "..", "docs", "troubleshooting.md"));
  // The site's anchors are GitHub's heading slugs (Starlight makes them the same way).
  const slugs = all(docs, /^#{2,3} (.+)$/gm).map((heading) =>
    heading
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s_-]/gu, "")
      .replace(/\s/g, "-")
  );
  const anchors = all(kotlin, /"#([a-z-]+)"/g);
  assert.ok(anchors.length >= 4);
  for (const anchor of anchors) assert.ok(slugs.includes(anchor), anchor);
});

test("the phone and the computer may ask the TV for TizenShelf only, by the core's app id", () => {
  const { STORE_APP_ID } = require("@tizenshelf/core/dist/tv-discovery.js");
  const hosts = [
    path.join(here, "..", "android-src", "TcpSocketPlugin.kt"),
    path.join(packages, "installer-desktop", "src-tauri", "src", "tcp.rs")
  ];
  for (const host of hosts) {
    assert.equal(read(host).match(/const (?:val )?STORE_APP\b.*"(.*)"/)?.[1], STORE_APP_ID, host);
  }
});

test("both hosts let the engine read /ready, on the core's port and path", () => {
  const { READY_PATH, READY_PORT } = require("@tizenshelf/core/dist/store-ready.js");
  const kotlin = read(path.join(here, "..", "android-src", "TcpSocketPlugin.kt"));
  assert.match(kotlin, new RegExp("TV_REST = .*\\(" + READY_PORT + "\\)" + READY_PATH + "\\)"));
  const rust = read(path.join(packages, "installer-desktop", "src-tauri", "src", "tcp.rs"));
  assert.ok(rust.includes("(" + READY_PORT + ', "' + READY_PATH + '")'));
});
