// SPDX-License-Identifier: GPL-3.0-only
// Why an install cannot run or did not finish, in words that say what to do. The commonest cause
// gets its own block: the store installs through the TV's own sdbd at 127.0.0.1, which takes
// connections only from the Host PC IP the TV read when it last started, and the installer leaves
// that pointing at the phone. Its words are the installer's last step (packages/installer).

import { h, type ComponentChildren, type VNode } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { HealthRow, StoreState } from "./api";
import { SAME } from "./fail-codes";
import { addStrings, t } from "./i18n";
import type { Failure } from "./state";

addStrings({
  "tv.title": "Point Developer mode back at the TV",
  "tv.body":
    "TizenShelf installs and updates apps through the TV's own address. Until the TV uses it again, TizenShelf cannot install anything.",
  "tv.step1": "On the TV, open Apps. On newer TVs, open App settings in it.",
  "tv.step2":
    "On the remote, press 1 2 3 4 5. In App settings, press 123, type 1 2 3 4 5, then choose Done.",
  "tv.step3": "Leave Developer mode on and enter 127.0.0.1 as the Host PC IP.",
  "tv.step4":
    "Restart the TV: hold the power button on the remote until the TV turns off and on again, about 5 seconds.",
  "tv.again": "Still here after the restart? Set the address again, then restart:",
  "health.needs-restart": "The TV has the right address, but it has not restarted since.",
  "fail.title": "It did not install",
  "fail.remove": "It was not removed",
  "fail.undo": "The update was not undone",
  // an update that had to remove the app first
  "fail.gone": "{name} was removed, but not installed again",
  "fail.SDB_TIMEOUT": "The TV did not answer in time. Try again in a minute.",
  "fail.download":
    "The download did not finish. Check the TV's internet connection, then try again.",
  "fail.SERVER_ERROR": "The app's server did not answer. Try again later.",
  "fail.integrity":
    "The download is not the file the catalog checked, so nothing was installed. Try again later.",
  "fail.INSTALL_REFUSED_AUTHOR":
    "The TV already has this app signed with another certificate. Delete it on the TV (Apps, hold OK on it), then install it here.",
  "fail.INSTALL_REFUSED_CERT":
    "The TV refused TizenShelf's certificate. Run the installer on your phone or computer again.",
  "fail.INSTALL_REFUSED_PLATFORM":
    "This TV's software does not accept the app. Update the TV and try again.",
  "fail.INSTALL_STAGING_FAILED":
    "The TV could not take the file. Free some space on the TV and try again.",
  "fail.NO_IDENTITY":
    "TizenShelf has no certificate on this TV yet. Run the installer on your phone again.",
  "fail.CATALOG_EXPIRED":
    "The catalog is out of date. Connect the TV to the internet, then try again.",
  "fail.CATALOG_LATE": "The app list is out of date. TizenShelf tries again by itself.",
  "fail.BUSY_APP_RUNNING": "The app is open on the TV. Close it, then try again.",
  "fail.INSTALL_UNCONFIRMED":
    "The TV took the app but did not confirm it. Check Apps on the TV, or try again.",
  "fail.VERSION_EXHAUSTED":
    "This app was updated too many times on this TV. Remove it, then install it again.",
  "fail.WRONG_SIGNER":
    "The catalog's signature does not match, so nothing was installed. Try again later.",
  // what is tried before it is approved, or comes from a computer (Testing)
  "fail.TRIAL_BLOCKED": "Its pull request has no app to try. Its maker must correct it first.",
  "fail.TRIAL_VIRUS": "It has no clean virus scan, so it cannot be tried.",
  "fail.TRIAL_NEEDS_TIZEN": "It needs a newer TV than this one.",
  "fail.TRIAL_WITHDRAWN": "This version was withdrawn. Wait for a new build.",
  "fail.TRIAL_GONE": "Its pull request does not wait any more. Choose another app.",
  "fail.TRIAL_NAME_TAKEN": "Another app on this TV has its name. Remove that one first.",
  "fail.TRIAL_HOLDS_NAME":
    "An app that you try has this name. Remove it in Testing, then try again.",
  "fail.TRIAL_OTHER_APP": "The app on this TV is from another maker. Remove it first.",
  "fail.PACKAGE_NAME_TAKEN": "Another app on this TV has its name, so nothing was installed.",
  "fail.PREVIEW_INVALID": "Its entry has a mistake. Its maker must correct it first.",
  "fail.TESTING_OFF": "Testing is off. Turn it on in Settings, For developers.",
  "fail.DEVTOOLS_FAILED": "The TV opened no DevTools. Close the app, then try again.",
  "fail.UNDO_REVOKED": "The earlier version was withdrawn. Update the app instead.",
  "withdrawn.title": "This version was withdrawn",
  "withdrawn.update": "Update it now, or remove it from the TV.",
  "withdrawn.remove": "No safe version is offered yet. Remove it from the TV until one is."
});

