// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { SERVICE_URL, listenFree, routeService } from "../scripts/service-route.mjs";

test("two checks side by side get two ports", async () => {
  const a = createServer();
  const b = createServer();
  try {
    const [pa, pb] = await Promise.all([listenFree(a), listenFree(b)]);
    assert.notEqual(pa, 2790);
    assert.notEqual(pa, pb);
  } finally {
    a.close();
    b.close();
  }
});

test("the page's service address goes to the check's port", async () => {
  let pattern = null;
  let handler = null;
  await routeService({ route: async (p, h) => ((pattern = p), (handler = h)) }, 40123);
  assert.equal(pattern, SERVICE_URL);
  assert.ok(SERVICE_URL.test("http://127.0.0.1:2790/state"));
  assert.ok(!SERVICE_URL.test("http://127.0.0.1:27900/state"));
  let sent = null;
  handler({
    request: () => ({ url: () => "http://localhost:2790/events?r=1" }),
    continue: (o) => (sent = o.url)
  });
  assert.equal(sent, "http://127.0.0.1:40123/events?r=1");
});
