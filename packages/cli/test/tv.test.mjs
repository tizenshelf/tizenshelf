import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import test from "node:test";
import { connectTv, defaultSend, tvAddress } from "../dist/tv.js";
import { fakeTv } from "./fake-tv.mjs";

const quiet = () => {};

test("a kept connection still says this computer's address", async () => {
  const server = createServer((_request, response) => response.end("{}")).listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const url = `http://127.0.0.1:${server.address().port}/`;
    assert.equal((await defaultSend("GET", url)).from, "127.0.0.1");
    assert.equal((await defaultSend("GET", url)).from, "127.0.0.1");
  } finally {
    server.close();
  }
});

test("the TV asks once; after that its yes is remembered", async () => {
  const tv = await fakeTv();
  try {
    const lines = [];
    const first = await connectTv({ tv: tv.address }, (line) => lines.push(line), tv.deps);
    assert.equal(first.from, "127.0.0.1");
    assert.match(lines[0], /if it shows K7QF/);
    await connectTv({ tv: tv.address }, quiet, tv.deps);
    assert.equal(tv.bodies("POST /computer").length, 1);
    assert.equal(statSync(tv.deps.secretsFile).mode & 0o777, 0o600);
    // forgotten on the TV: asked again
    tv.known.clear();
    await connectTv({ tv: tv.address, code: "K7QF" }, quiet, tv.deps);
    assert.equal(tv.bodies("POST /computer").at(-1).code, "K7QF");
    assert.equal(Object.keys(JSON.parse(readFileSync(tv.deps.secretsFile))).length, 1);
  } finally {
    tv.close();
  }
});

test("a no, no answer, a wrong code and Testing off are told apart", async () => {
  for (const [change, code, message] of [
    [{ answers: [{ state: "refused" }] }, undefined, /said no/],
    [{ answers: [{ state: "gone" }] }, undefined, /Nobody answered/],
    [{}, "NOPE", /does not know that code/],
    [{ testing: false }, undefined, /Testing is off/]
  ]) {
    const tv = await fakeTv(change);
    try {
      await assert.rejects(connectTv({ tv: tv.address, code }, quiet, tv.deps), message);
    } finally {
      tv.close();
    }
  }
});

test("without --tv the one TV with an open store is found", async () => {
  const tv = await fakeTv();
  const real = ["192.0.2.7"];
  const deps = {
    ...tv.deps,
    addresses: () => ["192.0.2.5", "192.0.2.6", "192.0.2.7", "192.0.2.8"],
    send: (method, url, options) => {
      const ip = new URL(url).hostname;
      // a machine that is off, and one with another program on the port
      if (ip === "192.0.2.6") return Promise.resolve({ status: 200, body: {}, from: "" });
      if (!real.includes(ip)) return Promise.reject(new Error("no answer"));
      return defaultSend(method, url.replace(/192\.0\.2\.\d:2792/, tv.address), options);
    }
  };
  try {
    assert.equal((await connectTv({}, quiet, deps)).address, "192.0.2.7:2792");
    real.push("192.0.2.8");
    await assert.rejects(connectTv({}, quiet, deps), /192\.0\.2\.7:2792, 192\.0\.2\.8:2792/);
    real.length = 0;
    await assert.rejects(connectTv({}, quiet, deps), /No TV with the store open/);
  } finally {
    tv.close();
  }
});

test("--tv takes the address with or without port and phone path", () => {
  assert.equal(tvAddress("192.0.2.7"), "192.0.2.7:2792");
  assert.equal(tvAddress("http://192.0.2.7:2792/381504/"), "192.0.2.7:2792");
  assert.throws(() => tvAddress("tv.example/x"), /--tv needs/);
});
