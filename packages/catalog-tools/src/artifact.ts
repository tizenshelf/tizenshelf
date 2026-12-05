// SPDX-License-Identifier: GPL-3.0-only
// Downloads a catalog entry's artifact, checks it against the pinned size and hash, and unpacks it.

import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";
import {
  checkImage,
  errors,
  hash,
  readTarGzChecked,
  zip,
  type CatalogEntry
} from "@tizenshelf/core";

const MAX_ARTIFACT_BYTES = 200 * 1024 * 1024;
/**
 * The smallest icon the catalog takes: the store shows an icon at up to 389 px (Home's lit hero
 * icon; the app page's is 264), so a source under 512 px would be enlarged on screen and look soft.
 */
export const ICON_MIN_PX = 512;

export type FetchBytes = (url: string, maxBytes: number, timeoutMs?: number) => Promise<Buffer>;

const DOWNLOAD_TIMEOUT_MS = 120000;

/**
 * An HTTP(S) download that is read as a stream: it stops, and the rest is never
 * read, as soon as more than `maxBytes` arrive, and it gives up after two
 * minutes in all, however slowly the server drips.
 */
export const httpsFetch: FetchBytes = async (url, maxBytes, timeoutMs = DOWNLOAD_TIMEOUT_MS) => {
  const signal = AbortSignal.timeout(timeoutMs);
  let response: Response;
  try {
    response = await fetch(url, { redirect: "follow", signal });
  } catch (error) {
    throw errors.codedError("DOWNLOAD_FAILED", `${url}: ${(error as Error).message}`);
  }
  if (!response.ok || !response.body) {
    throw errors.codedError("DOWNLOAD_FAILED", `${url}: HTTP ${String(response.status)}`);
  }
  const chunks: Buffer[] = [];
  let received = 0;
  try {
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      received += chunk.length;
      if (received > maxBytes) {
        response.body.cancel().catch(() => undefined);
        throw errors.codedError("TOO_LARGE", `${url} is larger than ${String(maxBytes)} bytes`);
      }
      chunks.push(Buffer.from(chunk));
    }
  } catch (error) {
    if ((error as { code?: string }).code === "TOO_LARGE") throw error;
    throw errors.codedError("DOWNLOAD_FAILED", `${url}: ${(error as Error).message}`);
  }
  return Buffer.concat(chunks);
};

/** Whether `data` is what an npm integrity string (sha512-, sha384-, sha256- or sha1- plus base64) says. */
export function integrityMatches(data: Buffer, integrity: string): boolean {
  const match = /^(sha512|sha384|sha256|sha1)-([A-Za-z0-9+/]+={0,2})$/.exec(integrity.trim());
  if (!match) return false;
  return createHash(match[1]).update(data).digest("base64") === match[2];
}

/**
 * Downloads the artifact and rejects with LENGTH_MISMATCH or HASH_MISMATCH
 * unless it is exactly the pinned size and hash. The size is checked first.
 */
export async function downloadArtifact(
  entry: CatalogEntry,
  get: FetchBytes = httpsFetch
): Promise<Buffer> {
  if (entry.artifact.size > MAX_ARTIFACT_BYTES) {
    throw errors.codedError("TOO_LARGE", "The pinned size is above the limit for a package");
  }
  const data = await get(entry.artifact.url, entry.artifact.size + 1);
  if (data.length !== entry.artifact.size) {
    throw errors.codedError("LENGTH_MISMATCH", "The download is not the pinned size");
  }
  hash.verifySha256(data, entry.artifact.sha256);
  return data;
}

/**
 * Downloads the entry's icon, screenshots and art and checks each against its pin, its format and the
 * limits of its kind, as the store does before it shows one. Returns a line per picture.
 */
export async function checkMedia(
  entry: CatalogEntry,
  get: FetchBytes = httpsFetch
): Promise<string[]> {
  const pictures = [
    ...(entry.icon ? [{ pin: entry.icon, kind: "icon" as const }] : []),
    ...(entry.screenshots ?? []).map((pin) => ({ pin, kind: "screenshot" as const })),
    ...(entry.art?.hero ? [{ pin: entry.art.hero, kind: "hero" as const }] : []),
    ...(entry.art?.card ? [{ pin: entry.art.card, kind: "card" as const }] : [])
  ];
  const lines: string[] = [];
  for (const { pin, kind } of pictures) {
    const info = checkImage(await get(pin.url, pin.size + 1), pin, kind);
    if (kind === "icon" && Math.min(info.width, info.height) < ICON_MIN_PX) {
      throw errors.codedError(
        "IMAGE_TOO_SMALL",
        `The icon is ${String(info.width)}x${String(info.height)}; the store shows icons at up to 389 px, so each side must be at least ${String(ICON_MIN_PX)} pixels`
      );
    }
    lines.push(`${kind} ${info.format} ${String(info.width)}x${String(info.height)} ${pin.url}`);
  }
  return lines;
}

function inside(root: string, path: string): string {
  const full = resolve(root, path);
  /* c8 ignore next 3 -- unreachable: the tar and zip readers refuse unsafe names first; kept as a second guard */
  if (full !== root && !full.startsWith(root + sep)) {
    throw errors.codedError("UNSAFE_PATH", "A package file would leave its folder: " + path);
  }
  return full;
}

// The files of a widget archive or a tarball, read the way the TV's store reads
// them before it packs an app.
async function readArtifact(data: Buffer): Promise<Map<string, Buffer>> {
  if (data[0] !== 0x50 || data[1] !== 0x4b) return readTarGzChecked(data);
  await zip.checkArchive(data);
  const files = new Map<string, Buffer>();
  for (const item of zip.readZip(data)) {
    if (!item.directory) files.set(item.name, zip.inflateEntry(item));
  }
  return files;
}

/**
 * Unpacks a widget archive or an npm or GitHub tarball into `outDir`, first
 * folder removed from a tarball. It uses the core's readers, the ones the TV
 * installs with, so the scan, the dynamic run and a reviewer see exactly the
 * files a TV would install: what those readers refuse is refused here too.
 */
export async function unpackArtifact(data: Buffer, outDir: string): Promise<void> {
  const root = resolve(outDir);
  const files = await readArtifact(data);
  mkdirSync(root, { recursive: true });
  for (const [name, bytes] of files) {
    const target = inside(root, name);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes);
  }
}