/** The TV's sdbd refused or closed the store's connection: the Host PC IP is not the TV. */
export const refusedBy = (code: string | undefined): boolean =>
  code === "SDB_UNREACHABLE" || code === "SDB_CLOSED";

/** An install or an update failed. (One that could not be removed or undone is there and works.) */
export const notInstalled = (f: Failure | undefined): boolean =>
  f !== undefined && f.kind !== "remove" && f.kind !== "undo";

/** What did not happen, as a title. */
export const failTitle = (f: Failure | undefined): string =>
  t(f && !notInstalled(f) ? "fail." + f.kind : "fail.title");

/** Whether the health rows say the TV takes the store's own connection. */
export const tvFromRows = (rows: HealthRow[]): boolean =>
  !rows.some((r) => (r.id === "developer-mode" || r.id === "install-service") && !r.ok);

/** The sentence for a failed job's code; the generic one only for a cause the service cannot name. */
export function failText(code: string): string {
  const key = "fail." + (SAME[code] ?? code);
  return t(key) === key ? t("notice.failed") : t(key);
}

/** How often a step that waits for the TV asks it again. */
const WATCH_MS = 5000;

/** Asks for the health rows every WATCH_MS while `on`, one question at a time; no answer tells nothing. */
export function useTvWatch(
  on: boolean,
  health: () => Promise<HealthRow[]>,
  told: (rows: HealthRow[]) => void
): void {
  // the timer outlives a render: it calls what the last one gave
  const latest = useRef({ health, told });
  latest.current = { health, told };
  useEffect(() => {
    if (!on) return undefined;
    let asking = false;
    const timer = setInterval(() => {
      if (asking) return;
      asking = true;
      void latest.current
        .health()
        .then(
          (rows) => {
            latest.current.told(rows);
          },
          () => undefined
        )
        .then(() => {
          asking = false;
        });
    }, WATCH_MS);
    return () => {
      clearInterval(timer);
    };
  }, [on]);
}

export interface TvRefuses {
  refuses: boolean;
  /** Its address is right: only the restart is missing. */
  restart: boolean;
  check: () => void;
}

/**
 * Whether the TV refuses the store's connection: what the service's last health check said, until
 * it is checked again here, by the person or (while `watching`) by itself.
 */
export function useTvRefuses(
  state: StoreState | null,
  health: () => Promise<HealthRow[]>,
  watching: boolean
): TvRefuses {
  const [checked, setChecked] = useState<{ refuses: boolean; restart: boolean } | null>(null);
  const told = (rows: HealthRow[]): void => {
    setChecked({
      refuses: !tvFromRows(rows),
      restart: rows.some((row) => row.code === "needs-restart")
    });
  };
  useTvWatch(watching, health, told);
  const last = state?.tv;
  return {
    ...(checked ?? {
      refuses: last?.takes === false,
      restart: last?.takes === false && last.restart
    }),
    check: () => {
      // no answer: what was known stays
      health().then(told, () => undefined);
    }
  };
}

const ADDRESS = "127.0.0.1";
/** The one thing to type stands out in its step. */
function withAddress(text: string): ComponentChildren {
  const at = text.indexOf(ADDRESS);
  if (at < 0) return text;
  return [text.slice(0, at), <b key="ip">{ADDRESS}</b>, text.slice(at + ADDRESS.length)];
}

/**
 * The four acts that point Developer Mode back at the TV. With `restart` its address is right, so the
 * restart comes first; the others follow for a TV whose dialog was changed after it started.
 */
export function TvSteps(props: { restart?: boolean }): VNode {
  const steps = (
    <ol>
      {(props.restart ? [1, 2, 3] : [1, 2, 3, 4]).map((n) => (
        <li key={n}>{withAddress(t("tv.step" + String(n)))}</li>
      ))}
    </ol>
  );
  if (!props.restart) return steps;
  return (
    <div>
      <p class="first">{t("tv.step4")}</p>
      <p class="again">{t("tv.again")}</p>
      {steps}
    </div>
  );
}

/** What to do about a withdrawn version: update when a newer one is offered, else remove. */
export const withdrawnAdvice = (canUpdate: boolean): string =>
  t(canUpdate ? "withdrawn.update" : "withdrawn.remove");
