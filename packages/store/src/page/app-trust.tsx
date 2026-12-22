// SPDX-License-Identifier: GPL-3.0-only
// What a person has to know before Install, beside how the app was checked: the strongest access
// that calls for a warning, in one short sentence. The rest stays on the second screen ("What it
// can reach", "How it was checked").

import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import { addStrings, t } from "./i18n";
import { accessFor } from "./privileges";

addStrings({
  "trust.debugger": "Its debugger is open to your home network while it runs."
});

/** The debugger, a port of its own or a warned access (money, your own files); null without any. */
export function warningOf(e: CatalogEntry): string | null {
  if (e.debugStart) return t("trust.debugger");
  if (e.effects?.includes("listens")) return t("app.fx.listensDetail");
  return e.privileges.map(accessFor).find((access) => access.warn)?.detail ?? null;
}
