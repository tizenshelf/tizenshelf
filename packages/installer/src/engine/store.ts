// SPDX-License-Identifier: GPL-3.0-only
// What the installer remembers of each TV in the OS temp folder, so a reopened page resumes where the install was.
// A disk that takes nothing more does not stop the work: what is not kept is asked again after a restart.

import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { certificateDeviceIds } from "@tizenshelf/core/dist/device";
import { sha256Hex } from "@tizenshelf/core/dist/hash";
import { parseCertificate } from "@tizenshelf/core/dist/x509";
import type { Tv } from "@tizenshelf/core/dist/tv-discovery";
import type { SigningIdentity } from "@tizenshelf/core/dist/pkcs12";
import type { Context, InstallerState, StepId } from "./types";

interface Saved {
  v: 1;
  step: StepId;
  tv: Tv;
  hostIp: string | null;
  duid?: string | null;
  /** The TV got a renewed certificate: nothing was installed. */
  renewal?: boolean;
  /** What the person chose for a TizenShelf already on the TV (repair.ts). */
  repair?: InstallerState["repair"];
}

/** The folder of one TV below `root`; the address is the only thing in its name. */
function tvDir(root: string, ip: string): string {
  return path.join(root, "tv-" + ip.replace(/[^0-9a-f:.]/gi, "_").replace(/[:.]/g, "-"));
}

/** Runs `keep`; false when the disk did not take it. */
function help(keep: () => void): boolean {
  try {
    keep();
    return true;
  } catch {
    return false;
  }
}

export function save(root: string, state: InstallerState): void {
  if (!state.tv) return;
  const dir = tvDir(root, state.tv.ip);
  const saved: Saved = {
    v: 1,
    step: state.step,
    tv: state.tv,
    hostIp: state.hostIp,
    duid: state.duid,
    renewal: state.identity?.renewal,
    repair: state.repair
  };
  const file = path.join(dir, "state.json");
  help(() => {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(file + ".part", JSON.stringify(saved), { mode: 0o600 });
    fs.renameSync(file + ".part", file);
  });
}

/**
 * The TV at `from` is at `to` now: what was kept for it goes along, and takes the place of what was
 * kept for the TV that had that address before.
 */
export function moveTv(root: string, from: string, to: string): void {
  const [old, now] = [tvDir(root, from), tvDir(root, to)];
  for (const dir of [old, now]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const name of fs.readdirSync(now)) fs.rmSync(path.join(now, name));
  for (const name of fs.readdirSync(old)) fs.renameSync(path.join(old, name), path.join(now, name));
}

/** Remembers the TV that was set up, by its own id where it has one: its address may change. */
export function rememberTv(root: string, tv: Tv): void {
  help(() => {
    fs.writeFileSync(path.join(root, "last-tv"), tv.id ?? tv.ip, { mode: 0o600 });
  });
}

/** Whether this is the TV that this device set up last. */
export function isLastTv(root: string, tv: Tv): boolean {
  try {
    return fs.readFileSync(path.join(root, "last-tv"), "utf8") === (tv.id ?? tv.ip);
  } catch {
    return false;
  }
}

/** What stays on disk after this long is a leftover, and goes. */
// Short: the certificate and its key sit side by side here until the store has them.
export const KEEP_MS = 6 * 60 * 60 * 1000;
// "installed": the certificate kept here has installed TizenShelf on this TV. It goes with the certificate.
const SECRET_FILES = ["identity.json", "identity.key", "installed"];

/** Deletes the progress and the certificate files of any TV older than KEEP_MS. */
export function cleanOld(root: string, now: number): void {
  let names: string[];
  try {
    names = fs.readdirSync(root);
  } catch {
    return;
  }
  for (const name of names) {
    const dir = path.join(root, name);
    try {
      if (now - fs.statSync(path.join(dir, "state.json")).mtimeMs <= KEEP_MS) continue;
    } catch {
      // no state file: the secrets, if any, are judged by their own age below
    }
    for (const file of ["state.json", ...SECRET_FILES]) {
      try {
        if (now - fs.statSync(path.join(dir, file)).mtimeMs > KEEP_MS) {
          fs.rmSync(path.join(dir, file), { force: true });
        }
      } catch {
        // not there
      }
    }
  }
}

/** The state of the TV that was worked on last and is not done, or null. */
export function resume(root: string): Saved | null {
  let best: { saved: Saved; time: number } | null = null;
  let names: string[];
  try {
    names = fs.readdirSync(root);
  } catch {
    return null;
  }
  for (const name of names) {
    const file = path.join(root, name, "state.json");
    try {
      const saved = JSON.parse(fs.readFileSync(file, "utf8")) as Partial<Saved>;
      const time = fs.statSync(file).mtimeMs;
      if (
        saved.v === 1 &&
        saved.tv &&
        saved.step &&
        saved.step !== "done" &&
        (!best || time > best.time)
      ) {
        best = { saved: saved as Saved, time };
      }
    } catch {
      // a folder without readable progress is not a TV in progress
    }
  }
  return best ? best.saved : null;
}

