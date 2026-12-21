import assert from "node:assert/strict";
import dgram from "node:dgram";
import { EventEmitter } from "node:events";
import { createRequire } from "node:module";
import http from "node:http";
import os from "node:os";
import test from "node:test";

const require = createRequire(import.meta.url);
const {
  discoverTvs,
  lanPrefixes,
  parseStoreOnTv,
  parseTv,
  subnetPrefix
} = require("../dist/tv-discovery.js");

const answer = (device) => JSON.stringify({ device });
const TV = {
  name: "Living%20room",
  modelName: "QE55QN90C",
  developerMode: "1",
  developerIP: "192.0.2.50"
};

test("reads the device fields of a Samsung TV", () => {
  assert.deepEqual(parseTv("192.0.2.9", answer(TV)), {
    ip: "192.0.2.9",
    name: "Living room",
    model: "QE55QN90C",
    developerMode: true,
    developerIp: "192.0.2.50"
  });
  const off = parseTv("192.0.2.9", answer({ modelName: "X", developerMode: "0", developerIP: "" }));
  assert.equal(off.developerMode, false);
  assert.equal(off.developerIp, null);
  assert.equal(off.name, "X");
  assert.equal(parseTv("192.0.2.9", answer({ ...TV, model: "18_KANTM2_UHD" })).year, 2018);
  assert.equal(parseTv("192.0.2.9", answer({ ...TV, model: "<b>" })).year, undefined);
});

test("something that is not a Samsung TV is not a TV", () => {
  for (const text of ["", "<html>", "{}", '{"device":{}}', "null", '{"device":"x"}']) {
    assert.equal(parseTv("192.0.2.9", text), null);
  }
});

test("finds the TVs of the subnet, ordered, with a probe that fails now and then", async () => {
  const asked = [];
  const tvs = await discoverTvs({
    subnet: "192.0.2.0/24",
    ssdp: () => Promise.resolve([]),
    fetchText: (url) => {
      asked.push(url);
      if (url.startsWith("http://192.0.2.20:")) return Promise.resolve(answer(TV));
      if (url.startsWith("http://192.0.2.7:")) return Promise.resolve(answer({ ...TV, name: "B" }));
      if (url.startsWith("http://192.0.2.9:")) return Promise.reject(new Error("boom"));
      return Promise.resolve(null);
    }
  });
  assert.deepEqual(
    tvs.map((tv) => tv.ip),
    ["192.0.2.7", "192.0.2.20"]
  );
  assert.equal(asked.length, 254);
  assert.equal(asked[0], "http://192.0.2.1:8001/api/v2/");
});

test("SSDP finds a TV outside the subnet and a TV is listed once", async () => {
  const tvs = await discoverTvs({
    subnet: "192.0.2",
    ssdp: () => Promise.resolve(["198.51.100.4", "192.0.2.20"]),
    fetchText: (url) =>
      Promise.resolve(/198\.51\.100\.4|192\.0\.2\.20:/.test(url) ? answer(TV) : null)
  });
  assert.deepEqual(
    tvs.map((tv) => tv.ip),
    ["192.0.2.20", "198.51.100.4"]
  );
});

test("a failing SSDP search still leaves the probe", async () => {
  const tvs = await discoverTvs({
    subnet: "192.0.2",
    ssdp: () => Promise.reject(new Error("no multicast")),
    fetchText: (url) => Promise.resolve(url.includes("192.0.2.3:") ? answer(TV) : null)
  });
  assert.equal(tvs.length, 1);
});

