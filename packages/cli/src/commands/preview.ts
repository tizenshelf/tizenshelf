// SPDX-License-Identifier: GPL-3.0-only
// tizenshelf preview: shows a catalog entry file on a TV before the entry is in the catalog.

// The store on the TV checks the entry as the catalog does and shows it on its own app page, where
// it can be tried. The TV keeps the entry until it restarts.

import { readFileSync } from "node:fs";
import { validateEntry } from "@tizenshelf/core";
import { parseArgs, target } from "../flags.js";
import { connectTv, type TvDeps } from "../tv.js";

/** `tizenshelf preview ENTRY [--tv ADDRESS] [--code CODE]`. */
export async function previewCommand(
  args: string[],
  out: (line: string) => void,
  deps: TvDeps = {}
): Promise<number> {
  const parsed = parseArgs(args, ["tv", "code"]);
  // the catalog's own check first: a mistake is named here, not after a trip to the TV
  const entry = validateEntry(JSON.parse(readFileSync(target(parsed, "preview"), "utf8")));
  const tv = await connectTv(
    { tv: parsed.flags.get("tv"), code: parsed.flags.get("code") },
    out,
    deps
  );
  await tv.ask("POST", "/computer/preview", { entry });
  out(`"${entry.name}" is on the TV, not in the catalog, until the TV restarts`);
  return 0;
}
