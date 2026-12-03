import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { build } from "esbuild";
import { androidVersion, bundleOptions } from "../scripts/bundle.mjs";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const fixtures = path.join(here, "..", "..", "core", "test", "fixtures");
const core = require("@tizenshelf/core");

// A fake sdbd: shell answers "TESTDUID123", sync accepts a push; counts the sessions the host closed
// with CLSE before its socket went away.
function fakeSdbd() {
  const seen = { closed: 0 };
  const code = (name) => Buffer.from(name).readUInt32LE(0);
  const packet = (cmd, a0, a1, data = Buffer.alloc(0)) => {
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
  };
  const server = net.createServer((socket) => {
    let pending = Buffer.alloc(0);
    let service = "";
    socket.on("error", () => {});
    socket.on("data", (chunk) => {
      pending = Buffer.concat([pending, chunk]);
      while (pending.length >= 24 && pending.length >= 24 + pending.readUInt32LE(12)) {
        const cmd = pending.readUInt32LE(0);
        const body = pending.subarray(24, 24 + pending.readUInt32LE(12));
        pending = pending.subarray(24 + pending.readUInt32LE(12));
        if (cmd === code("CNXN"))
          socket.write(packet(code("CNXN"), 0x01000000, 4096, Buffer.from("device::\0")));
        else if (cmd === code("OPEN")) {
          service = body.toString();
          socket.write(packet(code("OKAY"), 77, 1));
          if (service.startsWith("shell:")) {
            socket.write(packet(code("WRTE"), 77, 1, Buffer.from("TESTDUID123\n")));
            socket.write(packet(code("CLSE"), 77, 1));
          }
        } else if (cmd === code("WRTE")) {
          socket.write(packet(code("OKAY"), 77, 1));
          if (body.toString("ascii", 0, 4) === "DONE") {
            const ok = Buffer.alloc(8);
            ok.write("OKAY", 0, "ascii");
            socket.write(packet(code("WRTE"), 77, 1, ok));
          }
        } else if (cmd === code("CLSE")) {
          seen.closed += 1;
          socket.end(packet(code("CLSE"), 77, 1));
        }
      }
    });
  });
  server.seen = seen;
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

test("the core runs in a context without Node's modules and gives the same results", async () => {
  const dir = fs.mkdtempSync(
    path.join(fs.realpathSync(process.env.TMPDIR ?? "/tmp"), "os-android-")
  );
  const out = path.join(dir, "harness.js");
  const options = bundleOptions(path.join(here, "harness.ts"), out);
  options.plugins = [
    {
      name: "fake-plugin",
      setup(builder) {
        builder.onResolve({ filter: /\/tcp$/ }, () => ({ path: path.join(here, "fake-tcp.ts") }));
      }
    }
  ];
  await build(options);

  const { password } = JSON.parse(fs.readFileSync(path.join(fixtures, "identities.json"), "utf8"));
  const p12 = {
    author: fs.readFileSync(path.join(fixtures, "author-forge.p12")).toString("base64"),
    distributor: fs.readFileSync(path.join(fixtures, "distributor-forge.p12")).toString("base64"),
    password
  };
  const widget = fs.readFileSync(path.join(fixtures, "signer", "unsigned-widget.bin"));
  const sdbd = await fakeSdbd();

  const sockets = new Map();
  const handlers = {};
  let next = 1;
  const bridge = {
    connect(host, port) {
      const id = next++;
      const socket = net.connect({ host: "127.0.0.1", port });
      sockets.set(id, socket);
      socket.on("data", (data) => handlers.data?.({ id, data: data.toString("base64") }));
      socket.on("close", () => handlers.close?.({ id }));
      socket.on("error", (error) =>
        handlers.error?.({ id, code: error.code, message: error.message })
      );
      return id;
    },
    // Like the plugin: a write reaches the socket later, on its own thread, and close drops what has
    // not gone out yet; end waits for the writes.
    write: (id, data) =>
      new Promise((resolve) =>
        setTimeout(() => {
          if (!sockets.get(id).destroyed) sockets.get(id).write(Buffer.from(data, "base64"));
          resolve();
        }, 5)
      ),
    end: (id) => sockets.get(id).end(),
    close: (id) => sockets.get(id).destroy(),
    on: (event, handler) => (handlers[event] = handler)
  };
  const result = await new Promise((resolve, reject) => {
    // Only what a WebView has: no require, no process, no Buffer; timers and WebCrypto.
    const context = vm.createContext({
      input: { p12, widget: widget.toString("base64"), port: sdbd.address().port },
      bridge,
      done: (value) => resolve(JSON.parse(JSON.stringify(value))),
      fail: (message) => reject(new Error(message)),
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
      localStorage: { getItem: () => null, setItem: () => {} }
    });
    vm.runInContext(fs.readFileSync(out, "utf8"), context);
  });
  sdbd.close();

  // The same inputs through Node's own modules.
  const author = core.readPkcs12(Buffer.from(p12.author, "base64"), password);
  const distributor = core.readPkcs12(Buffer.from(p12.distributor, "base64"), password);
  const signed = core.signWgt(widget, { author, distributor });
  const entry = (name) => {
    const found = core.zip.readZip(signed).find((candidate) => candidate.name === name);
    return core.zip.inflateEntry(found).toString("utf8");
  };
  assert.equal(result.keyPem, author.keyPem);
  assert.deepEqual(
    result.chain,
    author.chain.map((der) => der.toString("base64"))
  );
  assert.equal(result.authorSignature, entry("author-signature.xml"));
  assert.equal(result.distributorSignature, entry("signature1.xml"));
  assert.equal(result.hash, "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  assert.equal(result.opened, "sealed in the page");
  assert.equal(result.duid, "TESTDUID123\n");
  assert.equal(result.pushed.at(-1), 300);
  // Both sessions ended the way sdbd expects, not with a reset it may still be holding.
  assert.equal(sdbd.seen.closed, 2);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("the APK carries the release's version", () => {
  assert.deepEqual(androidVersion({ TIZENSHELF_VERSION: "v0.1.0" }), { name: "0.1.0", code: 100 });
  assert.deepEqual(androidVersion({ TIZENSHELF_VERSION: "v1.2.3" }), {
    name: "1.2.3",
    code: 10203
  });
  assert.throws(() => androidVersion({ TIZENSHELF_VERSION: "v0.100.0" }), /below 100/);
});
