// SPDX-License-Identifier: GPL-3.0-only
// Gives a test build of the store its certificate the way the product does: the installer's
// handoff (docs/handoff.md). This computer serves the sealed certificate once and leaves the
// pointer and the descriptor in the TV's staging folder; the store takes it and acknowledges.
// Used by tv-store-check.mjs; `dryHandoff` runs the exchange here against the built store
// service, so the check cannot go stale against the service it drives (tv-handoff.test.mjs).
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const built = (...parts) => require(path.join(root, "packages", ...parts));
const { serveHandoff } = built("installer", "build", "engine", "handoff-server.js");
const { seal } = built("installer", "build", "engine", "handoff.js");
const { toPlain } = built("installer", "build", "engine", "store.js");

export const SDK_TOOLS = "/home/owner/share/tmp/sdk_tools/";
const POINTER = "tizenshelf-handoff.json";

/**
 * Serves `identity` sealed under a fresh key to `tvIp` from `host`, then writes the descriptor
 * and the pointer with `write(name, text)` (names in the staging folder). Resolves with the
 * server and `outcome`: "acked", "notneeded" or "contested" (the installer's three ends).
 */
export async function offerCertificate({ identity, host, tvIp, write, ackWaitMs = 60000 }) {
  const key = randomBytes(32);
  const serveId = randomBytes(16).toString("hex");
  const descriptor = randomBytes(16).toString("hex") + ".json";
  const server = await serveHandoff({
    host,
    tvIp,
    serveId,
    key,
    body: seal(JSON.stringify(toPlain(identity)), key),
    ackWaitMs
  });
  const base = "http://" + host + ":" + String(server.port) + "/handoff/" + serveId;
  await write(
    descriptor,
    JSON.stringify({ v: 1, serveId, url: base, ack: base + "/ack", key: key.toString("hex") })
  );
  await write(POINTER, JSON.stringify({ v: 1, file: descriptor }));
  const outcome = Promise.race([
    server.acked.then(() => "acked"),
    server.notNeeded.then(() => "notneeded"),
    server.contested.then(() => "contested")
  ]);
  return { server, outcome };
}

/**
 * The whole exchange on this computer, against the built store service: its handoff reads the
 * files, fetches, opens the certificate and keeps it in a fresh identity store that takes only
 * the certificate that signed the store (`identity` here). Throws when any part fails.
 */
export async function dryHandoff(identity) {
  const { takeHandoff } = built("store", "build", "service", "handoff.js");
  const { createIdentityStore } = built("store", "build", "service", "identity-store.js");
  const dir = mkdtempSync(path.join(os.tmpdir(), "tizenshelf-handoff-"));
  try {
    const store = createIdentityStore({
      dir,
      sharedFile: path.join(dir, "none"),
      ownAuthorCert: () => identity.author.chain[0]
    });
    const { server, outcome } = await offerCertificate({
      identity,
      host: "127.0.0.1",
      tvIp: "127.0.0.1",
      write: (name, text) => writeFileSync(path.join(dir, name), text, { mode: 0o600 }),
      ackWaitMs: 5000
    });
    try {
      // the address rule is the only part widened: the service takes private LAN addresses only
      const result = await takeHandoff({
        dir,
        identity: store,
        privateHost: (host) => host === "127.0.0.1",
        windowMs: 5000
      });
      const end = await outcome;
      const kept = store.loadIdentity();
      if (result.state !== "ok" || result.ackFailed || end !== "acked")
        throw new Error("handoff " + JSON.stringify({ ...result, installer: end }));
      if (!kept?.author.chain[0].equals(identity.author.chain[0]))
        throw new Error("the store kept another certificate than the one served");
      return { state: result.state, installer: end };
    } finally {
      await server.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
