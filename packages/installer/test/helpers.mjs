import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { serveHandoff } = require("../build/engine/handoff-server.js");
const { serveExchange } = require("../build/engine/exchange-server.js");
const { exchangeSecrets } = require("@tizenshelf/core/dist/handoff-exchange.js");

export const TV = {
  ip: "192.0.2.9",
  name: "Living room TV",
  model: "QE55QN90C",
  developerMode: true,
  developerIp: null
};

export function tempDir(prefix = "tizenshelf installer è ") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  process.on("exit", () => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** One HTTP request: its status and its body as text. */
export function httpCall(url, { method = "GET", body } = {}) {
  return new Promise((resolve, reject) => {
    const request = http.request(url, { method, agent: false }, (response) => {
      let text = "";
      response.on("data", (chunk) => (text += chunk));
      response.on("end", () => resolve({ status: response.statusCode, body: text }));
    });
    request.on("error", reject);
    request.end(body);
  });
}

/**
 * The store's side of the second exchange (docs/handoff.md), from the descriptor to its acknowledgement.
 * `has`: the certificate that it says it has. `ack`: what it answers instead of the right MAC (null:
 * nothing). `twice`: it reads the certificate again instead. `shows`: its page shows the number.
 * `wire` gets all that crosses the network.
 */
export function storeThatAsks({ has = "", ack, twice = false, wire = [], shows = true } = {}) {
  return async (descriptor) => {
    const own = crypto.createECDH("prime256v1");
    const pub = own.generateKeys();
    const send = async (url, method, value) => {
      const body = value && JSON.stringify(value);
      const answer = await httpCall(url, { method, body });
      wire.push(method + " " + url, body ?? "", answer.body);
      return answer;
    };
    const first = await send(descriptor.url, "POST", { pub: pub.toString("hex"), has });
    const theirs = Buffer.from(JSON.parse(first.body).pub, "hex");
    assert.equal(crypto.createHash("sha256").update(theirs).digest("hex"), descriptor.commit);
    const { seal, number } = exchangeSecrets(
      descriptor.serveId,
      own.computeSecret(theirs),
      theirs,
      pub
    );
    let answer = await send(descriptor.url, "GET");
    if (answer.status === 202 && shows) await send(descriptor.url + "/shown", "POST");
    try {
      while (answer.status === 202) answer = await send(descriptor.url, "GET");
    } catch {
      return "gone";
    }
    if (answer.status !== 200) return { status: answer.status, given: null, number, seal };
    const box = JSON.parse(answer.body);
    const open = crypto.createDecipheriv("aes-256-gcm", seal, Buffer.from(box.iv, "base64"));
    open.setAuthTag(Buffer.from(box.tag, "base64"));
    const given = JSON.parse(open.update(box.data, "base64", "utf8") + open.final("utf8"));
    if (twice) await send(descriptor.url, "GET");
    else if (ack !== null) {
      const mac = crypto
        .createHmac("sha256", seal)
        .update("ack" + descriptor.serveId)
        .digest("hex");
      await send(descriptor.url + "/ack", "POST", { mac: ack ?? mac });
    }
    return { status: 200, given, number, seal };
  };
}

/**
 * What the native host of an app does for the second exchange, with the Node server behind it on this
 * computer: `serve`, `answer` and `stop` as the Tcp plugin has them, its events given to `send`, and
 * `take(descriptor)`, a store that asks it.
 */
export function exchangeHost(send) {
  let server = null;
  return {
    serve: async (options) => {
      server = await serveExchange({
        ...options,
        host: "127.0.0.1",
        tvIp: "127.0.0.1",
        pub: options.public
      });
      void server.asked.then((question) => send("asked", { id: 1, ...question }));
      for (const event of ["shown", "acked", "contested", "told"])
        void server[event].then(() => send(event, { id: 1 }));
      return { id: 1, port: server.port };
    },
    answer: ({ status, body, ack }) => server.answer({ status, body, ack }),
    stop: () => server.close(),
    take: (descriptor) => {
      const { port, pathname } = new URL(descriptor.url);
      return storeThatAsks()({ ...descriptor, url: "http://127.0.0.1:" + port + pathname });
    }
  };
}

/** What a TizenShelf with a certificate answers to the ask for its certificate request. */
export function authorCsr() {
  const { authorCsrPem, buildAuthorCsr } = require("@tizenshelf/core/dist/samsung-cert");
  const key = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  return authorCsrPem(
    buildAuthorCsr({
      privateKeyPem: key.privateKey.export({ type: "pkcs8", format: "pem" }),
      publicKeyDer: key.publicKey.export({ type: "spki", format: "der" })
    })
  );
}

export function fakeDeps(overrides = {}) {
  return {
    dir: tempDir(),
    discover: () => Promise.resolve([TV]),
    probeTv: () => Promise.resolve(TV),
    askForStore: () => Promise.resolve(null),
    // As a Tizen 9 TV: it says of no app that it is in front.
    askForApp: (_ip, id) => Promise.resolve(JSON.stringify({ id, visible: false })),
    // No TizenShelf that answers.
    askReady: () => Promise.resolve(null),
    version: "0.11.0",
    sdbShell: () => Promise.resolve("TESTDUID123\n"),
    readWidget: () => Promise.resolve(Buffer.from("unsigned")),
    signWidget: (widget) => Promise.resolve(Buffer.concat([Buffer.from("signed:"), widget])),
    sdbPush: () => Promise.resolve(),
    packageCommand: () => Promise.resolve({ ok: true, code: null, line: "" }),
    generateKeyPair: () => Promise.resolve({ privateKeyPem: "KEY", publicKeyDer: Buffer.alloc(1) }),
    requestIdentity: () => Promise.reject(new Error("not expected")),
    serveHandoff,
    serveExchange,
    handoffWaitMs: 2000,
    handoffAckMs: 400,
    // A TizenShelf on the fake TV never answers the ask for its certificate request.
    csrWaitMs: 20,
    now: () => new Date("2026-12-01T10:00:00Z"),
    hostIpFor: () => "192.0.2.18",
    addresses: () => ["10.0.2.18"],
    pollMs: 0,
    sendKeys: () => Promise.reject(Object.assign(new Error("no TV"), { code: "WS_CONNECT" })),
    ...overrides
  };
}

const coreFixtures = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "core",
  "test",
  "fixtures"
);

