// SPDX-License-Identifier: GPL-3.0-only
// The installer's engine with its outside world made of the Tcp plugin: the same for the phone app
// (app.ts) and the computer app (packages/installer-desktop), which differ only in what draws it.

import {
  createEngine,
  POLL_MS,
  type Action,
  type Engine
} from "@tizenshelf/installer/build/engine/index";
import { hostIpFor } from "@tizenshelf/installer/build/host-ip";
import {
  CALLBACK_PATH,
  CALLBACK_PORT,
  signInNonce
} from "@tizenshelf/installer/build/engine/sign-in";
import { VERSION } from "@tizenshelf/installer/build/update-check";
import type { Deps, Device, Keys, ServeExchange } from "@tizenshelf/installer/build/engine/types";
import { packageCommand, sdbShell } from "@tizenshelf/core/dist/sdb";
import { sdbPush } from "@tizenshelf/core/dist/sdb-sync";
import { requestIdentity } from "@tizenshelf/core/dist/samsung-cert";
import { signCheckedWgt } from "@tizenshelf/core/dist/sign";
import { READY_PATH, READY_PORT } from "@tizenshelf/core/dist/store-ready";
import { discoverTvs, parseTv, STORE_APP_ID } from "@tizenshelf/core/dist/tv-discovery";
import { REMOTE_TLS_PORT, sendKeys, SMART_VIEW_ROOT } from "@tizenshelf/core/dist/tv-remote";
import authorCa from "../../core/ca/vd_tizen_dev_author_ca.cer";
import distributorCa from "../../core/ca/vd_tizen_dev_partner2.crt";
import type { Socket as NodeSocket } from "node:net";
import { Socket } from "./shims/net";
import { Tcp, type Payload } from "./tcp";
import type { PluginListenerHandle } from "@capacitor/core";

const HANDOFF_WAIT_MS = 3 * 60 * 1000;
const HANDOFF_ACK_MS = 30 * 1000;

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

/** The second exchange of docs/handoff.md, on the plugin's server. */
const serveExchange: ServeExchange = async ({ pub, ...options }) => {
  let mine = 0;
  const listening: Promise<PluginListenerHandle>[] = [];
  // Nobody knows the address to ask before this device wrote it on the TV: no event comes too early.
  const heard = (event: "asked" | "shown" | "acked" | "contested" | "told"): Promise<Payload> =>
    new Promise((resolve) => {
      listening.push(
        Tcp.addListener(event, (payload) => {
          if (payload.id === mine) resolve(payload);
        })
      );
    });
  const asked = heard("asked").then(({ pub = "", has = "" }) => ({ pub, has }));
  const signal = async (event: "shown" | "acked" | "contested" | "told"): Promise<void> => {
    await heard(event);
  };
  const [shown, acked] = [signal("shown"), signal("acked")];
  const [contested, told] = [signal("contested"), signal("told")];
  const handles = await Promise.all(listening);
  const { id, port } = await Tcp.serveExchange({ ...options, public: pub });
  mine = id;
  return {
    port,
    asked,
    shown,
    acked,
    contested,
    told,
    answer: (next) => Tcp.answerExchange({ id, body: "", ack: "", ...next }),
    close: async () => {
      for (const handle of handles) await handle.remove();
      return (await Tcp.stopServing({ id })).fetched;
    }
  };
};

/** The engine, and how the screens give it an action: settled once the engine has it. */
export interface Host {
  engine: Engine;
  act: (action: Action) => Promise<void>;
}

