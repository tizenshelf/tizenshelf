// SPDX-License-Identifier: GPL-3.0-only
// The DevTools protocol over a WebSocket, for the laptop-side TV tools (tv-smooth-record.mjs,
// tv-app-back-trace.mjs): nothing to install on the TV, no browser here. Connects to the store's
// page among the targets a DevTools address lists (`tv-store-check --look` prints it).

/** Connects to the store page behind `address`; returns send, evaluate, on (events) and close. */
export async function connectStore(address) {
  const base = address.replace(/\/+$/, "");
  const targets = await (await fetch(base + "/json")).json();
  const target = targets.find((t) => t.type === "page" && /index\.html/.test(t.url));
  if (!target) throw new Error("no store page among " + targets.map((t) => t.url).join(", "));
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((ok, fail) => {
    ws.onopen = ok;
    ws.onerror = fail;
  });
  let id = 0;
  const waiting = new Map();
  const listeners = new Map();
  ws.onmessage = (m) => {
    const msg = JSON.parse(String(m.data));
    if (msg.id && waiting.has(msg.id)) {
      const [ok, fail] = waiting.get(msg.id);
      waiting.delete(msg.id);
      if (msg.error) fail(new Error(msg.error.message));
      else ok(msg.result);
    } else if (msg.method) for (const f of listeners.get(msg.method) ?? []) f(msg.params);
  };
  const send = (method, params = {}) =>
    new Promise((ok, fail) => {
      id += 1;
      waiting.set(id, [ok, fail]);
      ws.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async (expression) =>
    (await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result
      .value;
  const on = (method, f) => {
    listeners.set(method, [...(listeners.get(method) ?? []), f]);
  };
  return { send, evaluate, on, close: () => ws.close() };
}
