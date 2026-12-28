// SPDX-License-Identifier: GPL-3.0-only
// Why an install cannot run or did not finish, in words that say what to do. The commonest cause
// gets its own block: the store installs through the TV's own sdbd at 127.0.0.1, which takes
// connections only from the Host PC IP the TV read when it last started, and the installer leaves
// that pointing at the phone. Its words are the installer's last step (packages/installer).

import { h, type ComponentChildren, type VNode } from "preact";
import { useEffect, useRef } from "preact/hooks";
import type { HealthRow, StoreState, TvRefusal } from "./api";
import { SAME } from "./fail-codes";
import { addStrings, t } from "./i18n";
import type { Failure } from "./state";

addStrings({
  "tv.title": "Point Developer mode back at the TV",
  "tv.body":
    "Developer mode has another address, or another program, such as TizenBrew, holds the connection.",
  "tv.step1": "On the TV, open Apps. On newer TVs, open App settings in it.",
  "tv.step2":
    "On the remote, press 1 2 3 4 5. In App settings, press 123, type 1 2 3 4 5, then choose Done.",
  "tv.step3": "Leave Developer mode on and enter 127.0.0.1 as the Host PC IP.",
  // (while it is off)
  "tv.step3.off": "Turn Developer mode on and enter 127.0.0.1 as the Host PC IP.",
  "tv.step4":
    "Restart the TV: hold the power button on the remote until the TV turns off and on again, about 5 seconds.",
  "tv.again": "Still here after the restart? Set the address again, then restart:",
  "tv.not": "The TV does not allow installs",
  "tv.allow": "Allow installs",
  "health.needs-restart":
    "The TV has the right address, but it has not restarted since. Or another program, such as TizenBrew, holds the connection.",
  "fail.title": "It did not install",
  // (an update: the app is on the TV as it was)
  "updater.failed": "The update did not finish",
  "fail.remove": "It was not removed",
  "fail.undo": "The update was not undone",
  // an update that had to remove the app first
  "fail.gone": "{name} was removed, but not installed again",
  "fail.CUT_OFF": "It was cut off before the end. Try again.",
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
    "This TV's software does not accept the app. It needs a newer TV.",
  "fail.NEEDS_TIZEN": "It needs a newer TV than this one.",
  "fail.CLOCK_WRONG":
    "The TV's clock is wrong. Set the date and time in the TV's settings, then try again.",
  "fail.INSTALL_STAGING_FAILED":
    "The TV could not take the file. Free some space on the TV and try again.",
  "fail.NO_IDENTITY":
    "TizenShelf has no certificate on this TV yet. Run the installer on your phone again.",
  "fail.CATALOG_EXPIRED":
    "The catalog is out of date. Connect the TV to the internet, then try again.",
  "fail.CATALOG_LATE": "The app list is out of date. TizenShelf tries again by itself.",
  "fail.JOB_RUNNING": "The TV is still busy with this app. Try again when it is done.",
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
  // TizenShelf's own update
  "fail.UPDATE_ROLLED_BACK": "The new version did not start. The previous version is back.",
  "fail.UNDO_REVOKED": "The earlier version was withdrawn. Update the app instead.",
  "withdrawn.title": "This version was withdrawn",
  "withdrawn.update": "Update it now, or remove it from the TV.",
  "withdrawn.remove": "No safe version is offered yet. Remove it from the TV until one is."
});

/** The TV's sdbd refused or closed the store's connection: the Host PC IP is not the TV. */
export const refusedBy = (code: string | undefined): boolean =>
  code === "SDB_UNREACHABLE" || code === "SDB_CLOSED";

/** The TV refuses every install now, and how; null when it takes them or that is not known. */
export const refusal = (state: StoreState | null): TvRefusal | null =>
  state?.tv?.takes === false ? state.tv : null;

/** An install or an update failed. (One that could not be removed or undone is there and works.) */
export const notInstalled = (f: Failure | undefined): boolean =>
  f !== undefined && f.kind !== "remove" && f.kind !== "undo";

/** What did not happen, as a title. `there`: the app is on the TV. */
export function failTitle(f: Failure | undefined, there: boolean): string {
  if (f && !notInstalled(f)) return t("fail." + f.kind);
  return t(there && f?.kind === "update" ? "updater.failed" : "fail.title");
}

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

const ADDRESS = "127.0.0.1";
/** The one thing to type stands out in its step. */
function withAddress(text: string): ComponentChildren {
  const at = text.indexOf(ADDRESS);
  if (at < 0) return text;
  return [text.slice(0, at), <b key="ip">{ADDRESS}</b>, text.slice(at + ADDRESS.length)];
}

/** The first `count` of the acts that point Developer mode back at the TV, numbered. */
export function StepList(props: { count: 3 | 4; tv?: TvRefusal | null }): VNode {
  // (nothing listens on the TV: Developer mode is off)
  const third = props.tv?.code === "SDB_UNREACHABLE" ? "3.off" : "3";
  return (
    <ol>
      {["1", "2", third, "4"].slice(0, props.count).map((n) => (
        <li key={n}>{withAddress(t("tv.step" + n))}</li>
      ))}
    </ol>
  );
}

/**
 * The four acts that point Developer mode back at the TV. With `tv.restart` its address is right, so the
 * restart comes first; the others follow for a TV whose dialog was changed after it started.
 */
export function TvSteps(props: { tv: TvRefusal | null }): VNode {
  if (!props.tv?.restart) return <StepList count={4} tv={props.tv} />;
  return (
    <div>
      <p class="first">{t("tv.step4")}</p>
      <p class="again">{t("tv.again")}</p>
      <StepList count={3} />
    </div>
  );
}

/** What to do about a withdrawn version: update when a newer one is offered, else remove. */
export const withdrawnAdvice = (canUpdate: boolean): string =>
  t(canUpdate ? "withdrawn.update" : "withdrawn.remove");
