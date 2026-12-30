// SPDX-License-Identifier: GPL-3.0-only
// How much of an install is done, as one number for the whole job: the TV's page and the phone's
// page show the same.

/** The download is this much of a job; the file is checked and signed at its end. */
const DOWNLOAD = 0.6;
/** It is whole only once the app is there. */
const NEARLY = 0.99;

/** 0 to 1, from the step and its own percent that the service told. */
export function shareOf(
  entryId: string,
  job: { kind: string; step?: string; percent?: number }
): number {
  const { kind, step } = job;
  // (these install a file that the TV has already)
  const start = kind === "undo" || kind === "repair" || entryId.startsWith("dev-") ? 0 : DOWNLOAD;
  const part = (job.percent ?? 0) / 100;
  if (!step || step === "queued" || step === "ready") return 0;
  if (step === "download") return DOWNLOAD * part;
  if (step === "install") return Math.min(NEARLY, start + (1 - start) * part);
  return start;
}