/** `keys`: where this device keeps the key of each TV, when it can lock them. */
export async function startEngine(device: Device, keys?: Keys): Promise<Host> {
  let interfaces = (await Tcp.interfaces()).list;
  // A device changes network: its addresses are read again before every scan and every check.
  const refresh = async (): Promise<void> => {
    interfaces = (await Tcp.interfaces()).list;
  };
  // The store is only needed at the install step: it loads on the side, not before the first view.
  const widget = fetch("widget.bin")
    .then((answer) => answer.arrayBuffer())
    .then((bytes) => Buffer.from(bytes));
  const tvApp = async (
    host: string,
    id: string,
    method: "GET" | "POST",
    timeoutMs: number
  ): Promise<string | null> => {
    try {
      const answer = await Tcp.tvApp({ host, id, method, timeoutMs });
      return answer.status === 200 ? answer.body : null;
    } catch {
      return null;
    }
  };
  const deps: Deps = {
    dir: "/tizenshelf-installer",
    device,
    keys,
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
    askForStore: (host, open, timeoutMs) =>
      tvApp(host, STORE_APP_ID, open ? "POST" : "GET", timeoutMs),
    askForApp: (host, id, timeoutMs) => tvApp(host, id, "GET", timeoutMs),
    askReady: (host, timeoutMs) =>
      httpGet("http://" + host + ":" + String(READY_PORT) + READY_PATH, timeoutMs),
    version: VERSION,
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
      let onCsr: (text: string) => void = () => undefined;
      const csr = new Promise<string>((resolve) => {
        onCsr = resolve;
      });
      // The request can come before the server's id is known here.
      const early = new Map<number, string>();
      const csrHandle = await Tcp.addListener("csr", (payload) => {
        if (payload.id === mine) onCsr(payload.csr ?? "");
        else early.set(payload.id, payload.csr ?? "");
      });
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
      if (early.has(id)) onCsr(early.get(id) ?? "");
      return {
        port,
        acked,
        contested,
        notNeeded,
        csr,
        fetched: () => seen.fetched.has(id),
        close: async () => {
          for (const handle of [...handles, csrHandle]) await handle.remove();
          await Tcp.stopServing({ id });
        }
      };
    },
    serveExchange,
    handoffAckMs: HANDOFF_ACK_MS,
    handoffWaitMs: HANDOFF_WAIT_MS,
    pollMs: POLL_MS,
    // The TV's remote control: on its TLS port the app trusts Samsung's Smart View root only.
    sendKeys: (tvIp, token, keys, onStep, onKey, before) =>
      sendKeys(
        (host, port) =>
          // The bundle gives this shim for Node's net everywhere: it is the core's socket here.
          new Socket(
            host,
            port,
            port === REMOTE_TLS_PORT ? SMART_VIEW_ROOT : undefined
          ) as unknown as NodeSocket,
        tvIp,
        token,
        keys,
        { onStep, onKey, before }
      )
  };
  const engine = createEngine(deps);
  // The device joined or left a network: on the find step the search starts again by itself.
  void Tcp.addListener("network", () => {
    const before = interfaces.map((entry) => entry.address).join();
    void refresh().then(() => {
      const changed = interfaces.map((entry) => entry.address).join() !== before;
      if (changed && engine.state().step === "find") void engine.act({ type: "scan" });
      // The check that waits for its turn runs now: the address of this device is new.
      void engine.act({ type: "wake" });
    });
  });
  // A page out of sight has its timers slowed or stopped (a phone in the background, a window
  // minimised): the check that waits runs the moment it is back, and once at the start.
  const wake = (): void => {
    if (typeof document === "undefined" || document.visibilityState !== "hidden") {
      void engine.act({ type: "wake" });
    }
  };
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", wake);
  if (typeof addEventListener === "function") addEventListener("focus", wake);
  wake();
  // Samsung's redirect comes back to the device itself: the plugin listens on localhost while the step waits.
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
  return {
    engine,
    // Back while work runs waits for it in the engine, and runs if the step is still the same.
    // The addresses are read again before every action too: the install and the handoff compare
    // them with the one the TV was given (a device that switched network is sent back to Developer
    // Mode). A stop is not delayed.
    act: async (action) => {
      if (action.type !== "cancel") await refresh();
      void engine.act(action);
    }
  };
}
