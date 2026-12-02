// The installer's state and the things it needs from the outside, so every step can be tested with fakes.
// Written for TizenShelf (GPL-3.0).

import type { SigningIdentity } from "@tizenshelf/core/dist/pkcs12";
import type { IdentityFile, IdentityRequest } from "@tizenshelf/core/dist/samsung-cert";
import type { Tv } from "@tizenshelf/core/dist/tv-discovery";

/** What the installer runs on; the words for "this computer" follow it. */
export type Device = "computer" | "phone";

/** "this computer" or "this phone"; `start` capitalises it for the start of a sentence. */
export function thisDevice(device: Device, start = false): string {
  return (start ? "This " : "this ") + device;
}

export type StepId = "find" | "developer-mode" | "sign-in" | "install" | "handoff" | "done";

export const STEPS: readonly StepId[] = [
  "find",
  "developer-mode",
  "sign-in",
  "install",
  "handoff",
  "done"
];

/** The step a back press returns to, or null where back leaves the installer. */
export function previousStep(step: StepId): StepId | null {
  if (step === "developer-mode") return "find";
  if (step === "sign-in" || step === "install") return "developer-mode";
  return null;
}

/** The same rows, ids and wording as the store's health check shows. */
export interface Row {
  id: "developer-mode" | "install-service" | "certificate";
  ok: boolean;
  detail: string;
}

export interface Problem {
  code: string;
  message: string;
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
  /** What runs now, in words, or null when the installer waits for something. */
  busy: string | null;
  /** The certificate the store will be signed with, or null before there is one. */
  identity: { source: "adopted" | "new"; validUntil: string | null } | null;
  /** Where the Samsung sign-in starts; set while the sign-in step waits. */
  signInUrl: string | null;
  /** TizenBrew Installer's certificate on the TV works and may be chosen instead of a new one. */
  adoptable: boolean;
  progress: { sent: number; total: number } | null;
  rows: Row[];
  problem: Problem | null;
  /** Things the person should read, in order. */
  notices: string[];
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

export interface Deps {
  /** What the installer runs on; "computer" by default. */
  device?: Device;
  /** The folder the progress of each TV is kept in (the OS temp folder). */
  dir: string;
  discover(): Promise<Tv[]>;
  /** The TV's own REST answer at this address, or null. */
  probeTv(ip: string): Promise<Tv | null>;
  /** This computer's address as the TV at `tvIp` sees it. */
  hostIpFor(tvIp: string): string | null;
  /** Runs one command on the TV's sdbd (the core's sdbShell). */
  sdbShell(command: string, options: { host: string; timeoutMs: number }): Promise<string>;
  /** Reads a file under /home/owner/share/ from the TV (the core's sdbPull). */
  sdbPull(path: string, options: { host: string; timeoutMs: number }): Promise<Buffer>;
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
    options: { host: string; timeoutMs: number }
  ): Promise<{ ok: boolean; code: string | null; line: string }>;
  generateKeyPair(): Promise<{ privateKeyPem: string; publicKeyDer: Buffer }>;
  requestIdentity(options: IdentityRequest): Promise<IdentityFile>;
  now(): Date;
  /** Which addresses of this computer the handoff may be served from; the private LAN ranges by default. */
  allowHost?(ip: string): boolean;
  /** The first wait before a failed push to the TV is tried again, in ms (doubles each time); 1000 by default. */
  pushRetryMs?: number;
  /** Samsung's developer CAs (PEM): an adopted certificate must be issued by them; null skips the check. */
  adoptionCas: { author: string; distributor: string } | null;
  serveHandoff: ServeHandoff;
  /** How long the handoff waits for the store to fetch the certificate. */
  handoffWaitMs: number;
  /** How long after a finished fetch the store has to acknowledge it. */
  handoffAckMs: number;
  /** How often the Developer Mode check repeats; 0 turns the repeat off. */
  pollMs: number;
}

/** The certificate in hand; it never goes into the state the page can read. */
export interface Secret {
  identity: SigningIdentity | null;
  /** TizenBrew Installer's certificate, held until the person chooses it or another. */
  adoptable: SigningIdentity | null;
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
    adoptable: false,
    progress: null,
    rows: [],
    problem: null,
    notices: []
  };
}
