// SPDX-License-Identifier: GPL-3.0-only
// The engine bundle as the APK ships it (src/app.ts through scripts/bundle.mjs), run where only a
// WebView's globals exist, driven as the native screens drive it: find the TV, install, done. Only the
// native side is replaced: Capacitor's plugins answer from this test, and the TV is a fake sdbd that
// takes shell commands and file pushes, with a store that takes the certificate when it is started.
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { build } from "esbuild";
import { exchangeHost } from "../../installer/test/helpers.mjs";
import { bundleOptions } from "../scripts/bundle.mjs";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const fixtures = path.join(here, "..", "..", "core", "test", "fixtures");
const core = require("@tizenshelf/core");
const { saveIdentity } = require("@tizenshelf/installer/build/engine/store.js");
const { POINTER_PATH, SDK_TOOLS } = require("@tizenshelf/installer/build/engine/handoff.js");
const { RELEASES_URL } = require("@tizenshelf/installer/build/update-check.js");
const RELEASE_PAGE = "https://github.com/tizenshelf/tizenshelf/releases/tag/v99.0.0";

// The handoff takes a certificate only from a home-network address, so the TV and the phone are on
// 10.0.2.0/24 here (the address range of Android's emulator), not on the documentation range.
const TV_IP = "10.0.2.9";
const PHONE_IP = "10.0.2.20";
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

