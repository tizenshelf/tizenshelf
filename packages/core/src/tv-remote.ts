// SPDX-License-Identifier: GPL-3.0-only
// The TV's remote control over the network: Samsung's Smart View channel, on Tizen TVs from 2018
// (port 8002, TLS, a token) and the older plain one (port 8001, no token). The TV asks the person
// once to allow the name; with the token it gives then, later connections need no question. The
// TV closes a connection that stays unused for about 18 s: each call connects, sends and closes.

import type * as net from "net";
import * as buffers from "./buffers";
import { codedError } from "./errors";
import { connectWebSocket, type WebSocketClient } from "./websocket";

/** The name the TV shows when it asks to allow the connection. */
export const REMOTE_NAME = "TizenShelf Installer";
export const REMOTE_TLS_PORT = 8002;
export const REMOTE_PLAIN_PORT = 8001;

/**
 * The root the TV's certificate on port 8002 is signed with. The certificate names no address, so
 * the connection trusts this root only and checks no host name.
 */
export const SMART_VIEW_ROOT =
  "-----BEGIN CERTIFICATE-----\n" +
  "MIIDsDCCApigAwIBAgIUMJRaXn1A8EKOpYBPUKKcBZs84dAwDQYJKoZIhvcNAQEN\n" +
  "BQAwbzELMAkGA1UEBhMCS1IxHDAaBgNVBAoME1NhbXN1bmcgRWxlY3Ryb25pY3Mx\n" +
  "IDAeBgNVBAsMF1Zpc3VhbCBEaXNwbGF5IEJ1c2luZXNzMSAwHgYDVQQDDBdTbWFy\n" +
  "dFZpZXdTREsgUm9vdCBDQSBHMjAgFw0yMjA0MDcwMTMwMTlaGA8yMDcyMDMyNTAx\n" +
  "MzAxOVowbzELMAkGA1UEBhMCS1IxHDAaBgNVBAoME1NhbXN1bmcgRWxlY3Ryb25p\n" +
  "Y3MxIDAeBgNVBAsMF1Zpc3VhbCBEaXNwbGF5IEJ1c2luZXNzMSAwHgYDVQQDDBdT\n" +
  "bWFydFZpZXdTREsgUm9vdCBDQSBHMjCCASIwDQYJKoZIhvcNAQEBBQADggEPADCC\n" +
  "AQoCggEBAK6fAHwocr4JdCupjzkfR35Yc7vjXkNWlgULN2wlEq+rK3DDdEkj3GWZ\n" +
  "X6zk9sTLyLP3ESQqWiQgU8Ph+IRPbchEi7safr+X+VdvNWb6cyayedVA2aL8pnxS\n" +
  "OrlCrT7+0sWMkk9Mlc8aSVDW1hwQY7H205b77qG+N/u5F2YBevcYYi/V5RkGc67q\n" +
  "RQ3pX+TpiiCpmuSIlNYae0mQT/NM2+x2mVJtszOlIJn1qWlpdsd/DyEWpTHeknoz\n" +
  "OaFtc4vTeT0LD3FPK6TQDBU3xDmkItavtVEd1eQAwApQcjRDef8XyzvMFVLhYKyJ\n" +
  "0WLMhWXjB1az14w6fZ9kdb4kmPpf9skCAwEAAaNCMEAwDwYDVR0TAQH/BAUwAwEB\n" +
  "/zAOBgNVHQ8BAf8EBAMCAQYwHQYDVR0OBBYEFMetCgEe7JwvWp/J1O6cRw4Bx9OA\n" +
  "MA0GCSqGSIb3DQEBDQUAA4IBAQCfR6LsaDacG4RczhNlL9L2dy+AKS1/MEtZQXuD\n" +
  "EooAQG69vIoO6j3hvFMJP+YsrrOhS3WrjOhKAX2T6DmI/WwNqZiJMoDbTDhPaF51\n" +
  "+npYX9Q4ZA7fhKADro988IF0e9kTKgOG7FeXg2VPyJFwxRgHTE5P0hUPfng9eyLl\n" +
  "hQX2aa14VsB+IvauGctHPqPiMsVTAhbnT6twe+q7GDjKpweceuw5s/zYby/gH0wH\n" +
  "WZTNCmk54BB+BEtYEzjW1jeyLoAHh4D00h0gauNTHUrN/Dy3QMYOAcfxLLVvZTNi\n" +
  "/9+yY10pPCpi5L/W13klJP28BQZBG1vQvr0k0NkKsZSpQClI\n" +
  "-----END CERTIFICATE-----\n";

