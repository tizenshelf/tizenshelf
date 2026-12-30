// SPDX-License-Identifier: GPL-3.0-only
// The installer's state and the things it needs from the outside, so every step can be tested with fakes.

import type { InstallerString } from "@tizenshelf/core/dist/installer-strings";
import type { SigningIdentity } from "@tizenshelf/core/dist/pkcs12";
import type { IdentityFile, IdentityRequest, KeyPair } from "@tizenshelf/core/dist/samsung-cert";
import type { Tv } from "@tizenshelf/core/dist/tv-discovery";

/** What the installer runs on; the words for "this computer" follow it. */
export type Device = "computer" | "phone";

/**
 * A sentence of the installers' table (the core's installer-strings) and its values. The engine
 * names the sentence; each screen says it in its own language.
 */
export interface Words {
  key: InstallerString;
  values: string[];
}

export function words(key: InstallerString, ...values: string[]): Words {
  return { key, values };
}

/**
 * "there": the TV has TizenShelf already (there.ts). "repair": what installing it again does, before
 * the person chooses it (repair.ts). "warning": the certificate the person wanted renewed cannot be,
 * and a new one removes the TizenShelf on the TV. A first install has none of them.
 */
export type StepId =
  | "find"
  | "there"
  | "repair"
  | "developer-mode"
  | "warning"
  | "sign-in"
  | "install"
  | "handoff"
  | "lock"
  | "done";

/**
 * The step a back press returns to, or null where back leaves the installer. `there`: the TV said
 * that it has TizenShelf.
 */
export function previousStep(step: StepId, there = false): StepId | null {
  if (step === "there") return "find";
  if (step === "repair") return there ? "there" : "developer-mode";
  if (step === "developer-mode") return there ? "repair" : "find";
  if (step === "warning") return there ? "there" : "developer-mode";
  if (step === "sign-in" || step === "install") return "developer-mode";
  if (step === "lock") return there ? "there" : null;
  // Only from a last screen that did not see the restart.
  if (step === "done") return "lock";
  return null;
}

/** The same rows and ids as the store's health check shows. */
export interface Row {
  id: "developer-mode" | "install-service" | "certificate";
  ok: boolean;
}

/** What went wrong: a code the screens know, and a sentence for a screen that has none of its own. */
export interface Problem {
  code: string;
  words: Words;
}

