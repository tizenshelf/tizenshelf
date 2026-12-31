// SPDX-License-Identifier: GPL-3.0-only
// Which workflow a native app comes from, as the catalog's scripts/origin.sh found it: GitHub signed
// the build ("attestation"), or recorded that the workflow put the file into the release ("upload").
// The app's machine code cannot be read in full, so its source must be known instead.

export type Origin =
  | {
      status: "workflow";
      proof: "attestation" | "upload";
      repository: string;
      workflow: string;
      ref: string;
      run: string;
    }
  | { status: "unknown"; why: string };

const MAX_TEXT = 500;

/** The origin in the file of origin.sh; throws when it is not one. */
export function readOrigin(value: unknown): Origin {
  const found = value as Record<string, unknown> | null;
  const text = (field: string): string => {
    const one = found?.[field];
    if (typeof one !== "string" || one === "" || one.length > MAX_TEXT)
      throw new Error(`the origin has no ${field}`);
    return one;
  };
  const status = text("status");
  if (status === "unknown") return { status, why: text("why") };
  if (status !== "workflow") throw new Error("the origin has an unknown status");
  const proof = text("proof");
  if (proof !== "attestation" && proof !== "upload")
    throw new Error("the origin has an unknown proof");
  return {
    status,
    proof,
    repository: text("repository"),
    workflow: text("workflow"),
    ref: text("ref"),
    run: text("run")
  };
}
