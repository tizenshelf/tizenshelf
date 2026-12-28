// The server of the second handoff exchange (docs/handoff.md) against the recorded exchange. The phone's
// server (HandoffExchangeTest.kt) and the desktop's (tcp.rs) are tested against the same file.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { httpCall as call } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const { serveExchange } = require("../build/engine/exchange-server.js");
const recorded = JSON.parse(
  readFileSync(new URL("../../core/test/fixtures/handoff-exchange.json", import.meta.url), "utf8")
);

const serve = (options = {}) =>
  serveExchange({
    host: "127.0.0.1",
    tvIp: "127.0.0.1",
    serveId: recorded.serveId,
    pub: recorded.installer.public,
    ackWaitMs: 10000,
    ...options
  });

for (const { name, steps } of recorded.cases) {
  test("the server answers as recorded: " + name, async () => {
    const server = await serve();
    const base = "http://127.0.0.1:" + String(server.port);
    for (const step of steps) {
      const answered = step.request && call(base + step.request.path, step.request);
      if (step.event?.type === "asked")
        assert.deepEqual({ type: "asked", ...(await server.asked) }, step.event);
      if (step.answer) await server.answer(step.answer);
      if (answered) assert.deepEqual(await answered, step.response);
      const { shown, told, acked, contested } = server;
      const heard = { shown, told, acked, contested };
      if (step.event?.type in heard) await heard[step.event.type];
    }
    const fetched = steps.some((step) => step.event?.type === "fetched");
    assert.equal(await server.close(), fetched, "whether the certificate left");
  });
}

test("another address, and a fetch without an acknowledgement, contest the exchange", async () => {
  const elsewhere = await serve({ tvIp: "192.0.2.9" });
  const url = "http://127.0.0.1:" + String(elsewhere.port) + "/handoff/" + recorded.serveId;
  assert.equal((await call(url, { method: "GET" })).status, 403);
  await elsewhere.contested;
  await elsewhere.close();

  const silent = await serve({ ackWaitMs: 10 });
  await silent.answer({ status: 200, body: "sealed", ack: recorded.ack });
  await call("http://127.0.0.1:" + String(silent.port) + "/handoff/" + recorded.serveId, {
    method: "GET"
  });
  await silent.contested;
  await silent.close();
});