/**
 * Opens a socket to the TV: on REMOTE_TLS_PORT a TLS one that trusts SMART_VIEW_ROOT only, on
 * REMOTE_PLAIN_PORT a plain one. It emits "connect" when bytes can go.
 */
export type OpenRemoteSocket = (host: string, port: number) => net.Socket;

/** The TV's own app Apps: its id up to Tizen 3.0, and from 4.0 on. */
export const APPS_IDS = ["org.volt.apps", "com.samsung.tv.store"];

/** Whether the TV's REST answer about the app `id` says that it is in front; null when it does not say. */
export function saysInFront(text: string, id: string): boolean | null {
  try {
    const app = JSON.parse(text) as { id?: unknown; visible?: unknown } | null;
    return app?.id === id && typeof app.visible === "boolean" ? app.visible : null;
  } catch {
    return null;
  }
}

export interface RemoteOptions {
  /** The wait between two keys; the TV drops keys that come closer. 350 ms by default. */
  gapMs?: number;
  /** How long the person has to allow the connection on the TV; 60 s by default. */
  allowMs?: number;
  /** Told what happens once the TV answers: "allow" while it asks the person, then "sending". */
  onStep?: (step: "allow" | "sending") => void;
  /**
   * Called with the token once the TV lets this device in, just before the first key. When it rejects,
   * no key goes, and so does sendKeys.
   */
  before?: (token: string | null) => Promise<void>;
  /** Told the index in `keys` of each key once it is written to the TV. */
  onKey?: (index: number) => void;
}

/**
 * Pressed in Apps (in App settings on newer TVs), these open the Developer Mode dialog. Enter commits
 * the number pad of newer TVs (a 2023 TV on Tizen 9 opens the dialog only then); where the dialog
 * opens on the digits alone with the focus on On, Enter chooses On. TVs of 2018 and 2019 put the
 * focus on OK, where Enter would save and close the dialog: they get the digits only.
 */
export function developerModeKeys(year: number | null): string[] {
  const digits = ["KEY_1", "KEY_2", "KEY_3", "KEY_4", "KEY_5"];
  return year === 2018 || year === 2019 ? digits : digits.concat("KEY_ENTER");
}

/**
 * The keys that type `address` into the open Developer Mode dialog, from any focus in it (measured
 * on Tizen 3.0 to 10): two Ups reach On, Enter chooses it, Down goes to one of the four boxes (the
 * first on 3.0 to 5.0, the third on later TVs) and four Lefts to the first. The parts go with a
 * Right between them: no TV moves on by itself, and a digit types over what a box held. The focus
 * stays on the last box: the way to OK differs by TV (Tizen 3.0 empties a box that Left moves back
 * into), so the person checks the address and chooses OK.
 */
export function addressKeys(address: string): string[] {
  const parts = address.split(".");
  if (parts.length !== 4 || !parts.every((part) => /^\d{1,3}$/.test(part) && +part < 256)) {
    throw codedError("REMOTE_ADDRESS", "Not an IPv4 address: " + address.slice(0, 40));
  }
  const keys = [
    "KEY_UP",
    "KEY_UP",
    "KEY_ENTER",
    "KEY_DOWN",
    "KEY_LEFT",
    "KEY_LEFT",
    "KEY_LEFT",
    "KEY_LEFT"
  ];
  parts.forEach(function (part, index) {
    if (index > 0) keys.push("KEY_RIGHT");
    part.split("").forEach(function (digit) {
      keys.push("KEY_" + digit);
    });
  });
  return keys;
}

const KEY_GAP_MS = 350;
const ALLOW_WAIT_MS = 60 * 1000;
const CONNECT_TIMEOUT_MS = 5000;
/** A TV that knows this device lets it in at once; after this long, it is asking the person. */
const ASK_AFTER_MS = 1000;
/** After the person allowed it, the TV's question closes before keys reach the screen behind it. */
const AFTER_ALLOW_MS = 1000;
const TOKEN = /^[0-9A-Za-z]{1,64}$/;

function wait(ms: number): Promise<void> {
  return new Promise<void>(function (resolve) {
    setTimeout(resolve, ms);
  });
}

function open(
  socket: OpenRemoteSocket,
  host: string,
  port: number,
  token: string | null
): Promise<WebSocketClient> {
  const scheme = port === REMOTE_TLS_PORT ? "wss://" : "ws://";
  const name = buffers.fromString(REMOTE_NAME).toString("base64");
  const url =
    scheme +
    host +
    ":" +
    String(port) +
    "/api/v2/channels/samsung.remote.control?name=" +
    encodeURIComponent(name) +
    (token ? "&token=" + encodeURIComponent(token) : "");
  return connectWebSocket(url, {
    timeoutMs: CONNECT_TIMEOUT_MS,
    connect: function () {
      return socket(host, port);
    }
  });
}