export const fixturesDir = coreFixtures;

const { readPkcs12 } = require("@tizenshelf/core");
const { password } = JSON.parse(
  fs.readFileSync(path.join(coreFixtures, "identities.json"), "utf8")
);
const plainKey = (name) => {
  const key = readPkcs12(fs.readFileSync(path.join(coreFixtures, name)), password);
  return { key: key.keyPem, chain: key.chain.map((der) => der.toString("base64")) };
};

/** What Samsung's sign-in gives for TESTDUID123, as requestIdentity returns it. */
export const identityFile = {
  version: 1,
  duid: "TESTDUID123",
  email: "a@example.com",
  author: plainKey("author-forge.p12"),
  distributor: plainKey("distributor-forge.p12"),
  createdAt: "2026-12-01T10:00:00Z"
};

const sdbWord = (name) => Buffer.from(name).readUInt32LE(0);

function sdbPacket(cmd, arg0, arg1, data = Buffer.alloc(0)) {
  const header = Buffer.alloc(24);
  header.writeUInt32LE(cmd, 0);
  header.writeUInt32LE(arg0, 4);
  header.writeUInt32LE(arg1, 8);
  header.writeUInt32LE(data.length, 12);
  header.writeUInt32LE(
    data.reduce((sum, byte) => (sum + byte) >>> 0, 0),
    16
  );
  header.writeUInt32LE((cmd ^ 0xffffffff) >>> 0, 20);
  return Buffer.concat([header, data]);
}