test("the shipped engine bundle finds the TV, installs TizenShelf and hands over the certificate", async () => {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(process.env.TMPDIR ?? "/tmp"), "os-e2e-"));
  const out = path.join(dir, "app.js");
  // A release build: a build without a release version (0.0.x) does not look for a newer one.
  process.env.TIZENSHELF_VERSION = "v1.0.0";
  const options = bundleOptions(path.join(here, "..", "src", "app.ts"), out);
  delete process.env.TIZENSHELF_VERSION;
  options.plugins = [
    {
      name: "fake-capacitor",
      setup(builder) {
        builder.onResolve({ filter: /^@capacitor\/core$/ }, () => ({
          path: path.join(here, "fake-capacitor.ts")
        }));
      }
    }
  ];
  await build(options);

  // The certificate a sign-in would have left, in the files the app keeps in localStorage.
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

  const emit = { handlers: {} };
  const send = (event, payload) =>
    (emit.handlers[event] ?? []).forEach((handler) => handler(payload));
  const exchange = exchangeHost(send);
  let taken = null;
  let hostPcIp = PHONE_IP;
  let silent = 0;
  let clockMs = 0;
  // The phone opens the installer on mobile data, then joins the TV's Wi-Fi.
  let onWifi = false;
  const tv = await fakeTv((command) => {
    if (command === "0 getduid") return "TESTDUID123\n";
    if (command === "0 vd_applist") return "get app list...\n";
    if (command.startsWith("0 vd_appinstall")) return "spend time for pkgcmd is [812]ms\n";
    if (command === "0 was_execute TizenShelf.App") {
      // The store starts, reads the pointer and the descriptor it names, and takes the certificate.
      const pointer = JSON.parse(tv.files.get(POINTER_PATH).toString("utf8"));
      const descriptor = JSON.parse(tv.files.get(SDK_TOOLS + pointer.file).toString("utf8"));
      assert.ok(descriptor.url.startsWith("http://" + PHONE_IP + ":"));
      taken = exchange.take(descriptor);
      return "launch app\n";
    }
    return "";
  });
  // Kept: once the TV restarts with 127.0.0.1, nothing listens there for this phone.
  const sdbdPort = tv.server.address().port;
  const sockets = new Map();
  let next = 1;
  const states = [];
  const Tcp = {
    connect: ({ host }) => {
      assert.equal(host, TV_IP);
      const id = next++;
      const socket = net.connect({ host: "127.0.0.1", port: sdbdPort });
      sockets.set(id, socket);
      socket.on("data", (data) => send("data", { id, data: data.toString("base64") }));
      socket.on("close", () => send("close", { id }));
      socket.on("error", (error) =>
        send("error", { id, code: error.code, message: error.message })
      );
      return Promise.resolve({ id });
    },
    write: ({ id, data }) => {
      sockets.get(id).write(Buffer.from(data, "base64"));
      return Promise.resolve();
    },
    end: ({ id }) => Promise.resolve(sockets.get(id).end()),
    close: ({ id }) => Promise.resolve(sockets.get(id).destroy()),
    addListener: (event, handler) => {
      (emit.handlers[event] ??= []).push(handler);
      return Promise.resolve({
        remove: () => {
          emit.handlers[event] = emit.handlers[event].filter((other) => other !== handler);
          return Promise.resolve();
        }
      });
    },
    interfaces: () =>
      Promise.resolve({
        list: onWifi
          ? [{ family: "IPv4", internal: false, address: PHONE_IP, netmask: "255.255.255.0" }]
          : []
      }),
    httpGet: ({ url }) => {
      // TizenShelf on the TV: let in once the TV has restarted with its own address.
      if (url === "http://" + TV_IP + ":2792/ready") {
        return silent || hostPcIp !== "127.0.0.1"
          ? Promise.reject(new Error("no answer"))
          : Promise.resolve({ status: 200, body: '{"v":1,"tv":true}' });
      }
      if (silent) {
        // Each check of a TV that restarts is 5 s on the page's clock.
        silent -= 1;
        clockMs += 5000;
        return Promise.reject(new Error("no answer"));
      }
      return Promise.resolve(
        url === "http://" + TV_IP + ":8001/api/v2/"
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
          : { status: 404, body: "" }
      );
    },
    serveExchange: exchange.serve,
    answerExchange: exchange.answer,
    stopServing: async () => ({ fetched: await exchange.stop() }),
    listenSignIn: () => Promise.resolve(),
    stopSignIn: () => Promise.resolve()
  };
  const Ui = {
    state: ({ json }) => {
      states.push(JSON.parse(json));
      return Promise.resolve();
    }
  };
  const KeyLock = {
    seal: ({ text }) => Promise.resolve({ sealed: "sealed " + String(text.length) }),
    open: () => Promise.reject(new Error("nothing is unlocked here"))
  };
  const widget = fs.readFileSync(path.join(fixtures, "signer", "unsigned-widget.bin"));
  // Only what a WebView has: no require, no process, no Buffer; timers, fetch, WebCrypto, localStorage.
  const context = vm.createContext({
    plugins: { Tcp, Ui, KeyLock },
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
      if (url === RELEASES_URL) {
        const release = { tag_name: "v99.0.0", html_url: RELEASE_PAGE };
        return Promise.resolve({ ok: true, json: () => Promise.resolve(release) });
      }
      assert.equal(url, "widget.bin");
      return Promise.resolve({ arrayBuffer: () => Promise.resolve(new Uint8Array(widget).buffer) });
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
  vm.runInContext(fs.readFileSync(out, "utf8"), context);

  const last = () => states.at(-1);
  async function until(reached, what) {
    for (let tries = 0; !(last() && reached(last())); tries += 1) {
      if (tries > 2000)
        throw new Error("never reached: " + what + "; last state " + JSON.stringify(last()));
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  }
  const act = (action) => context.tizenshelfAct(action);

  await until((state) => state.step === "find", "the first state");
  // A newer release: the screens get its page, to link to.
  await until((state) => state.update?.url === RELEASE_PAGE, "the newer installer");
  act({ type: "scan" });
  await until((state) => state.problem?.code === "NO_HOST_IP", "the request for Wi-Fi");
  onWifi = true;
  send("network", {});
  await until((state) => state.tvs.length === 1 && !state.busy, "the TV in the list");
  assert.equal(last().tvs[0].ip, TV_IP);
  act({ type: "choose", ip: TV_IP });
  await until((state) => state.step === "developer-mode", "Developer Mode");
  assert.equal(last().hostIp, PHONE_IP);
  act({ type: "check" });
  // The certificate kept from the sign-in is used: the step goes straight to the install.
  await until((state) => state.step === "install", "the install step");
  // Back lands on Developer Mode, paused: the TV still trusts this phone, yet past one background
  // check the step stays, until Check now goes on.
  act({ type: "back" });
  await until((state) => state.step === "developer-mode", "back to Developer Mode");
  assert.equal(last().paused, true);
  await new Promise((resolve) => setTimeout(resolve, 3500));
  assert.equal(last().step, "developer-mode");
  act({ type: "check" });
  await until((state) => state.step === "install", "the install step again");
  assert.equal(last().paused, false);
  act({ type: "install" });
  // The store has its certificate; Developer Mode goes back to the TV. The person sets 127.0.0.1,
  // which this TV takes at once: it refuses this phone, while its REST answer still gives the
  // address it started with. Only its restart, with 127.0.0.1, ends the step.
  await until((state) => state.step === "lock", "the step back to 127.0.0.1");
  assert.ok((await taken).given.author.key === identity.author.keyPem);
  tv.server.close();
  act({ type: "check" });
  await new Promise((resolve) => setTimeout(resolve, 3500));
  assert.equal(last().step, "lock");
  assert.equal(last().problem, null);
  silent = 5;
  hostPcIp = "127.0.0.1";
  await until((state) => {
    act({ type: "check" });
    return state.step === "done";
  }, "done");

  assert.ok(states.some((state) => state.progress && state.progress.sent === state.progress.total));
  assert.equal(last().restartSeen, true);
  const install = tv.seen.find((command) => command.startsWith("0 vd_appinstall TizenShelf "));
  assert.ok(install, "the TV was asked to install");
  // The store went out signed with the kept certificate, and its staged copy was blanked after.
  const staged = install.split(" ").at(-1);
  const sent = tv.pushes.find((push) => push.path === staged).data;
  const names = core.zip.readZip(sent).map((entry) => entry.name);
  assert.ok(names.includes("author-signature.xml") && names.includes("signature1.xml"));
  assert.equal(tv.files.get(staged).length, 0);
  // The certificate left the phone's files once the store had it.
  const left = Object.keys(JSON.parse(storage.get("tizenshelf-installer-files")));
  assert.ok(!left.some((name) => name.endsWith("identity.json")));
  // What stays is sealed, under the TV's own id.
  const locked = JSON.parse(storage.get("tizenshelf-kept-key-TESTDUID123"));
  assert.match(locked.sealed.join(), /^sealed \d+$/);
  fs.rmSync(dir, { recursive: true, force: true });
});

function password() {
  return JSON.parse(fs.readFileSync(path.join(fixtures, "identities.json"), "utf8")).password;
}

test("text written to a socket reaches the plugin as base64 of its bytes", async () => {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(process.env.TMPDIR ?? "/tmp"), "os-net-"));
  const out = path.join(dir, "net.js");
  await build({
    entryPoints: [path.join(here, "..", "src", "shims", "net.ts")],
    outfile: out,
    bundle: true,
    format: "cjs",
    platform: "node",
    logLevel: "silent",
    plugins: [
      {
        name: "fake-tcp",
        setup(builder) {
          builder.onResolve({ filter: /^\.\.\/tcp$/ }, () => ({
            path: path.join(here, "fake-tcp.ts")
          }));
        }
      }
    ]
  });
  const written = [];
  const bridge = {
    connect: () => 1,
    write: (id, data) => {
      written.push(data);
      return Promise.resolve();
    },
    end: () => {},
    close: () => {},
    on: () => {}
  };
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(out, "utf8"), {
    module,
    exports: module.exports,
    bridge,
    Buffer,
    require,
    setTimeout,
    Promise
  });
  const socket = module.exports.connect({ host: TV_IP, port: 8001 });
  await new Promise((resolve) => socket.on("connect", resolve));
  socket.write("GET / HTTP/1.1\r\n\r\n");
  socket.write(Buffer.from([0, 255]));
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(
    written.map((data) => Buffer.from(data, "base64").toString("latin1")),
    ["GET / HTTP/1.1\r\n\r\n", "\u0000ÿ"]
  );
  fs.rmSync(dir, { recursive: true });
});
