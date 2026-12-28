// SPDX-License-Identifier: GPL-3.0-only
// The TV's remote control against a WebSocket server that answers as the TV did on 2026-12-17.
import assert from "node:assert/strict";
import net from "node:net";
import { createRequire } from "node:module";
import test from "node:test";
import { startServer } from "./ws-server.mjs";

const require = createRequire(import.meta.url);
const { addressKeys, sendKeys, developerModeKeys, saysInFront } = require("../dist/tv-remote.js");

/** A TV that answers the connection with `first` and keeps the keys it gets. */
async function fakeTv(first) {
  const tv = { keys: [], requests: [], sawUnmasked: false };
  // The keys are all in once the close frame, which follows them, has come.
  tv.closed = new Promise((resolve) => (tv.onClose = resolve));
  tv.server = await startServer({
    onConnection: (connection) => {
      tv.requests.push(new URL(connection.request.url, "http://tv"));
      connection.on("message", (text) => {
        tv.keys.push(JSON.parse(text).params.DataOfCmd);
        tv.sawUnmasked ||= connection.sawUnmasked;
      });
      connection.on("close", tv.onClose);
      if (first) connection.send(JSON.stringify(first));
    }
  });
  return tv;
}

/** The sockets the app would open: both ports lead to `port`, or `refused` ports to nothing. */
const to =
  (port, refused = []) =>
  (host, wanted) =>
    net.connect({ host, port: refused.includes(wanted) ? 1 : port });

test("a TV that knows the token takes the keys in order, masked", async () => {
  const tv = await fakeTv({ event: "ms.channel.connect", data: { token: "11223344" } });
  const token = await sendKeys(
    to(tv.server.port),
    "127.0.0.1",
    "11223344",
    developerModeKeys(2018),
    {
      gapMs: 0
    }
  );
  assert.equal(token, "11223344");
  await tv.closed;
  assert.deepEqual(tv.keys, ["KEY_1", "KEY_2", "KEY_3", "KEY_4", "KEY_5"]);
  assert.equal(tv.sawUnmasked, false);
  const request = tv.requests[0];
  assert.equal(request.pathname, "/api/v2/channels/samsung.remote.control");
  assert.equal(
    Buffer.from(request.searchParams.get("name"), "base64").toString(),
    "TizenShelf Installer"
  );
  assert.equal(request.searchParams.get("token"), "11223344");
  await tv.server.close();
});

test("the first connection gives the token the TV hands out once the person allowed it", async () => {
  const tv = await fakeTv({ event: "ms.channel.connect", data: { id: "x", token: 55667788 } });
  const token = await sendKeys(to(tv.server.port), "127.0.0.1", null, ["KEY_LEFT"], { gapMs: 0 });
  assert.equal(token, "55667788");
  await tv.closed;
  assert.equal(tv.requests[0].searchParams.has("token"), false);
  assert.deepEqual(tv.keys, ["KEY_LEFT"]);
  await tv.server.close();
});

test("it says when the TV asks the person, and when the keys go", async () => {
  const known = await fakeTv({ event: "ms.channel.connect", data: { token: "11223344" } });
  const steps = [];
  await sendKeys(to(known.server.port), "127.0.0.1", "11223344", ["KEY_1"], {
    gapMs: 0,
    onStep: (step) => steps.push(step)
  });
  assert.deepEqual(steps, ["sending"]);
  await known.server.close();

  const asks = await fakeTv(null);
  const asked = [];
  await assert.rejects(
    sendKeys(to(asks.server.port), "127.0.0.1", null, ["KEY_1"], {
      allowMs: 1500,
      onStep: (step) => asked.push(step)
    }),
    { code: "REMOTE_DENIED" }
  );
  assert.deepEqual(asked, ["allow"]);
  await asks.server.close();
});

test("a person who does not allow it in time is REMOTE_DENIED, and no key goes", async () => {
  for (const first of [
    { event: "ms.channel.timeOut" },
    { event: "ms.channel.unauthorized" },
    null
  ]) {
    const tv = await fakeTv(first);
    await assert.rejects(
      sendKeys(to(tv.server.port), "127.0.0.1", null, ["KEY_1"], { gapMs: 0, allowMs: 200 }),
      { code: "REMOTE_DENIED" }
    );
    assert.deepEqual(tv.keys, []);
    await tv.server.close();
  }
});