export interface InstallerState {
  step: StepId;
  device: Device;
  /** The TV chosen, or null before one is chosen. */
  tv: Tv | null;
  /** What the last scan found. */
  tvs: Tv[];
  /** This device's address on the TV's network: what the TV must trust. */
  hostIp: string | null;
  /** The TV's own id, read once the TV answers on its sdb port. */
  duid: string | null;
  /** What runs now, or null when the installer waits for something. */
  busy: Words | null;
  /** The certificate the store will be signed with, or null before there is one. */
  /** `renewal`: a new certificate on the key the TV's store keeps; nothing is installed again. */
  identity: { validUntil: string | null; renewal: boolean } | null;
  /** Where the Samsung sign-in starts; set while the sign-in step waits. */
  signInUrl: string | null;
  /** The bytes sent, and the share of all from the sending to the hand-off, 0 to 1. */
  progress: { sent: number; total: number; share: number } | null;
  rows: Row[];
  problem: Problem | null;
  /**
   * The TizenShelf that the TV says it has: its version now and when it was first asked, and whether
   * that was older than the one this installer carries. Null while the TV has not said.
   */
  store: { version: string; before: string; old: boolean } | null;
  /** Opening it on the TV: asked, seen open, or not opened. */
  opening: "opening" | "open" | "failed" | null;
  /** On its page: TizenShelf says that the TV refuses its own connection, so it cannot install or update. */
  refused: boolean;
  /**
   * What the person chose on the page "repair" (repair.ts): "install" always installs, "renew" gives
   * the TizenShelf on the TV a new certificate and installs nothing. Null for a first install.
   */
  repair: "install" | "renew" | null;
  /**
   * On that page: this device has the certificate that installed it, so its settings and apps stay. On
   * the sign-in step: the new certificate is for the key kept for this TV, and TizenShelf is there.
   */
  keeps: boolean;
  /** On the sign-in step: the new certificate is for the key kept for this TV. A new key is a choice. */
  forKept: boolean;
  /** The sign-in is for a new key while the one kept for this TV can still be unlocked: back leads to it. */
  keyWaits: boolean;
  /**
   * On the sign-in step: the key kept for this TV waits for the person to pass the device's lock, or for
   * a new key. "first": the lock was not asked for yet; "again": the person did not pass it.
   */
  locked: "first" | "again" | null;
  /**
   * The TizenShelf on the TV may take a new certificate for the key that it has: the way that deletes
   * nothing, offered before its removal. False once it gave no request, and on a TV that cannot.
   */
  renews: boolean;
  /** Six digits while the person compares them with the ones on the TV: the key kept for it goes after that. */
  compare: string | null;
  /** Things the person should read, in order. */
  notices: Words[];
  /**
   * Back to Developer Mode from a TV that already answered: the background check waits for the
   * person (Check now, another TV), or it would carry them forward again at once.
   */
  paused: boolean;
  /** The TV was just chosen and its first check runs: whether it trusts this device decides the page. */
  firstCheck: boolean;
  /** On the last screen: TizenShelf on the TV said that it can install apps. */
  restartSeen: boolean;
  /** With `restartSeen`: it said so before any restart, as the TV took its own address at OK. */
  atOnce: boolean;
  /**
   * The last step's answer has held for a while, and the person may say that the TV restarted:
   * "unseen" (the TV silent for three minutes), "restart" (it gives 127.0.0.1 and refuses this
   * device for half a minute, and no restart was seen) or "unsaid" (after the restart, TizenShelf on
   * the TV gave no answer for a minute).
   */
  lockLate: "unseen" | "restart" | "unsaid" | null;
  /**
   * Keys this device sends to the TV on the Developer Mode and last steps (remote.ts): "connecting"
   * from the press, "allow" while the TV asks the person to allow it, "sending", then "on" (the
   * dialog's keys went: the person says whether it opened), "no-dialog" (it did not: the page shows
   * how to open it with the remote) or "sent" (the address is typed: the person checks it, chooses
   * OK and restarts the TV); "denied" when the person did not allow it, "failed" when the TV did not
   * answer, "elsewhere" when the TV says that another app than Apps is open: no key went.
   */
  remote:
    | "connecting"
    | "allow"
    | "on"
    | "no-dialog"
    | "sending"
    | "sent"
    | "denied"
    | "failed"
    | "elsewhere"
    | null;
  /** The press `remote` answers: "set-up" opens the Developer Mode dialog; "type" types the address. */
  remoteFor: "set-up" | "type" | null;
  /**
   * What this device's keys did in the TV's Developer Mode dialog while it typed the address, read
   * from the keys that went (remote.ts, typedBy): the box the focus is on (-1 for the switch) and the
   * digits typed into each of the four boxes. Null before the typing.
   */
  typed: { focus: number; parts: string[] } | null;
  /** "silent": the keys were cut while the TV was out of reach; they go again when the page is back. */
  remoteStop: "silent" | null;
}

/** What serves the sealed certificate to the TV; see docs/handoff.md. */
export interface HandoffServer {
  port: number;
  /** Resolves when the store has acknowledged with the right MAC. */
  acked: Promise<void>;
  /** Resolves when anyone else, a second fetch, a bad MAC or a missing acknowledgement says it was not the store alone. */
  contested: Promise<void>;
  /** Resolves when the store says it already had a certificate and did not need this one. */
  notNeeded: Promise<void>;
  /**
   * Resolves with the certificate request the store posts when the descriptor asks for it
   * (PEM; empty when the store has no certificate), proven with the one-time key.
   */
  csr: Promise<string>;
  /** Whether the TV fetched the certificate at all. */
  fetched(): boolean;
  close(): Promise<void>;
}

export type ServeHandoff = (options: {
  host: string;
  tvIp: string;
  serveId: string;
  key: Buffer;
  body: Buffer;
  ackWaitMs: number;
}) => Promise<HandoffServer>;

/** What the TV gets at its next question in the second exchange (docs/handoff.md). */
export type ExchangeAnswer =
  | { status: 202 | 204 | 410 }
  /** `ack`: the acknowledgement that proves that the store opened `body`. */
  | { status: 200; body: string; ack: string };

export interface ExchangeServer {
  port: number;
  /** Resolves with the store's one-time public key (hex) and its author certificate (base64, or ""). */
  asked: Promise<{ pub: string; has: string }>;
  /** Sets what the TV gets from now on. The first answer also lets its first question go through. */
  answer(next: ExchangeAnswer): Promise<void>;
  /** Resolves when the store has acknowledged the certificate. */
  acked: Promise<void>;
  /** Resolves when another device or a second key asks, on a second fetch, and on a wrong or a missing acknowledgement. */
  contested: Promise<void>;
  /** Resolves when the store says that its page shows the number to compare. */
  shown: Promise<void>;
  /** Resolves when the TV got a 204 or a 410. */
  told: Promise<void>;
  /** True when the TV read the certificate, or a part of it. */
  close(): Promise<boolean>;
}