/** The TLS port first; a TV from before 2018 refuses it and has the plain one. */
function connect(
  socket: OpenRemoteSocket,
  host: string,
  token: string | null
): Promise<WebSocketClient> {
  return open(socket, host, REMOTE_TLS_PORT, token).catch(function (error: unknown) {
    if ((error as { code?: unknown }).code !== "WS_CONNECT") throw error as Error;
    return open(socket, host, REMOTE_PLAIN_PORT, null).catch(function () {
      throw error as Error;
    });
  });
}

/**
 * Resolves with the token the TV gives once it lets the connection in: at once with a token it
 * knows, after the person allows it without one. REMOTE_DENIED when the person did not allow it in
 * time, REMOTE_CLOSED when the TV closed the connection first.
 */
function admitted(
  client: WebSocketClient,
  allowMs: number,
  asking: () => void
): Promise<string | null> {
  return new Promise<string | null>(function (resolve, reject) {
    const ask = setTimeout(asking, ASK_AFTER_MS);
    const timer = setTimeout(function () {
      clearTimeout(ask);
      reject(codedError("REMOTE_DENIED", "The TV did not let the connection in"));
    }, allowMs);
    client.onMessage(function (text) {
      let message: { event?: unknown; data?: { token?: unknown } };
      try {
        message = JSON.parse(text) as typeof message;
      } catch {
        return;
      }
      if (message.event === "ms.channel.connect") {
        clearTimeout(ask);
        clearTimeout(timer);
        const given = message.data?.token;
        const token = typeof given === "string" || typeof given === "number" ? String(given) : "";
        resolve(TOKEN.test(token) ? token : null);
      } else if (
        message.event === "ms.channel.timeOut" ||
        message.event === "ms.channel.unauthorized"
      ) {
        clearTimeout(ask);
        clearTimeout(timer);
        reject(codedError("REMOTE_DENIED", "The TV did not let the connection in"));
      }
    });
    client.onClose(function () {
      clearTimeout(ask);
      clearTimeout(timer);
      reject(codedError("REMOTE_CLOSED", "The TV closed the connection"));
    });
  });
}

/** REMOTE_CLOSED when the connection is gone: the key and the ones after it did not go. */
function press(client: WebSocketClient, key: string): void {
  const sent = client.send(
    JSON.stringify({
      method: "ms.remote.control",
      params: { Cmd: "Click", DataOfCmd: key, Option: "false", TypeOfRemote: "SendRemoteKey" }
    })
  );
  if (!sent) throw codedError("REMOTE_CLOSED", "The connection closed before " + key);
}

/**
 * Connects to the TV at `host`, waits until it lets this device in, presses `keys` one after the
 * other and closes. Resolves with the token to use next time: the one the TV gave, else `token`.
 * Rejects with WS_CONNECT or WS_TIMEOUT when the TV does not answer, REMOTE_DENIED (see admitted),
 * REMOTE_CLOSED when the connection closed before the last key (a phone app in the background
 * has its connections cut by Android), or with what `before` rejects with.
 */
export function sendKeys(
  socket: OpenRemoteSocket,
  host: string,
  token: string | null,
  keys: string[],
  options?: RemoteOptions
): Promise<string | null> {
  const gapMs = options?.gapMs ?? KEY_GAP_MS;
  const allowMs = options?.allowMs || ALLOW_WAIT_MS;
  return connect(socket, host, token).then(function (client) {
    let next: string | null = token;
    // A key written just before the connection was cut is lost without an error.
    let cut = false;
    client.onClose(function () {
      cut = true;
    });
    return admitted(client, allowMs, function () {
      options?.onStep?.("allow");
    })
      .then(function (given) {
        options?.onStep?.("sending");
        next = given || token;
        return next === token ? undefined : wait(AFTER_ALLOW_MS);
      })
      .then(function () {
        return options?.before?.(next);
      })
      .then(function () {
        return keys.reduce(function (sent: Promise<void>, key, index) {
          return sent.then(function () {
            press(client, key);
            options?.onKey?.(index);
            return index === keys.length - 1 ? undefined : wait(gapMs);
          });
        }, Promise.resolve());
      })
      .then(
        function () {
          // The last key reaches the TV before the close does.
          return wait(gapMs).then(function () {
            if (cut) throw codedError("REMOTE_CLOSED", "The connection closed with the last keys");
            client.close();
            return next;
          });
        },
        function (error: unknown) {
          client.close();
          throw error as Error;
        }
      );
  });
}