interface PlainKey {
  key: string;
  chain: string[];
}
/** The certificate as the store reads a handoff: PEM keys and base64 chains. */
export interface PlainIdentity {
  author: PlainKey;
  distributor: PlainKey;
}

function wrap(key: SigningIdentity["author"]): PlainKey {
  return { key: key.keyPem, chain: key.chain.map((der) => der.toString("base64")) };
}

function unwrap(key: PlainKey): SigningIdentity["author"] {
  return { keyPem: key.key, chain: key.chain.map((text) => Buffer.from(text, "base64")) };
}

export function toPlain(identity: SigningIdentity): PlainIdentity {
  return { author: wrap(identity.author), distributor: wrap(identity.distributor) };
}

/** A certificate without an author key: it renews the one of the store on the TV, which keeps the key. */
export function isRenewal(identity: SigningIdentity): boolean {
  return identity.author.keyPem === "";
}

/** What the store takes in a handoff (the store's identity-store.ts): a renewal says so and has no author key. */
export function toHandoff(identity: SigningIdentity): object {
  const plain = toPlain(identity);
  return isRenewal(identity)
    ? { renewal: true, author: { chain: plain.author.chain }, distributor: plain.distributor }
    : plain;
}

export function fromPlain(plain: PlainIdentity): SigningIdentity {
  return { author: unwrap(plain.author), distributor: unwrap(plain.distributor) };
}

// The certificate waits in the temp folder under AES-256-GCM. The key is a random file next to it: no keychain
// exists on every system, so this only keeps the private keys from sitting in the clear. Both files are owner-only
// and go together after success, six hours later (cleanOld), or when a new certificate is chosen.
function readKey(dir: string): Buffer | null {
  const file = path.join(dir, "identity.key");
  try {
    const key = Buffer.from(fs.readFileSync(file, "utf8"), "base64");
    if (key.length === 32) return key;
  } catch {
    // none yet
  }
  return null;
}

function keyFor(dir: string): Buffer {
  const found = readKey(dir);
  if (found) return found;
  const key = crypto.randomBytes(32);
  fs.writeFileSync(path.join(dir, "identity.key"), key.toString("base64"), { mode: 0o600 });
  return key;
}

/**
 * Keeps a certificate made for this TV in its temp folder until the store has it. When the disk does
 * not take it, none is kept: an older one is not for the key in hand.
 */
export function saveIdentity(root: string, ip: string, identity: SigningIdentity): void {
  const dir = tvDir(root, ip);
  const file = path.join(dir, "identity.json");
  const kept = help(() => {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const key = keyFor(dir);
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
    const data = Buffer.concat([
      cipher.update(JSON.stringify(toPlain(identity)), "utf8"),
      cipher.final()
    ]);
    fs.rmSync(path.join(dir, "installed"), { force: true });
    fs.writeFileSync(
      file + ".part",
      JSON.stringify({
        v: 1,
        iv: iv.toString("base64"),
        tag: cipher.getAuthTag().toString("base64"),
        data: data.toString("base64")
      }),
      { mode: 0o600 }
    );
    fs.renameSync(file + ".part", file);
  });
  if (!kept)
    help(() => {
      forgetIdentity(root, ip);
    });
}

export function loadIdentity(root: string, ip: string): SigningIdentity | null {
  const dir = tvDir(root, ip);
  try {
    const key = readKey(dir);
    if (!key) return null;
    const sealed = JSON.parse(fs.readFileSync(path.join(dir, "identity.json"), "utf8")) as {
      iv: string;
      tag: string;
      data: string;
    };
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(sealed.iv, "base64"));
    decipher.setAuthTag(Buffer.from(sealed.tag, "base64"));
    const text = Buffer.concat([
      decipher.update(Buffer.from(sealed.data, "base64")),
      decipher.final()
    ]).toString("utf8");
    return fromPlain(JSON.parse(text) as PlainIdentity);
  } catch {
    return null;
  }
}

export function forgetIdentity(root: string, ip: string): void {
  for (const name of SECRET_FILES) fs.rmSync(path.join(tvDir(root, ip), name), { force: true });
}

// While a TV may read a certificate with its author key (exchange.ts): its address and its id.
const GIVEN_FILE = "given";
interface Given {
  ip: string;
  duid: string;
}

/** Notes that a certificate with its author key is about to be given to this TV; false when it cannot. */
export function noteGiven(root: string, ip: string, duid: string): boolean {
  const dir = tvDir(root, ip);
  return help(() => {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(dir, GIVEN_FILE), JSON.stringify({ ip, duid }), { mode: 0o600 });
  });
}

export function clearGiven(root: string, ip: string): void {
  fs.rmSync(path.join(tvDir(root, ip), GIVEN_FILE), { force: true });
}

/** The TVs that an installer was giving a certificate to when it was ended. */
export function leftGiven(root: string): Given[] {
  const left: Given[] = [];
  help(() => {
    for (const name of fs.readdirSync(root)) {
      help(() => {
        const note = fs.readFileSync(path.join(root, name, GIVEN_FILE), "utf8");
        left.push(JSON.parse(note) as Given);
      });
    }
  });
  return left;
}