export type ServeExchange = (options: {
  host: string;
  tvIp: string;
  serveId: string;
  /** This device's one-time public key, hex. */
  pub: string;
  ackWaitMs: number;
}) => Promise<ExchangeServer>;

/**
 * Where a device keeps the key of each TV that it set up, by the TV's own id (its duid). Each text is a
 * certificate with its author key, or one that renews it. Only a device that can lock them has this.
 */
export interface Keys {
  /** Whether a key is kept for the TV. Asks the person nothing. */
  has(duid: string): boolean;
  /** Keeps `text` in the place of all that was kept for the TV. `author`: the hash of its author key. */
  save(duid: string, text: string, author: string): Promise<void>;
  /**
   * Keeps `text` beside the key that is there, in the place of an earlier renewal; without a key, or with
   * one of another `author`, it does nothing: the TV can ask for a certificate on any key.
   */
  renew(duid: string, text: string, author: string): Promise<void>;
  /**
   * The key's text, then the renewal's, once the person unlocked them; empty when none are kept.
   * "locked": the person did not pass the lock. "gone": what is kept can never be opened again.
   */
  load(duid: string): Promise<string[] | "locked" | "gone">;
  forget(duid: string): void;
}

export interface Deps {
  /** What the installer runs on; "computer" by default. */
  device?: Device;
  /** The folder the progress of each TV is kept in (the OS temp folder). */
  dir: string;
  /** Without it, the key of a TV leaves this device with the end of the set-up. */
  keys?: Keys;
  discover(): Promise<Tv[]>;
  /** The TV's own REST answer at this address, or null. */
  probeTv(ip: string): Promise<Tv | null>;
  /**
   * The TV's own REST answer about TizenShelf on it (the core's parseStoreOnTv reads it), or null;
   * with `open` the TV is asked to open it. Needs no Developer Mode.
   */
  askForStore(ip: string, open: boolean, timeoutMs: number): Promise<string | null>;
  /**
   * The TV's own REST answer about the app `id`, TizenShelf or one of APPS_IDS (the core's saysInFront
   * reads it), or null.
   */
  askForApp(ip: string, id: string, timeoutMs: number): Promise<string | null>;
  /** What TizenShelf on the TV answers at READY_PORT, READY_PATH (the core's parseReady reads it), or null. */
  askReady(ip: string, timeoutMs: number): Promise<string | null>;
  /** The version of the TizenShelf this installer carries. */
  version: string;
  /** This computer's address as the TV at `tvIp` sees it. */
  hostIpFor(tvIp: string): string | null;
  /** This device's addresses on the networks a TV can share with it: none from mobile data. */
  addresses(): string[];
  /** Runs one command on the TV's sdbd (the core's sdbShell). */
  sdbShell(
    command: string,
    options: { host: string; timeoutMs: number; attempts?: number }
  ): Promise<string>;
  /** The store widget, unsigned, as bundled into the installer at build time. */
  readWidget(): Promise<Buffer>;
  /** Signs it with the certificate (the core's signCheckedWgt). */
  signWidget(widget: Buffer, identity: SigningIdentity): Promise<Buffer>;
  /** Writes a file under /home/owner/share/tmp/sdk_tools/ on the TV (the core's sdbPush). */
  sdbPush(
    data: Buffer,
    path: string,
    options: {
      host: string;
      timeoutMs: number;
      mode?: number;
      onProgress: (sent: number, total: number) => void;
    }
  ): Promise<void>;
  /** The core's packageCommand, aimed at the TV's address. */
  packageCommand(
    command: string,
    options: { host: string; timeoutMs: number; onOutput?: (text: string) => void }
  ): Promise<{ ok: boolean; code: string | null; line: string }>;
  generateKeyPair(): Promise<{ privateKeyPem: string; publicKeyDer: Buffer }>;
  requestIdentity(options: IdentityRequest): Promise<IdentityFile>;
  now(): Date;
  /** Which addresses of this computer the handoff may be served from; the private LAN ranges by default. */
  allowHost?(ip: string): boolean;
  /** The first wait before a failed push to the TV is tried again, in ms (doubles each time); 1000 by default. */
  pushRetryMs?: number;
  /** Serves a renewal and takes a certificate request: the first exchange. */
  serveHandoff: ServeHandoff;
  /** Serves a certificate with its author key: the second exchange. */
  serveExchange: ServeExchange;
  /** How long the handoff waits for the store to fetch the certificate. */
  handoffWaitMs: number;
  /** How long the store on the TV has to answer with its certificate request; 30 s by default. */
  csrWaitMs?: number;
  /** How long after a finished fetch the store has to acknowledge it. */
  handoffAckMs: number;
  /** How often the Developer Mode check repeats; 0 turns the repeat off. */
  pollMs: number;
  /**
   * Presses `keys` on the TV's remote control (the core's tv-remote sendKeys); resolves with the
   * token to use next time. `onStep`: the TV asks the person, or the keys go; `onKey`: the index of
   * each key once it went; `before`: gets the token just before the first key, and stops it by rejecting.
   */
  sendKeys(
    tvIp: string,
    token: string | null,
    keys: string[],
    onStep: (step: "allow" | "sending") => void,
    onKey?: (index: number) => void,
    before?: (token: string | null) => Promise<void>
  ): Promise<string | null>;
}

