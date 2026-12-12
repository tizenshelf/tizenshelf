// SPDX-License-Identifier: GPL-3.0-only
// Screenshots that TizenShelf makes itself when a project shows none: frames of the app running
// in the Tizen emulator at 1920x1080. Each is marked `by: "tizenshelf"` in the entry.

import { createHash } from "node:crypto";
import { rmSync } from "node:fs";
import {
  catalog,
  imageInfo,
  validateEntry,
  type CatalogEntry,
  type ScreenshotPin
} from "@tizenshelf/core";
import { siteModOf, writeWidget } from "./dynamic-run.js";

/** How many screenshots an entry should have; frames fill up to this. */
export const WANTED_SCREENSHOTS = 3;
const FIRST_FRAME_MS = 8000;
const FRAME_GAP_MS = 6000;
// A frame this small is a blank or a plain loading screen (measured: a blank page 13 KB,
// a sparse screen of text 36 KB); a check of the picture's content would need a decoder.
const MIN_FRAME_BYTES = 20 * 1024;

export interface FramesResult {
  entryId: string;
  artifactSha256: string;
  /** JPEG frames, base64. */
  frames: string[];
}

/** Starts the widget once and takes `count` frames a few seconds apart. Runs the package's code: jail it. */
export async function captureFrames(input: {
  entry: CatalogEntry;
  widgetFiles: Map<string, Buffer>;
  count: number;
  executablePath?: string;
  /** Waits before the first frame and between frames; a test shortens them. */
  firstMs?: number;
  gapMs?: number;
}): Promise<FramesResult> {
  const { launchTv } = await import("@tizenshelf/tizen-emulator");
  const dir = writeWidget(input.widgetFiles);
  const frames: string[] = [];
  try {
    const tv = await launchTv({
      widgetDir: dir,
      profile: "tizen-9",
      record: { network: false, cpu: false },
      executablePath: input.executablePath,
      siteMod: siteModOf(input.entry, input.widgetFiles)
    });
    try {
      for (let i = 0; i < input.count; i += 1) {
        await new Promise((done) =>
          setTimeout(
            done,
            i === 0 ? (input.firstMs ?? FIRST_FRAME_MS) : (input.gapMs ?? FRAME_GAP_MS)
          )
        );
        const shot = await tv.page.screenshot({ type: "jpeg", quality: 80 });
        frames.push(Buffer.from(shot).toString("base64"));
      }
    } finally {
      await tv.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return { entryId: input.entry.id, artifactSha256: input.entry.artifact.sha256, frames };
}

/**
 * Takes frames from a run as data and adds the usable ones to the entry, up to WANTED_SCREENSHOTS
 * in all: a 1920x1080 JPEG within the screenshot limit, not blank, not a copy of another. Each
 * gets `baseUrl/<id>/<n>.jpg`, where the caller stores the returned files.
 */
export function addFrames(
  entry: CatalogEntry,
  value: unknown,
  baseUrl: string
): { entry: CatalogEntry; files: { name: string; data: Buffer }[] } {
  const result = value as Partial<FramesResult> | null;
  if (
    !result ||
    Object.keys(result).sort().join() !== "artifactSha256,entryId,frames" ||
    result.entryId !== entry.id ||
    result.artifactSha256 !== entry.artifact.sha256 ||
    !Array.isArray(result.frames)
  ) {
    throw new Error("The frames are not about this entry and its package");
  }
  if (!/^https:\/\/[A-Za-z0-9._~%/-]{1,300}$/.test(baseUrl)) throw new Error("Bad --base-url");
  const shots: ScreenshotPin[] = [...(entry.screenshots ?? [])];
  const files: { name: string; data: Buffer }[] = [];
  const seen = new Set(shots.map((shot) => shot.sha256));
  for (const frame of result.frames.slice(0, 10)) {
    if (shots.length >= WANTED_SCREENSHOTS) break;
    if (typeof frame !== "string" || frame.length > ((catalog.SCREENSHOT_MAX_BYTES + 2) / 3) * 4)
      continue;
    const data = Buffer.from(frame, "base64");
    if (data.length < MIN_FRAME_BYTES || data.length > catalog.SCREENSHOT_MAX_BYTES) continue;
    try {
      const info = imageInfo(data);
      if (info.format !== "jpeg" || info.width !== 1920 || info.height !== 1080) continue;
    } catch {
      continue;
    }
    const sha256 = createHash("sha256").update(data).digest("hex");
    if (seen.has(sha256)) continue;
    seen.add(sha256);
    const name = `${entry.id}/${String(files.length + 1)}.jpg`;
    files.push({ name, data });
    shots.push({ url: `${baseUrl}/${name}`, sha256, size: data.length, by: "tizenshelf" });
  }
  return {
    entry: validateEntry({ ...entry, ...(shots.length ? { screenshots: shots } : {}) }),
    files
  };
}
