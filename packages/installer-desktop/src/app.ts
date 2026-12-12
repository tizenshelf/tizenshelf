// SPDX-License-Identifier: GPL-3.0-only
// The installer on a computer: the engine and the installer's page in one web view. The page's
// script (packages/installer/src/ui/client.ts) asks for "view" and posts to "act" as it does to the
// Node program's server; here the same requests are answered in the page, with no server.

import { createEngine, type Action, type Engine } from "@tizenshelf/installer/build/engine/index";
import { hostIpFor } from "@tizenshelf/installer/build/host-ip";
import {
  CALLBACK_PATH,
  CALLBACK_PORT,
  signInNonce
} from "@tizenshelf/installer/build/engine/sign-in";
import type { Deps } from "@tizenshelf/installer/build/engine/types";
import { renderView, type ViewExtras } from "@tizenshelf/installer/build/ui/page";
import { packageCommand, sdbShell } from "@tizenshelf/core/dist/sdb";
import { sdbPush } from "@tizenshelf/core/dist/sdb-sync";
import { requestIdentity } from "@tizenshelf/core/dist/samsung-cert";
import { signCheckedWgt } from "@tizenshelf/core/dist/sign";
import { discoverTvs, parseTv } from "@tizenshelf/core/dist/tv-discovery";
import authorCa from "../../core/ca/vd_tizen_dev_author_ca.cer";
import distributorCa from "../../core/ca/vd_tizen_dev_partner2.crt";
import { Tcp } from "../../installer-android/src/tcp";

const HANDOFF_WAIT_MS = 3 * 60 * 1000;
const HANDOFF_ACK_MS = 30 * 1000;
const POLL_MS = 3000;

async function httpGet(url: string, timeoutMs: number): Promise<string | null> {
  try {
    const answer = await Tcp.httpGet({ url, timeoutMs });
    return answer.status === 200 ? answer.body : null;
  } catch {
    return null;
  }
}

/** RSA-2048 keys from the web view's own crypto: the page has no Node generateKeyPair. */
async function generateKeyPair(): Promise<{ privateKeyPem: string; publicKeyDer: Buffer }> {
  const pair = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-512"
    },
    true,
    ["sign", "verify"]
  );
  const pkcs8 = Buffer.from(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
  const spki = Buffer.from(await crypto.subtle.exportKey("spki", pair.publicKey));
  const lines = pkcs8.toString("base64").match(/.{1,64}/g) ?? [];
  return {
    privateKeyPem:
      "-----BEGIN PRIVATE KEY-----\n" + lines.join("\n") + "\n-----END PRIVATE KEY-----\n",
    publicKeyDer: spki
  };
}

/** The handoff server of docs/handoff.md, run by the host; its events come back by id. */
const serveHandoff: Deps["serveHandoff"] = async (options) => {
  // The listeners come first: an early fetch must not be lost between the call and the listener.
  const seen = {
    fetched: new Set<number>(),
    acked: new Set<number>(),
    contested: new Set<number>(),
    notneeded: new Set<number>()
  };
  let mine = 0;
  const settle: Record<"acked" | "contested" | "notneeded", () => void> = {
    acked: () => undefined,
    contested: () => undefined,
    notneeded: () => undefined
  };
  const acked = new Promise<void>((resolve) => (settle.acked = resolve));
  const contested = new Promise<void>((resolve) => (settle.contested = resolve));
  const notNeeded = new Promise<void>((resolve) => (settle.notneeded = resolve));
  const handles = await Promise.all(
    (["fetched", "acked", "contested", "notneeded"] as const).map((event) =>
      Tcp.addListener(event, (payload) => {
        seen[event].add(payload.id);
        if (payload.id === mine && event !== "fetched") settle[event]();
      })
    )
  );
  const { id, port } = await Tcp.serveOnce({
    host: options.host,
    tvIp: options.tvIp,
    serveId: options.serveId,
    key: options.key.toString("hex"),
    body: options.body.toString("base64"),
    ackWaitMs: options.ackWaitMs
  });
  mine = id;
  for (const event of ["acked", "contested", "notneeded"] as const) {
    if (seen[event].has(id)) settle[event]();
  }
  return {
    port,
    acked,
    contested,
    notNeeded,
    fetched: () => seen.fetched.has(id),
    close: async () => {
      for (const handle of handles) await handle.remove();
      await Tcp.stopServing({ id });
    }
  };
};