/** The certificate in hand; it never goes into the state the page can read. */
export interface Secret {
  identity: SigningIdentity | null;
  /** The certificate whose author key was made in this set-up: it opens no app yet. */
  madeHere?: SigningIdentity | null;
  /** The person said whether the number is the same (exchange.ts). */
  compared?: (same: boolean) => void;
  /** The certificate request of the store on the TV (handoff.ts, askCsr): the next certificate is a renewal. */
  authorCsr?: Buffer | null;
  /** The TizenShelf on this TV gave no certificate request. */
  noCsr?: boolean;
  /** The key kept for this TV, whose certificate no longer serves: the next certificate is for it. */
  keptKey?: KeyPair | null;
  /** The certificate on the key kept for this TV, once unlocked or made: `identity` may be another one. */
  onKept?: SigningIdentity | null;
  /** The TV refused the key kept for it, or the person wants a new one: not used in this set-up. */
  notKept?: boolean;
  /** The person asked to stop the install (install.ts, cancel). */
  cancel?: boolean;
  /** What the TV reported in this step (lock.ts, restartedInStep). */
  boot?: {
    step: StepId;
    /** Its last REST answer: Developer mode and Host PC IP. */
    answer?: string;
    /** How many checks in a row got no answer, while this device was on its network. */
    silent?: number;
    /** It restarted during the step. */
    restarted?: boolean;
    /** Keys were sent to it in the step. */
    asked?: boolean;
  };
  /** When this device last sent keys to the TV (remote.ts): its REST goes silent for a while after. */
  keysAt?: number;
  /** This TV has named an app as the one in front: on others that answer says nothing (remote.ts). */
  namesFront?: boolean;
  /** The TV's duid, once seen: a check that fails clears the state's copy, this stays (find.ts, followTv). */
  duid?: string;
  /** The TV does not answer: since when, and when a search for it at another address last ran (find.ts, followTv). */
  lost?: { since: number; looked: number };
  /**
   * TizenShelf on the TV, asked since the restart (lock.ts, askStore): whether the TV took the request to
   * open it, how often and when that was sent, and since when it says no, or nothing, or the TV is off.
   */
  asked?: {
    opened: boolean;
    tries: number;
    tried: number;
    refused?: number;
    unsaid?: number;
    off?: number;
  };
  /** On its page: what it last said of the TV's own connection (there.ts, checkReady). */
  takes?: boolean;
  /** Since when the last step has had its present answer (lock.ts). */
  lockSince?: { key: string; at: number };
}

export interface Context {
  deps: Deps;
  secret: Secret;
  state(): InstallerState;
  set(patch: Partial<InstallerState>): void;
}

export function initialState(device: Device = "computer"): InstallerState {
  return {
    step: "find",
    device,
    tv: null,
    tvs: [],
    hostIp: null,
    duid: null,
    busy: null,
    identity: null,
    signInUrl: null,
    progress: null,
    rows: [],
    problem: null,
    store: null,
    opening: null,
    refused: false,
    repair: null,
    keeps: false,
    forKept: false,
    keyWaits: false,
    locked: null,
    renews: false,
    compare: null,
    notices: [],
    paused: false,
    firstCheck: false,
    restartSeen: false,
    atOnce: false,
    lockLate: null,
    remote: null,
    remoteFor: null,
    typed: null,
    remoteStop: null
  };
}