/** Notes that the certificate kept for this TV has installed TizenShelf on it, or that it did not. */
export function markInstalled(root: string, ip: string, installed = true): void {
  const file = path.join(tvDir(root, ip), "installed");
  // Without the note the person is asked before an install over it, no more.
  help(() => {
    if (installed) fs.writeFileSync(file, "", { mode: 0o600 });
    else fs.rmSync(file, { force: true });
  });
}

/** Whether the TizenShelf on this TV was installed with the certificate kept here. */
export function installedHere(root: string, ip: string): boolean {
  try {
    fs.statSync(path.join(tvDir(root, ip), "installed"));
    return true;
  } catch {
    return false;
  }
}

/** The public key (DER) in the author certificate. */
export function authorKey(identity: SigningIdentity): Buffer {
  return parseCertificate(identity.author.chain[0]).publicKey;
}

/**
 * Keeps the certificate that this TV took, for its next set-up (types.ts, Keys): with the same author
 * key, TizenShelf and its apps take updates and keep their data. A renewal is kept beside its key.
 */
export async function keepKey(ctx: Context, identity: SigningIdentity): Promise<void> {
  const { keys } = ctx.deps;
  const { duid } = ctx.secret;
  if (!keys || !duid) return;
  const text = JSON.stringify(toPlain(identity));
  if (!isRenewal(identity)) {
    ctx.secret.onKept = identity;
    ctx.secret.notKept = false;
  }
  try {
    const author = sha256Hex(authorKey(identity));
    await keys[isRenewal(identity) ? "renew" : "save"](duid, text, author);
  } catch {
    // What is not kept costs a sign-in and the apps' data at the next set-up, not this one.
    return;
  }
  // The one without a lock is needed no more: a set-up cut short goes on with the kept key.
  const { tv } = ctx.state();
  if (!tv || isRenewal(identity)) return;
  forgetIdentity(ctx.deps.dir, tv.ip);
  markInstalled(ctx.deps.dir, tv.ip);
}

/** The certificate kept for this TV, with its latest renewal; null when there is none, or why it cannot be used. */
export async function keptKey(ctx: Context): Promise<SigningIdentity | "locked" | "gone" | null> {
  const { duid } = ctx.secret;
  if (!ctx.deps.keys || !duid || ctx.secret.notKept) return null;
  try {
    const texts = await ctx.deps.keys.load(duid);
    if (typeof texts === "string") return texts;
    const [kept, renewal] = texts.map((text) => fromPlain(JSON.parse(text) as PlainIdentity)) as (
      SigningIdentity | undefined
    )[];
    if (!kept) return null;
    const named = certificateDeviceIds(kept.distributor.chain[0]);
    if (named.length && !named.includes(duid)) return null;
    // Another device may have given the TV a new key since: the renewal is for that one then.
    if (!renewal || !authorKey(renewal).equals(authorKey(kept))) return kept;
    return {
      author: { keyPem: kept.author.keyPem, chain: renewal.author.chain },
      distributor: renewal.distributor
    };
  } catch {
    return null;
  }
}

/** What this set-up knew of keys leaves the memory: it is over, or another TV is chosen. */
export function clearSecrets(ctx: Context): void {
  const { secret } = ctx;
  secret.notKept = false;
  secret.identity = secret.madeHere = secret.onKept = secret.keptKey = secret.authorCsr = null;
}

/** Whether this device keeps a key for this TV. */
export function hasKey(ctx: Context): boolean {
  return !ctx.secret.notKept && !!ctx.secret.duid && ctx.deps.keys?.has(ctx.secret.duid) === true;
}

/** Whether the certificate in hand is on the key kept for this TV: what the TV says of it is about that key. */
export function onKeptKey(ctx: Context): boolean {
  return !!ctx.secret.identity && ctx.secret.identity === ctx.secret.onKept;
}

/**
 * The key kept for this TV is of no use in this set-up: the TV refused it, or the person wants a new one.
 * It stays kept until the TV took another: one answer of a TV is no proof.
 */
export function leaveKey(ctx: Context): void {
  ctx.secret.keptKey = null;
  ctx.secret.onKept = null;
  ctx.secret.notKept = true;
}

/** The key of this TV is not to be used again: others may have it, or it can never be opened. */
export function forgetKey(ctx: Context): void {
  leaveKey(ctx);
  if (ctx.secret.duid) ctx.deps.keys?.forget(ctx.secret.duid);
}

/**
 * The token the TV's remote control gave this device. It is kept apart from the progress and is
 * not cleaned with it: with it, the TV does not ask the person again.
 */
export function loadRemoteToken(root: string, ip: string): string | null {
  try {
    const token = fs.readFileSync(path.join(tvDir(root, ip), "remote-token"), "utf8");
    return /^[0-9A-Za-z]{1,64}$/.test(token) ? token : null;
  } catch {
    return null;
  }
}

export function saveRemoteToken(root: string, ip: string, token: string): void {
  const dir = tvDir(root, ip);
  help(() => {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(dir, "remote-token"), token, { mode: 0o600 });
  });
}
