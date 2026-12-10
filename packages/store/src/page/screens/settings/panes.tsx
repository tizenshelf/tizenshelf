// SPDX-License-Identifier: GPL-3.0-only
// The panes of Settings. On the TV they are settings.js, a script of their own that page.js loads
// when Settings opens (index.tsx): few people open Settings, and the panes are a tenth of the page.
// build-page.mjs bundles this file with every module it imports from outside this folder taken
// from page.js (SHARED in index.tsx), so the panes use page.js's own preact, focus and words.

import type { Panes } from "./index";
import { hostWindow } from "../../updater-host";
import { AboutPane } from "./about";
import { CertificatePane } from "./certificate";
import { DeveloperPane } from "./developer";
import { HealthPane } from "./health";
import { LanguagePane } from "./language";
import { UnreviewedPane } from "./unreviewed";
import { UpdatesPane } from "./updates";

declare const TIZENSHELF_PAGE: boolean | undefined;

export const PANES: Panes = {
  updates: UpdatesPane,
  cert: CertificatePane,
  health: HealthPane,
  language: LanguagePane,
  unreviewed: UnreviewedPane,
  dev: DeveloperPane,
  about: AboutPane
};

// settings.js hands its panes to page.js, which loaded it
if (typeof TIZENSHELF_PAGE !== "undefined" && TIZENSHELF_PAGE) {
  const host = hostWindow().__osHost;
  if (host) host.panes = PANES;
}
