// SPDX-License-Identifier: GPL-3.0-only
// The help for a failure or a health check row: a QR code that opens its own section of the
// troubleshooting page on a phone.

import { h, type VNode } from "preact";
import { addCss } from "./css";
import { SAME } from "./fail-codes";
import type { TvRefusal } from "./state-types";
import { addStrings, t } from "./i18n";
import { Qr } from "./search-qr";
import { ev, type } from "./tokens";

addStrings({
  "help.scan": "Help on your phone",
  "help.scanAll": "Help on your phone has a code for each problem.",
  "help.lead": "Scan a code with your phone's camera. It opens the help for that problem."
});

addCss(
  ".ap-help{flex:none;width:240px;margin-left:64px}" +
    ".ap-help em{display:block;margin-top:16px;font-style:normal;font-size:" +
    String(type.secondary) +
    "px;line-height:1.35;color:" +
    ev.muted +
    "}"
);

export const WEBSITE = "https://tizenshelf.github.io/tizenshelf/";
const PAGE = WEBSITE + "docs/troubleshooting.html#";

/** The section of docs/troubleshooting.md for each `fail.<key>` (after SAME) and SDB refusal. */
export const FAIL_HELP: Record<string, string | undefined> = {
  SDB_UNREACHABLE: "point-developer-mode-back-at-the-tv",
  SDB_CLOSED: "point-developer-mode-back-at-the-tv",
  SDB_TIMEOUT: "tv-does-not-answer",
  download: "download",
  SERVER_ERROR: "app-server",
  integrity: "not-the-checked-file",
  INSTALL_REFUSED_AUTHOR: "other-certificate",
  INSTALL_REFUSED_CERT: "tv-refused-certificate",
  INSTALL_REFUSED_PLATFORM: "tv-software",
  INSTALL_STAGING_FAILED: "free-space",
  NEEDS_TIZEN: "tv-software",
  NO_FILE_FOR_TV: "tv-software",
  CLOCK_WRONG: "tv-clock",
  NO_IDENTITY: "no-certificate",
  CATALOG_EXPIRED: "catalog",
  CATALOG_LATE: "catalog",
  BUSY_APP_RUNNING: "close-the-app",
  JOB_RUNNING: "close-the-app",
  INSTALL_UNCONFIRMED: "not-confirmed",
  CUT_OFF: "cut-off",
  VERSION_EXHAUSTED: "updated-too-often",
  WRONG_SIGNER: "signature",
  UNDO_REVOKED: "withdrawn",
  UPDATE_ROLLED_BACK: "previous-version-back",
  TRIAL_BLOCKED: "an-app-that-you-try",
  TRIAL_VIRUS: "an-app-that-you-try",
  TRIAL_NEEDS_TIZEN: "tv-software",
  TRIAL_WITHDRAWN: "withdrawn",
  TRIAL_GONE: "an-app-that-you-try",
  PREVIEW_INVALID: "an-app-that-you-try",
  TESTING_OFF: "an-app-that-you-try",
  TRIAL_NAME_TAKEN: "same-name",
  TRIAL_HOLDS_NAME: "same-name",
  TRIAL_OTHER_APP: "same-name",
  PACKAGE_NAME_TAKEN: "same-name",
  DEVTOOLS_FAILED: "devtools"
};

/** The section for each health check row that is not fine. */
export const HEALTH_HELP: Record<string, string | undefined> = {
  "developer-mode": "point-developer-mode-back-at-the-tv",
  "install-service": "point-developer-mode-back-at-the-tv",
  "free-space": "free-space",
  certificate: "certificate",
  catalog: "catalog",
  "shared-copy": "shared-copy",
  withdrawn: "withdrawn",
  "self-update": "store-update",
  tampered: "older-copies",
  handoff: "handover",
  downgrade: "store-version"
};

// a cause the page has no words for goes to the start of the store's section
export const failHelp = (code: string): string =>
  PAGE + (FAIL_HELP[SAME[code] ?? code] ?? "the-store");
export const healthHelp = (id: string): string => PAGE + (HEALTH_HELP[id] ?? "the-store");

/**
 * What a phone opens while the TV refuses installs: the site's page that opens the installer at this
 * TV. The address comes after the "#", which the phone does not send to the site.
 */
export const tvHelp = (tv: TvRefusal | null): string =>
  tv?.address ? WEBSITE + "tv/#" + tv.address : failHelp("SDB_UNREACHABLE");

/** The code for a phone, with "Help on your phone" under it unless `quiet`. */
export function HelpCode(props: { url: string; size?: number; quiet?: boolean }): VNode {
  const size = props.size ?? 240;
  return (
    <div class="ap-help" style={{ width: String(size) + "px" }}>
      <Qr text={props.url} size={size} />
      {props.quiet ? null : <em>{t("help.scan")}</em>}
    </div>
  );
}
