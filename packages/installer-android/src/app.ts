// The installer on a phone: the engine and the page of the desktop installer, running in the WebView.
// Written for TizenShelf (GPL-3.0).

import { registerPlugin } from "@capacitor/core";
import { createEngine, type Action } from "@tizenshelf/installer/build/engine/index";
import { hostIpFor } from "@tizenshelf/installer/build/host-ip";
import {
  CALLBACK_PATH,
  CALLBACK_PORT,
  signInNonce
} from "@tizenshelf/installer/build/engine/sign-in";
import { previousStep, type Deps } from "@tizenshelf/installer/build/engine/types";
import { renderView } from "@tizenshelf/installer/build/ui/page";
import { paint, press, release } from "@tizenshelf/installer/build/ui/client";
import { motion } from "@tizenshelf/installer/build/ui/tokens";
import { packageCommand, sdbShell } from "@tizenshelf/core/dist/sdb";
import { sdbPush } from "@tizenshelf/core/dist/sdb-sync";
import { requestIdentity } from "@tizenshelf/core/dist/samsung-cert";
import { signCheckedWgt } from "@tizenshelf/core/dist/sign";
import { discoverTvs, parseTv } from "@tizenshelf/core/dist/tv-discovery";
import authorCa from "../../core/ca/vd_tizen_dev_author_ca.cer";
import distributorCa from "../../core/ca/vd_tizen_dev_partner2.crt";
import { Tcp } from "./tcp";

const Launch = registerPlugin<{ ready(): Promise<void> }>("Launch");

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
  const app = document.getElementById("app");
  if (!app) return;
  let last = "";
  const draw = (): void => {
    const field = document.querySelector("textarea");
    if (field && (field.value !== "" || document.activeElement === field)) return;
    const html = renderView(engine.state(), { update: null });
    if (html === last) return;
    last = html;
    // The DOM types are wider than the few calls paint makes.
    paint(app as unknown as Parameters<typeof paint>[0], html, motion.enterWindow);
  };
  document.addEventListener("pointerdown", press);
  // A long press on a control is a press, not a request for the link or text menu.
  document.addEventListener("contextmenu", (event) => {
    if ((event.target as Element).closest(".btn,.chip,.link,button.card")) event.preventDefault();
  });
  for (const name of ["pointerup", "pointercancel"]) {
    document.addEventListener(name, () => {
      release(document);
    });
  }
  document.addEventListener("click", (event) => {
    const target = (event.target as Element).closest("[data-copy],[data-act]");
    if (!target) return;
    if (target.hasAttribute("data-copy")) {
      void navigator.clipboard.writeText(target.getAttribute("data-copy") ?? "");
      target.textContent = "Copied";
      target.classList.add("ok");
      return;
    }
    const action = JSON.parse(target.getAttribute("data-act") ?? "{}") as Record<string, unknown>;
    if (target.hasAttribute("data-text")) {
      const field = document.querySelector<HTMLTextAreaElement>(
        target.getAttribute("data-text") ?? ""
      );
      action.text = field ? field.value : "";
      if (field) field.value = "";
    }
    void engine.act(action as unknown as Action);
  });
  // Samsung's redirect comes back to the phone itself: the plugin listens on localhost while the step waits.
  let listening = "";
  void Tcp.addListener("signin", (payload) => {
    if (payload.data) void engine.act({ type: "answer", text: payload.data });
  });
  engine.subscribe(() => {
    const state = engine.state();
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
  // Android's back (MainActivity) asks here first: an earlier step, or nothing to go back to.
  // While work runs, back is taken and ignored, so the app does not close in the middle of it.
  (window as unknown as { tizenshelfBack: () => boolean }).tizenshelfBack = () => {
    const state = engine.state();
    if (state.busy) return true;
    if (!previousStep(state.step)) return false;
    void engine.act({ type: "back" });
    return true;
  };
  engine.subscribe(draw);
  setInterval(draw, 500);
  draw();
  // The splash (MainActivity) gives way once this view has reached the screen.
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      void Launch.ready();
    })
  );
}

void start();
