// The helper service's entry points as Tizen calls them: the real port, the plan built into
// the package (none here) and the real sdb, which a missing plan never reaches.
import assert from "node:assert/strict";
import http from "node:http";
import { createRequire } from "node:module";
import net from "node:net";
import test from "node:test";

const require = createRequire(import.meta.url);
const helper = require("../build/helper/service.js");

const portFree = (port) =>
  new Promise((resolve) => {
    const probe = net.createServer();
    probe.once("error", () => resolve(false));
    probe.listen(port, "127.0.0.1", () => probe.close(() => resolve(true)));
  });

const get = (path) =>
  new Promise((resolve, reject) =>
    http
      .get({ host: "127.0.0.1", port: helper.HELPER_PORT, path, agent: false }, (response) => {
        let body = "";
        response.on("data", (chunk) => (body += chunk));
        response.on("end", () => resolve({ status: response.statusCode, body: JSON.parse(body) }));
      })
      .on("error", reject)
  );

async function stateOnceListening() {
  for (let i = 0; i < 200; i += 1) {
    try {
      return await get("/state");
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }
  throw new Error("the helper never answered on its port");
}

test("the helper answers on its own port, a second start or launch reruns the plan, and exit frees the port", async (t) => {
  if (!(await portFree(helper.HELPER_PORT))) return t.skip("port 2791 is taken on this machine");
  helper.onStop();
  helper.onStart();
  t.after(() => helper.onExit());
  const first = await stateOnceListening();
  assert.equal(first.status, 200);
  assert.deepEqual(first.body, {
    returnValue: true,
    step: "failed",
    version: null,
    errorCode: "PLAN_MISSING"
  });
  helper.onStart();
  assert.equal((await get("/state")).body.errorCode, "PLAN_MISSING");
  // Launched again while it runs: Tizen calls onRequest, and the plan is read again too.
  helper.onRequest();
  assert.equal((await get("/state")).body.errorCode, "PLAN_MISSING");
  helper.onExit();
  await assert.rejects(get("/state"), { code: "ECONNREFUSED" });
});