test("probes over real HTTP", async () => {
  const server = http.createServer((request, response) => {
    if (request.url !== "/api/v2/") {
      response.statusCode = 404;
      response.end();
      return;
    }
    response.end(answer(TV));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const tvs = await discoverTvs({
    subnet: "127.0.0",
    port: server.address().port,
    timeoutMs: 5000,
    ssdp: () => Promise.resolve([])
  });
  server.close();
  assert.equal(tvs[0].ip, "127.0.0.1");
  assert.equal(tvs[0].model, "QE55QN90C");
});

test("subnet spellings", () => {
  assert.equal(subnetPrefix("192.0.2.0/24"), "192.0.2");
  assert.equal(subnetPrefix("192.0.2"), "192.0.2");
  assert.equal(subnetPrefix("192.0.2.77"), "192.0.2");
  assert.equal(subnetPrefix("nonsense"), null);
  assert.equal(subnetPrefix(""), null);
});

test("every LAN interface is scanned, not just the first one found", async () => {
  const interfaces = {
    lo: [{ family: "IPv4", internal: true, address: "127.0.0.1" }],
    docker0: [{ family: "IPv4", internal: false, address: "198.51.100.1" }],
    // An adapter the system lists without addresses.
    tun0: undefined,
    eth0: [
      { family: "IPv6", internal: false, address: "fe80::1" },
      { family: "IPv4", internal: false, address: "192.0.2.18" }
    ]
  };
  assert.deepEqual(lanPrefixes(interfaces), ["198.51.100", "192.0.2"]);
  const asked = new Set();
  await discoverTvs({
    interfaces,
    ssdp: () => Promise.resolve([]),
    fetchText: (url) => (
      asked.add(new URL(url).hostname.split(".").slice(0, 3).join(".")),
      Promise.resolve(null)
    )
  });
  assert.deepEqual([...asked].sort(), ["192.0.2", "198.51.100"]);
});

test("a name with a stray percent sign is kept as it is", () => {
  assert.equal(parseTv("192.0.2.9", answer({ ...TV, name: "100% TV" })).name, "100% TV");
});

test("over HTTP, a non-200 answer, an oversize body, a cut or endless answer and silence are no TV", async () => {
  let mode;
  const server = http.createServer((request, response) => {
    if (mode === "status") {
      response.statusCode = 503;
      response.end(answer(TV));
    } else if (mode === "big") {
      response.end(answer({ ...TV, padding: "x".repeat(70 * 1024) }));
    } else if (mode === "cut") {
      response.writeHead(200, { "content-length": "1000" });
      response.write('{"device":');
      setTimeout(() => response.socket.destroy(), 20);
    } else if (mode === "endless") {
      const drip = setInterval(() => response.write(" "), 50);
      response.on("close", () => clearInterval(drip));
    }
    // "silent": no answer at all.
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  for (mode of ["status", "big", "cut", "endless", "silent"]) {
    const tvs = await discoverTvs({
      subnet: "127.0.0",
      port: server.address().port,
      timeoutMs: 300,
      ssdp: () => Promise.resolve([])
    });
    assert.deepEqual(tvs, [], mode);
  }
  server.closeAllConnections?.();
  server.close();
});

// A stand-in UDP socket: records what is sent and plays the network with `answer`.
function fakeUdp(t, answer) {
  const sent = [];
  t.mock.method(dgram, "createSocket", (type) => {
    const socket = new EventEmitter();
    socket.type = type;
    socket.close = () => {
      throw new Error("Not running");
    };
    socket.send = (message, port, address, callback) => {
      sent.push({ message: String(message), port, address });
      answer(socket, callback);
    };
    return socket;
  });
  return sent;
}

test("SSDP searches for Samsung TVs by multicast and probes each one that answers", async (t) => {
  const sent = fakeUdp(t, (socket, callback) => {
    callback(null);
    socket.emit("message", Buffer.from("HTTP/1.1 200 OK"), { address: "127.0.0.1" });
    socket.emit("message", Buffer.from("HTTP/1.1 200 OK"), { address: "127.0.0.1" });
  });
  const server = http.createServer((request, response) => response.end(answer(TV)));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const tvs = await discoverTvs({ interfaces: {}, port: server.address().port, timeoutMs: 100 });
  server.close();
  assert.deepEqual(
    tvs.map((tv) => tv.ip),
    ["127.0.0.1"]
  );
  assert.equal(sent.length, 1);
  assert.equal(sent[0].address, "239.255.255.250");
  assert.equal(sent[0].port, 1900);
  assert.match(sent[0].message, /^M-SEARCH \* HTTP\/1\.1\r\n/);
  assert.match(sent[0].message, /ST: urn:samsung\.com:device:RemoteControlReceiver:1\r\n/);
});

test("without options this computer's LAN is scanned; SSDP that fails gives no addresses", async (t) => {
  const interfaces = t.mock.method(os, "networkInterfaces", () => ({}));
  fakeUdp(t, (_socket, callback) => callback(new Error("ENETUNREACH")));
  assert.deepEqual(await discoverTvs(), []);
  assert.equal(interfaces.mock.callCount(), 1);
  t.mock.restoreAll();
  t.mock.method(os, "networkInterfaces", () => ({}));
  fakeUdp(t, (socket) => socket.emit("error", new Error("EADDRINUSE")));
  assert.deepEqual(await discoverTvs({ timeoutMs: 5000 }), []);
});

test("the TV's answer about TizenShelf is read strictly", () => {
  const said = { id: "TizenShelf.App", name: "TizenShelf", version: "0.11.0" };
  const read = (change) => parseStoreOnTv(JSON.stringify({ ...said, ...change }));
  assert.deepEqual(read({ running: false, visible: true }), {
    version: "0.11.0",
    running: false,
    visible: true
  });
  assert.deepEqual(read({ visible: "yes" }), { version: "0.11.0", running: null, visible: null });
  for (const change of [
    { id: "Other.App" },
    { version: undefined },
    { version: 11 },
    { version: "0.11" },
    { version: "0.11.0<b>" },
    { version: "0.11.0\n" },
    { version: "1".repeat(9) + ".0.0" }
  ]) {
    assert.equal(read(change), null, JSON.stringify(change));
  }
  for (const text of ["", "null", "[]", '{"code":404,"message":"Not found error."}']) {
    assert.equal(parseStoreOnTv(text), null, text);
  }
});

test("parseTv keeps the TV's id and Wi-Fi address, and drops what is not one", () => {
  const ok = parseTv(
    "192.0.2.9",
    answer({ modelName: "X", id: "uuid:0a1b2c3d-1111", wifiMac: "AA:BB:CC:DD:EE:0F" })
  );
  assert.equal(ok.id, "uuid:0a1b2c3d-1111");
  assert.equal(ok.wifiMac, "aa:bb:cc:dd:ee:0f");
  const top = parseTv(
    "192.0.2.9",
    JSON.stringify({ id: "uuid:top-level-1", device: { modelName: "X" } })
  );
  assert.equal(top.id, "uuid:top-level-1");
  const bad = parseTv(
    "192.0.2.9",
    answer({ modelName: "X", id: "<img src=x onerror=1>", wifiMac: "x".repeat(500) })
  );
  assert.equal(bad.id, undefined);
  assert.equal(bad.wifiMac, undefined);
  assert.equal(parseTv("192.0.2.9", answer({ modelName: "X", id: "a".repeat(65) })).id, undefined);
});