test("a TV that refuses the TLS port is tried on the plain one, without a token", async () => {
  const tv = await fakeTv({ event: "ms.channel.connect", data: {} });
  const token = await sendKeys(to(tv.server.port, [8002]), "127.0.0.1", "11223344", ["KEY_1"], {
    gapMs: 0
  });
  assert.equal(token, "11223344");
  await tv.closed;
  assert.equal(tv.requests[0].searchParams.has("token"), false);
  assert.deepEqual(tv.keys, ["KEY_1"]);
  await tv.server.close();
});

test("what is asked before the keys gets the token, and stops them all by rejecting", async () => {
  const tv = await fakeTv({ event: "ms.channel.connect", data: { token: "55667788" } });
  const given = [];
  const elsewhere = Object.assign(new Error("another app"), { code: "ELSEWHERE" });
  await assert.rejects(
    sendKeys(to(tv.server.port), "127.0.0.1", "11223344", ["KEY_1"], {
      gapMs: 0,
      before: (token) => (given.push(token), Promise.reject(elsewhere))
    }),
    { code: "ELSEWHERE" }
  );
  assert.deepEqual(given, ["55667788"]);
  await tv.closed;
  assert.deepEqual(tv.keys, []);
  await tv.server.close();
});

test("only an answer about the app itself says whether it is in front", () => {
  const says = (value) => saysInFront(JSON.stringify(value), "org.volt.apps");
  assert.equal(says({ id: "org.volt.apps", visible: true }), true);
  assert.equal(says({ id: "org.volt.apps", visible: false }), false);
  assert.equal(says({ id: "org.volt.apps" }), null);
  assert.equal(says({ id: "TizenShelf.App", visible: true }), null);
  assert.equal(says(null), null);
  assert.equal(saysInFront("Not Found", "org.volt.apps"), null);
});

test("a connection cut before the last key is REMOTE_CLOSED, not keys sent", async () => {
  const keys = [];
  const server = await startServer({
    onConnection: (connection) => {
      connection.on("message", (text) => {
        keys.push(JSON.parse(text).params.DataOfCmd);
        connection.destroy();
      });
      connection.send(JSON.stringify({ event: "ms.channel.connect", data: {} }));
    }
  });
  const sent = sendKeys(to(server.port), "127.0.0.1", "11223344", developerModeKeys(2018), {
    gapMs: 50
  });
  await assert.rejects(sent, { code: "REMOTE_CLOSED" }).finally(() => server.close());
  assert.deepEqual(keys, ["KEY_1"]);
});

test("a TV that answers on neither port gives the first port's failure", async () => {
  await assert.rejects(sendKeys(to(1, [8002, 8001]), "127.0.0.1", null, ["KEY_1"], { gapMs: 0 }), {
    code: "WS_CONNECT"
  });
});

test("an address is typed from any focus into the first box on, and nothing after it", () => {
  assert.deepEqual(
    addressKeys("192.0.2.18").join(" "),
    "KEY_UP KEY_UP KEY_ENTER KEY_DOWN KEY_LEFT KEY_LEFT KEY_LEFT KEY_LEFT " +
      "KEY_1 KEY_9 KEY_2 KEY_RIGHT KEY_0 KEY_RIGHT KEY_2 KEY_RIGHT KEY_1 KEY_8"
  );
  for (const bad of ["127.0.0", "1.2.3.256", "a.b.c.d", "1.2.3.4.5", ""]) {
    assert.throws(() => addressKeys(bad), { code: "REMOTE_ADDRESS" }, bad);
  }
});

test("TVs of 2018 and 2019 get no Enter after the digits: their dialog opens on OK", () => {
  assert.equal(developerModeKeys(2018).join(" "), "KEY_1 KEY_2 KEY_3 KEY_4 KEY_5");
  assert.equal(developerModeKeys(2019).at(-1), "KEY_5");
  for (const year of [2017, 2023, null]) assert.equal(developerModeKeys(year).at(-1), "KEY_ENTER");
});
