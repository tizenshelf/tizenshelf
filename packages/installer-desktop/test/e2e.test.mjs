// SPDX-License-Identifier: GPL-3.0-only
// The page's engine as the desktop app ships it (src/app.ts through scripts/build.mjs), run where
// only a web view's globals exist, driven as the page's script drives it: requests to "act" and
// "view". Only the Rust host is replaced: its commands answer from this test, by the names and
// arguments main.rs takes, and the TV is the fake sdbd of the phone app's journey test.
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { build } from "esbuild";
import { engineOptions } from "../scripts/build.mjs";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const fixtures = path.join(here, "..", "..", "core", "test", "fixtures");
const core = require("@tizenshelf/core");
const { localSigstore } = require("@tizenshelf/catalog-tools");
const { saveIdentity } = require("@tizenshelf/installer/build/engine/store.js");
const { POINTER_PATH, SDK_TOOLS } = require("@tizenshelf/installer/build/engine/handoff.js");

const TV_IP = "10.0.2.9";
const COMPUTER_IP = "10.0.2.20";
const DIR = "/tizenshelf-installer";

const word = (name) => Buffer.from(name).readUInt32LE(0);
const [CNXN, OPEN, WRTE, OKAY, CLSE] = ["CNXN", "OPEN", "WRTE", "OKAY", "CLSE"].map(word);
function packet(cmd, a0, a1, data = Buffer.alloc(0)) {
  const header = Buffer.alloc(24);
  header.writeUInt32LE(cmd, 0);
  header.writeUInt32LE(a0, 4);
  header.writeUInt32LE(a1, 8);
  header.writeUInt32LE(data.length, 12);
  header.writeUInt32LE(
    data.reduce((sum, byte) => (sum + byte) >>> 0, 0),
    16
  );
  header.writeUInt32LE((cmd ^ 0xffffffff) >>> 0, 20);
  return Buffer.concat([header, data]);
}

/** A TV's sdbd: `answer(command)` for shell, and every pushed file kept in `files` by its path. */
function fakeTv(answer) {
  const seen = [];
  const files = new Map();
  const pushes = [];
  const server = net.createServer((socket) => {
    let pending = Buffer.alloc(0);
    let local = 0;
    let sync = null;
    socket.on("error", () => {});
    socket.on("data", (chunk) => {
      pending = Buffer.concat([pending, chunk]);
      while (pending.length >= 24 && pending.length >= 24 + pending.readUInt32LE(12)) {
        const cmd = pending.readUInt32LE(0);
        local = pending.readUInt32LE(4) || local;
        const body = pending.subarray(24, 24 + pending.readUInt32LE(12));
        pending = pending.subarray(24 + pending.readUInt32LE(12));
        if (cmd === CNXN) socket.write(packet(CNXN, 0x01000000, 4096, Buffer.from("device::\0")));
        else if (cmd === OPEN) {
          const service = body.toString("utf8").replace(/\0$/, "");
          socket.write(packet(OKAY, 77, local));
          if (service === "sync:") sync = { stream: Buffer.alloc(0), path: "", data: [] };
          else {
            const command = service.replace(/^shell:/, "");
            seen.push(command);
            socket.write(packet(WRTE, 77, local, Buffer.from(answer(command))));
            socket.write(packet(CLSE, 77, local));
          }
        } else if (cmd === WRTE && sync) {
          socket.write(packet(OKAY, 77, local));
          sync.stream = Buffer.concat([sync.stream, body]);
          while (sync.stream.length >= 8) {
            const id = sync.stream.toString("ascii", 0, 4);
            const length = sync.stream.readUInt32LE(4);
            if (id === "DONE") {
              sync.stream = sync.stream.subarray(8);
              files.set(sync.path, Buffer.concat(sync.data));
              pushes.push({ path: sync.path, data: files.get(sync.path) });
              const ok = Buffer.alloc(8);
              ok.write("OKAY", 0, "ascii");
              socket.write(packet(WRTE, 77, local, ok));
              continue;
            }
            if (sync.stream.length < 8 + length) break;
            const payload = sync.stream.subarray(8, 8 + length);
            sync.stream = sync.stream.subarray(8 + length);
            if (id === "SEND") {
              sync.path = payload.toString("utf8").split(",")[0];
              sync.data = [];
            } else if (id === "DATA") sync.data.push(Buffer.from(payload));
          }
        } else if (cmd === CLSE) socket.end(packet(CLSE, 77, local));
      }
    });
  });
  return new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve({ server, seen, files, pushes }))
  );
}

