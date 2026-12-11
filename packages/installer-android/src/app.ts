// SPDX-License-Identifier: GPL-3.0-only
// The installer on a phone: the engine of the desktop installer, headless in a WebView nobody sees.
// The native screens (MainActivity.kt) get its state on every change and send it actions.

import { registerPlugin } from "@capacitor/core";
import { createEngine, type Action } from "@tizenshelf/installer/build/engine/index";
import { hostIpFor } from "@tizenshelf/installer/build/host-ip";
import {
  CALLBACK_PATH,
  CALLBACK_PORT,
  signInNonce
} from "@tizenshelf/installer/build/engine/sign-in";
import type { Deps } from "@tizenshelf/installer/build/engine/types";
import { packageCommand, sdbShell } from "@tizenshelf/core/dist/sdb";
import { sdbPush } from "@tizenshelf/core/dist/sdb-sync";
import { requestIdentity } from "@tizenshelf/core/dist/samsung-cert";
import { signCheckedWgt } from "@tizenshelf/core/dist/sign";
import { discoverTvs, parseTv } from "@tizenshelf/core/dist/tv-discovery";
import authorCa from "../../core/ca/vd_tizen_dev_author_ca.cer";
import distributorCa from "../../core/ca/vd_tizen_dev_partner2.crt";
import { Tcp } from "./tcp";

/** The native screens: they take the engine's state as JSON (UiPlugin in MainActivity.kt). */
const Ui = registerPlugin<{ state(options: { json: string }): Promise<void> }>("Ui");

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

/** RSA-2048 keys from the WebView's own crypto: the page has no Node generateKeyPair. */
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

async function start(): Promise<void> {
  let interfaces = (await Tcp.interfaces()).list;
  // A phone changes network: its addresses are read again before every scan and every check.
  const refresh = async (): Promise<void> => {
    interfaces = (await Tcp.interfaces()).list;
  };
  // The store is only needed at the install step: it loads on the side, not before the first view.
  const widget = fetch("widget.bin")
    .then((answer) => answer.arrayBuffer())
    .then((bytes) => Buffer.from(bytes));
  const deps: Deps = {
    dir: "/tizenshelf-installer",
    device: "phone",
    discover: async () => {
      await refresh();
      return discoverTvs({
        // Every LAN prefix is scanned: the first interface may be the mobile network.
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
    serveHandoff: async (options) => {
      // The listeners come first: an early fetch must not be lost between the call and the listener.
      const seen = {
        fetched: new Set<number>(),
        acked: new Set<number>(),
        contested: new Set<number>(),
        notneeded: new Set<number>()
      };
      let mine = 0;
      let onAcked: () => void = () => undefined;
      let onContested: () => void = () => undefined;
      let onNotNeeded: () => void = () => undefined;
      const notNeeded = new Promise<void>((resolve) => {
        onNotNeeded = resolve;
      });
      const acked = new Promise<void>((resolve) => {
        onAcked = resolve;
      });
      const contested = new Promise<void>((resolve) => {
        onContested = resolve;
      });
      const handles = await Promise.all(
        (["fetched", "acked", "contested", "notneeded"] as const).map((event) =>
          Tcp.addListener(event, (payload) => {
            seen[event].add(payload.id);
            if (payload.id !== mine) return;
            if (event === "acked") onAcked();
            if (event === "contested") onContested();
            if (event === "notneeded") onNotNeeded();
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
      if (seen.acked.has(id)) onAcked();
      if (seen.contested.has(id)) onContested();
      if (seen.notneeded.has(id)) onNotNeeded();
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
    },
    handoffAckMs: HANDOFF_ACK_MS,
    handoffWaitMs: HANDOFF_WAIT_MS,
    pollMs: POLL_MS
  };
  const engine = createEngine(deps);
  // Back while work runs waits for it in the engine, and runs if the step is still the same.
  // The addresses are read again before every action too: the install and the handoff compare them with the
  // one the TV was given (a phone that switched Wi-Fi is sent back to Developer Mode). A stop is not delayed.
  (window as unknown as { tizenshelfAct: (action: Action) => void }).tizenshelfAct = (action) => {
    if (action.type === "cancel") void engine.act(action);
    else void refresh().then(() => engine.act(action));
  };
  // The phone joined or left a network: on the find step the search starts again by itself.
  void Tcp.addListener("network", () => {
    const before = interfaces.map((entry) => entry.address).join();
    void refresh().then(() => {
      const changed = interfaces.map((entry) => entry.address).join() !== before;
      if (changed && engine.state().step === "find") void engine.act({ type: "scan" });
    });
  });
  // Samsung's redirect comes back to the phone itself: the plugin listens on localhost while the step waits.
  let listening = "";
  void Tcp.addListener("signin", (payload) => {
    if (payload.data) void engine.act({ type: "answer", text: payload.data });
  });
  engine.subscribe((state) => {
    void Ui.state({ json: JSON.stringify(state) });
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
  // The first state, which may be a resumed step, lets the native splash go.
  void Ui.state({ json: JSON.stringify(engine.state()) });
}

void start();