/**
 * A fake sdbd on 127.0.0.1 that answers each shell command with `answer(command)` and closes.
 * `seen` lists the commands in order; `deps` routes the engine's sdb calls to it.
 */
export async function fakeSdbd(answer) {
  const net = await import("node:net");
  const { sdb } = require("@tizenshelf/core");
  const [CNXN, OPEN, WRTE, OKAY, CLSE] = ["CNXN", "OPEN", "WRTE", "OKAY", "CLSE"].map(sdbWord);
  const seen = [];
  const server = net.createServer((socket) => {
    let pending = Buffer.alloc(0);
    socket.on("error", () => {});
    socket.on("data", (data) => {
      pending = Buffer.concat([pending, data]);
      while (pending.length >= 24) {
        const length = pending.readUInt32LE(12);
        if (pending.length < 24 + length) return;
        const cmd = pending.readUInt32LE(0);
        const localId = pending.readUInt32LE(4);
        const body = pending.subarray(24, 24 + length);
        pending = pending.subarray(24 + length);
        if (cmd === CNXN) {
          socket.write(sdbPacket(CNXN, 0x01000000, 4096, Buffer.from("device::\0")));
        } else if (cmd === OPEN) {
          const command = body
            .toString("utf8")
            .replace(/^shell:/, "")
            .replace(/\0$/, "");
          seen.push(command);
          socket.write(sdbPacket(OKAY, 77, localId));
          socket.write(sdbPacket(WRTE, 77, localId, Buffer.from(answer(command))));
          socket.write(sdbPacket(CLSE, 77, localId));
        }
      }
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  process.on("exit", () => server.close());
  const port = server.address().port;
  const here = (options) => ({ ...options, host: "127.0.0.1", port });
  return {
    seen,
    close: () => server.close(),
    deps: {
      sdbShell: (command, options) => sdb.sdbShell(command, here(options)),
      packageCommand: (command, options) => sdb.packageCommand(command, here(options))
    }
  };
}

export const LISTED =
  "--------------app_tizen_id =TizenShelf.App-------------\napp_title = TizenShelf\n";
export const OTHERS = "--------------app_tizen_id =org.tizen.netflix-app-------------\n";
export const DONE = "spend time for pkgcmd is [812]ms\n";
export const REFUSED = "install failed[118, -11], reason: Author certificate not match\n";

// The TV of the fake sdbd: `tv.has` says whether TizenShelf is on it; `tv.install` answers vd_appinstall.
export async function atInstall(tv, overrides = {}) {
  const sdbd = await fakeSdbd((command) => {
    if (command === "0 getduid") return "TESTDUID123\n";
    if (command === "0 vd_applist") return "get app list...\n" + OTHERS + (tv.has ? LISTED : "");
    if (command.startsWith("0 vd_appuninstall")) {
      if (!tv.keeps) tv.has = false;
      return tv.uninstall ?? DONE;
    }
    // Where TizenShelf is on the TV, `tv.over` answers an install over it.
    if (command.startsWith("0 vd_appinstall"))
      return (tv.has ? tv.over : undefined) ?? tv.install ?? DONE;
    return "";
  });
  const pushed = [];
  const deps = fakeDeps({
    ...sdbd.deps,
    sdbPush: (data) => {
      pushed.push(data.length);
      return Promise.resolve();
    },
    requestIdentity: () => Promise.resolve(identityFile),
    allowHost: () => false,
    ...overrides
  });
  const { createEngine } = require("../build/engine/index.js");
  const engine = createEngine(deps);
  await engine.act({ type: "scan" });
  await engine.act({ type: "choose", ip: TV.ip });
  // A TizenShelf that only the TV's list names: what installing it again does, taken.
  if (tv.has) assert.equal(engine.state().step, "repair");
  await engine.act({ type: "set-up-again" });
  await engine.act({ type: "answer", text: '{"access_token":"t","userId":"u"}' });
  assert.equal(engine.state().step, "install");
  return { engine, sdbd, pushed, deps };
}