async function start(): Promise<Pick<Engine, "state" | "act">> {
  let interfaces = (await Tcp.interfaces()).list;
  // The computer may change network: its addresses are read again before every scan and action.
  const refresh = async (): Promise<void> => {
    interfaces = (await Tcp.interfaces()).list;
  };
  // The store is only needed at the install step: it loads on the side, not before the first view.
  const widget = fetch("widget.bin")
    .then((answer) => answer.arrayBuffer())
    .then((bytes) => Buffer.from(bytes));
  const engine = createEngine({
    dir: "/tizenshelf-installer",
    device: "computer",
    discover: async () => {
      await refresh();
      return discoverTvs({
        interfaces: { all: interfaces },
        fetchText: httpGet,
        ssdp: () => Promise.resolve([])
      });
    },
    probeTv: async (ip) => {
      const text = await httpGet("http://" + ip + ":8001/api/v2/", 2000);
      return text === null ? null : parseTv(ip, text);
    },
    hostIpFor: (tvIp) => hostIpFor(tvIp, { all: interfaces }),
    addresses: () => interfaces.map((entry) => entry.address),
    sdbShell: async (command, options) => {
      await refresh();
      return sdbShell(command, options);
    },
    sdbPush: (data, remote, options) => sdbPush(data, remote, options),
    packageCommand: (command, options) => packageCommand(command, options),
    readWidget: () => widget,
    signWidget: (archive, identity) => signCheckedWgt(archive, identity),
    generateKeyPair,
    requestIdentity: (options) =>
      requestIdentity({
        ...options,
        caCertificates: { author: authorCa, distributor: distributorCa },
        request: async (url, requestOptions, body) => {
          const answer = await Tcp.httpPost({
            url,
            headers: requestOptions.headers,
            body: body.toString("base64")
          });
          return { status: answer.status, body: Buffer.from(answer.body, "base64") };
        }
      }),
    now: () => new Date(),
    serveHandoff,
    handoffAckMs: HANDOFF_ACK_MS,
    handoffWaitMs: HANDOFF_WAIT_MS,
    pollMs: POLL_MS
  });
  // Samsung's redirect comes back to this computer: the host listens on localhost while the step waits.
  let listening = "";
  void Tcp.addListener("signin", (payload) => {
    if (payload.data) void engine.act({ type: "answer", text: payload.data });
  });
  engine.subscribe((state) => {
    const nonce = signInNonce(state.signInUrl);
    const wanted = state.step === "sign-in" && nonce && !state.busy ? nonce : "";
    if (wanted === listening) return;
    listening = wanted;
    // Without the listener the person pastes Samsung's answer; the same sign-in is not tried again.
    if (wanted) {
      Tcp.listenSignIn({ path: CALLBACK_PATH, port: CALLBACK_PORT }).catch(() => {
        void engine.act({ type: "sign-in-blocked" });
      });
    } else void Tcp.stopSignIn();
  });
  // Addresses are read again before every action but a stop: the install and the handoff compare
  // them with the one the TV was given.
  return {
    state: () => engine.state(),
    act: (action: Action) =>
      action.type === "cancel" ? engine.act(action) : refresh().then(() => engine.act(action))
  };
}

const engine = start();
const extras: ViewExtras = {
  // Packages are updated by the system's own tools: no releases check here.
  update: null,
  firewall: /Windows|Macintosh/.test(navigator.userAgent)
};
const pageFetch = window.fetch.bind(window);

// The page asks by address only, and posts its action as text.
window.fetch = async (input, init) => {
  const route = new URL(input as string, location.href).pathname;
  if (route === "/view") {
    return new Response(renderView((await engine).state(), extras), {
      headers: { "content-type": "text/html; charset=utf-8" }
    });
  }
  if (route === "/act") {
    // The work runs on; the page asks for the view again.
    void (await engine).act(JSON.parse(init?.body as string) as Action);
    return new Response("accepted", { status: 202 });
  }
  return pageFetch(input, init);
};