/** The commands main.rs gives the page, each with its argument names as the page sends them. */
function hostCommands() {
  const main = fs.readFileSync(path.join(here, "..", "src-tauri", "src", "main.rs"), "utf8");
  const list = /generate_handler!\[([^\]]*)\]/
    .exec(main)[1]
    .split(",")
    .map((name) => name.trim());
  const commands = new Map();
  for (const name of list.filter(Boolean)) {
    const signature = new RegExp("fn " + name + "\\(([^)]*)\\)").exec(main)[1];
    // Tauri gives the host's own arguments (its state, the app); the page gives the others.
    const names = [...signature.matchAll(/(\w+): ([^,]+)/g)]
      .filter((match) => !/Host<|AppHandle/.test(match[2]))
      .map((match) => match[1])
      .map((arg) => arg.replace(/_(\w)/g, (_, letter) => letter.toUpperCase()));
    commands.set(name, names.sort());
  }
  return commands;
}

test("the desktop page's engine finds the TV, installs TizenShelf and hands over the certificate", async () => {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(process.env.TMPDIR ?? "/tmp"), "os-e2e-"));
  const out = path.join(dir, "engine.js");
  // A test build that trusts a throw-away Sigstore, which signs the fake release v99.0.0.
  const sigstore = localSigstore();
  const rootFile = path.join(dir, "root.json");
  fs.writeFileSync(rootFile, JSON.stringify(sigstore.trustedRoot));
  process.env.TIZENSHELF_TEST_ROOT = rootFile;
  // A release build: a build without a release version (0.0.x) does not look for a newer one.
  process.env.TIZENSHELF_VERSION = "v1.0.0";
  await build(engineOptions(out));
  delete process.env.TIZENSHELF_TEST_ROOT;
  delete process.env.TIZENSHELF_VERSION;
  const PACKAGE = "tizenshelf-installer-linux-x64.flatpak";
  const sums =
    "ab".repeat(32) +
    "  tizenshelf-installer-linux-x64.deb\n" +
    "cd".repeat(32) +
    "  " +
    PACKAGE +
    "\n";
  const release = "https://github.com/tizenshelf/tizenshelf";
  const signed = sigstore.sign(Buffer.from(sums), {
    identity: release + "/.github/workflows/release.yml@refs/tags/v99.0.0",
    issuer: "https://token.actions.githubusercontent.com",
    repository: release,
    ref: "refs/tags/v99.0.0"
  });
  let downloaded = null;
  let installs = 0;
  // The test holds a download, or an install, by a promise here.
  const hold = { download: null, install: null };

  // The certificate a sign-in would have left, in the files the page keeps in localStorage.
  const identity = {
    author: core.readPkcs12(fs.readFileSync(path.join(fixtures, "author-forge.p12")), password()),
    distributor: core.readPkcs12(
      fs.readFileSync(path.join(fixtures, "distributor-forge.p12")),
      password()
    )
  };
  const kept = path.join(dir, "kept");
  saveIdentity(kept, TV_IP, identity);
  const storage = new Map();
  const files = {};
  for (const name of fs.readdirSync(kept, { recursive: true })) {
    const file = path.join(kept, name);
    if (fs.statSync(file).isFile()) {
      files[DIR + "/" + name.split(path.sep).join("/")] = {
        data: fs.readFileSync(file, "utf8"),
        time: Date.now()
      };
    }
  }
  storage.set("tizenshelf-installer-files", JSON.stringify(files));

  // Tauri's page side: callbacks by number, events by name.
  const callbacks = new Map();
  const listeners = new Map();
  let nextCallback = 1;
  const send = (event, payload) => {
    for (const handler of listeners.get("tcp:" + event) ?? []) {
      callbacks.get(handler)?.({ event: "tcp:" + event, id: 0, payload });
    }
  };
  let served = null;
  let hostPcIp = COMPUTER_IP;
  let silent = 0;
  let clockMs = 0;
  let online = false;
  const tv = await fakeTv((command) => {
    if (command === "0 getduid") return "TESTDUID123\n";
    if (command === "0 vd_applist") return "get app list...\n";
    if (command.startsWith("0 vd_appinstall")) return "spend time for pkgcmd is [812]ms\n";
    if (command === "0 was_execute TizenShelf.App") {
      const pointer = JSON.parse(tv.files.get(POINTER_PATH).toString("utf8"));
      const descriptor = JSON.parse(tv.files.get(SDK_TOOLS + pointer.file).toString("utf8"));
      assert.equal(descriptor.serveId, served.serveId);
      assert.equal(descriptor.key, served.key);
      assert.ok(descriptor.url.startsWith("http://" + COMPUTER_IP + ":41000/"));
      setTimeout(() => {
        send("fetched", { id: 1 });
        send("acked", { id: 1 });
      }, 10);
      return "launch app\n";
    }
    return "";
  });
  const sdbdPort = tv.server.address().port;
  const sockets = new Map();
  let nextSocket = 1;
  const commands = hostCommands();
  const host = {
    tcp_connect: ({ host: address }) => {
      assert.equal(address, TV_IP);
      const id = nextSocket++;
      const socket = net.connect({ host: "127.0.0.1", port: sdbdPort });
      sockets.set(id, socket);
      socket.on("data", (data) => send("data", { id, data: data.toString("base64") }));
      socket.on("close", () => send("close", { id }));
      socket.on("error", (error) =>
        send("error", { id, code: error.code, message: error.message })
      );
      return id;
    },
    tcp_write: ({ id, data }) => void sockets.get(id).write(Buffer.from(data, "base64")),
    tcp_end: ({ id }) => void sockets.get(id)?.end(),
    tcp_close: ({ id }) => void sockets.get(id)?.destroy(),
    tcp_interfaces: () =>
      online
        ? [{ family: "IPv4", internal: false, address: COMPUTER_IP, netmask: "255.255.255.0" }]
        : [{ family: "IPv4", internal: true, address: "127.0.0.1", netmask: "255.0.0.0" }],
    tcp_http_get: ({ url }) => {
      // TizenShelf on the TV: let in once the TV has restarted with its own address.
      if (url === "http://" + TV_IP + ":2792/ready") {
        if (silent || hostPcIp !== "127.0.0.1") throw new Error("no answer");
        return { status: 200, body: '{"v":1,"tv":true}' };
      }
      if (silent) {
        // Each check of a TV that restarts is 5 s on the page's clock.
        silent -= 1;
        clockMs += 5000;
        throw new Error("no answer");
      }
      return url === "http://" + TV_IP + ":8001/api/v2/"
        ? {
            status: 200,
            body: JSON.stringify({
              device: {
                name: "Living%20room",
                modelName: "QE55QN90C",
                developerMode: "1",
                developerIP: hostPcIp
              }
            })
          }
        : { status: 404, body: "" };
    },
    tcp_serve_once: (options) => {
      served = options;
      return { id: 1, port: 41000 };
    },
    tcp_stop_serving: () => undefined,
    tcp_listen_sign_in: () => undefined,
    tcp_stop_sign_in: () => undefined,
    open_network_settings: () => undefined,
    update_latest: () =>
      JSON.stringify({ tag_name: "v99.0.0", html_url: release + "/releases/tag/v99.0.0" }),
    update_checks: ({ tag, file }) => {
      assert.equal(tag, "v99.0.0");
      return file === "SHA256SUMS" ? sums : JSON.stringify(signed);
    },
    update_package: () => PACKAGE,
    update_download: async ({ tag, sha256 }) => {
      downloaded = { tag, sha256 };
      await hold.download;
    },
    update_install: async () => {
      installs += 1;
      await hold.install;
    },
    page_ready: () => undefined
  };
  const called = new Set();
  const internals = {
    transformCallback: (callback) => {
      const id = nextCallback++;
      callbacks.set(id, callback);
      return id;
    },
    unregisterCallback: (id) => callbacks.delete(id),
    invoke: async (command, args = {}) => {
      if (command === "plugin:event|listen") {
        listeners.set(args.event, [...(listeners.get(args.event) ?? []), args.handler]);
        return args.handler;
      }
      if (command === "plugin:event|unlisten") return undefined;
      // Each call is one the Rust host has, with the arguments it takes.
      assert.ok(commands.has(command), "the host has no command " + command);
      assert.deepEqual(Object.keys(args).sort(), commands.get(command), "arguments of " + command);
      called.add(command);
      return host[command](args);
    }
  };
  const widget = fs.readFileSync(path.join(fixtures, "signer", "unsigned-widget.bin"));
  // Only what a web view has: no require, no process, no Buffer.
  const open = (system) => {
    const context = vm.createContext({
      __TAURI_INTERNALS__: internals,
      __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => undefined },
      location: { href: "tauri://localhost/" },
      navigator: { userAgent: "Mozilla/5.0 (" + system + ")" },
      URL,
      Response,
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      console,
      TextDecoder,
      TextEncoder,
      Uint8Array,
      Promise,
      crypto: globalThis.crypto,
      fetch: (url) => {
        assert.equal(url, "widget.bin");
        return Promise.resolve({
          arrayBuffer: () => Promise.resolve(new Uint8Array(widget).buffer)
        });
      },
      localStorage: {
        getItem: (key) => storage.get(key) ?? null,
        setItem: (key, value) => storage.set(key, String(value))
      }
    });
    context.window = context;
    context.Date = class extends Date {
      constructor(...args) {
        super(...(args.length ? args : [Date.now() + clockMs]));
      }
    };
    context.dispatchEvent = () => true;
    context.Event = class {};
    vm.runInContext(fs.readFileSync(out, "utf8"), context);
    return context;
  };
  let context = open("X11; Linux x86_64");

  // As the page's script does: the view by "view", the person's actions by "act".
  const view = () => context.fetch("view").then((answer) => answer.text());
  const act = (action) =>
    context.fetch("act", { method: "POST", body: JSON.stringify(action) }).then((answer) => {
      assert.equal(answer.status, 202);
    });
  async function until(reached, what) {
    let html = "";
    for (let tries = 0; tries < 2000; tries += 1) {
      html = await view();
      if (reached(html)) return;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error("never reached: " + what + "; last view " + html.slice(0, 400));
  }
  const step = (name) => (html) => html.includes('class="stage" data-step="' + name + '"');

  await until(step("find"), "the first view");
  // A newer release: the app checks its signed list and installs its own package of it.
  await until((html) => html.includes("Update to v99.0.0"), "the update offered");
  assert.equal((await context.fetch("update", { method: "POST" })).status, 202);
  await until(() => installs === 1, "the package handed over");
  assert.deepEqual(downloaded, { tag: "v99.0.0", sha256: "cd".repeat(32) });
  // On Linux the app runs on beside the software app, and the update can be asked for again.
  const ready = (html) => /<button class="btn sec" data-update>/.test(html);
  await until(ready, "the update offered again");
  // The computer joins the TV's network: the find step searches by itself.
  online = true;
  send("network", { id: 0 });
  await until((html) => html.includes("Living room"), "the TV in the list");
  // An update that is downloaded once a TV was chosen ends nothing.
  let arrive;
  hold.download = new Promise((resolve) => (arrive = resolve));
  downloaded = null;
  assert.equal((await context.fetch("update", { method: "POST" })).status, 202);
  await until(() => downloaded !== null, "the download");
  await act({ type: "choose", ip: TV_IP });
  // The TV trusts this computer already, and the certificate kept from the sign-in is used: the
  // steps of Developer Mode and the sign-in are not shown.
  await until(step("install"), "the install step");
  arrive();
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(installs, 1, "nothing is installed while the person works");
  await act({ type: "install" });
  await until(step("lock"), "the step back to 127.0.0.1");
  // The TV takes 127.0.0.1 at once and refuses this computer, while its REST answer still gives
  // the address it started with: the step stays.
  tv.server.close();
  await act({ type: "check" });
  await until((html) => html.includes("Open Developer mode"), "the step's first act");
  silent = 5;
  hostPcIp = "127.0.0.1";
  await until((html) => {
    void act({ type: "check" });
    return step("done")(html);
  }, "done");
  await until(ready, "the update offered at the end");

  // On Windows and macOS the app ends for the update: a press meanwhile waits, and counts should
  // the update fail.
  context = open("Macintosh; Intel Mac OS X 10_15_7");
  hold.download = null;
  let fail;
  hold.install = new Promise((_, reject) => (fail = reject));
  await act({ type: "scan" });
  await until((html) => ready(html) && html.includes("Living room"), "the first page again");
  assert.equal((await context.fetch("update", { method: "POST" })).status, 202);
  await until(() => installs === 2, "the package handed over");
  const pressed = act({ type: "choose", ip: TV_IP });
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.ok(step("find")(await view()), "no work starts in an app that ends");
  fail(new Error("the disk image did not open"));
  await pressed;
  await until((html) => !step("find")(html), "the press after a failed update");

  const install = tv.seen.find((command) => command.startsWith("0 vd_appinstall TizenShelf "));
  assert.ok(install, "the TV was asked to install");
  const staged = install.split(" ").at(-1);
  const sent = tv.pushes.find((push) => push.path === staged).data;
  const names = core.zip.readZip(sent).map((entry) => entry.name);
  assert.ok(names.includes("author-signature.xml") && names.includes("signature1.xml"));
  // The certificate left the computer's files once the store had it.
  const left = Object.keys(JSON.parse(storage.get("tizenshelf-installer-files")));
  assert.ok(!left.some((name) => name.endsWith("identity.json")));
  // The journey used the host's sockets, its handoff server and its addresses.
  for (const name of ["tcp_connect", "tcp_write", "tcp_serve_once", "tcp_interfaces"]) {
    assert.ok(called.has(name), name + " was not called");
  }
  for (const socket of sockets.values()) socket.destroy();
  fs.rmSync(dir, { recursive: true, force: true });
});

function password() {
  return JSON.parse(fs.readFileSync(path.join(fixtures, "identities.json"), "utf8")).password;
}
