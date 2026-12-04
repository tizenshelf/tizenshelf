// Why an install cannot run or did not finish, in words that say what to do. The commonest cause
// gets its own block: the store installs through the TV's own sdbd at 127.0.0.1, which takes
// connections only from the Host PC IP the TV read when it last started, and the installer leaves
// that pointing at the phone. Its words are the installer's last step (packages/installer).
// Written for TizenShelf (GPL-3.0).

import { h, type ComponentChildren, type VNode } from "preact";
import { useState } from "preact/hooks";
import type { HealthRow, StoreState } from "./api";
import { addCss } from "./css";
import { addStrings, t } from "./i18n";
import { Icon } from "./icons";
import { ev, type as typeScale } from "./tokens";

addStrings({
  "tv.title": "Point Developer mode back at the TV",
  "tv.body":
    "TizenShelf installs and updates apps through the TV's own address. Until the TV uses it again, TizenShelf cannot install anything.",
  "tv.step1": "On the TV, open Apps.",
  "tv.step2": "On the remote, press 1 2 3 4 5.",
  "tv.step3": "Leave Developer mode on and enter 127.0.0.1 as the Host PC IP.",
  "tv.step4":
    "Restart the TV: hold the power button on the remote until the TV turns off and on again, about 5 seconds.",
  "fail.title": "It did not install",
  "fail.SDB_TIMEOUT": "The TV did not answer in time. Try again in a minute.",
  "fail.download":
    "The download did not finish. Check the TV's internet connection, then try again.",
  "fail.integrity":
    "The download is not the file the catalog checked, so nothing was installed. Try again later.",
  "fail.INSTALL_REFUSED_AUTHOR":
    "The TV already has this app signed with another certificate. Delete it on the TV (Apps, hold OK on it), then install it here.",
  "fail.INSTALL_REFUSED_CERT":
    "The TV refused TizenShelf's certificate. Renew it in Settings, Certificate, then try again.",
  "fail.INSTALL_REFUSED_PLATFORM":
    "This TV's software does not accept the app. Update the TV and try again.",
  "fail.INSTALL_STAGING_FAILED":
    "The TV could not take the file. Free some space on the TV and try again.",
  "fail.NO_IDENTITY":
    "TizenShelf has no certificate on this TV yet. Run the installer on your phone again.",
  "fail.CATALOG_EXPIRED":
    "The catalog is out of date. Connect the TV to the internet, then try again.",
  "fail.BUSY_APP_RUNNING": "The app is open on the TV. Close it, then try again.",
  "fail.INSTALL_UNCONFIRMED":
    "The TV took the app but did not confirm it. Check Apps on the TV, or try again.",
  "fail.dismiss": "Dismiss",
  "withdrawn.title": "This version was withdrawn",
  "withdrawn.reason": "The catalog withdrew the version on your TV: {reason}",
  "withdrawn.update": "Update it now, or remove it from the TV.",
  "withdrawn.remove": "No safe version is offered yet. Remove it from the TV until one is."
});

/** Codes that share one sentence. */
const SAME: Record<string, string> = {
  FETCH_FAILED: "download",
  FETCH_TIMEOUT: "download",
  HASH_MISMATCH: "integrity",
  LENGTH_MISMATCH: "integrity",
  TOO_LARGE: "integrity"
};

/** The TV's sdbd refused or closed the store's connection: the Host PC IP is not the TV. */
export const refusedBy = (code: string | undefined): boolean =>
  code === "SDB_UNREACHABLE" || code === "SDB_CLOSED";

/** Whether the health rows say the TV takes the store's own connection. */
export const tvFromRows = (rows: HealthRow[]): boolean =>
  !rows.some((r) => (r.id === "developer-mode" || r.id === "install-service") && !r.ok);

/** The sentence for a failed job's code; the generic one only for a cause the service cannot name. */
export function failText(code: string): string {
  const key = "fail." + (SAME[code] ?? code);
  return t(key) === key ? t("notice.failed") : t(key);
}

/**
 * Whether the TV refuses the store's connection: what the service's last health check said, until
 * the person checks again here. Returns it and the check.
 */
export function useTvRefuses(
  state: StoreState | null,
  health: () => Promise<HealthRow[]>
): [boolean, () => void] {
  const [checked, setChecked] = useState<boolean | null>(null);
  const refuses = checked === null ? state?.health?.tv === false : !checked;
  const check = (): void => {
    health().then(
      (rows) => {
        setChecked(tvFromRows(rows));
      },
      () => {
        // no answer: what was known stays
      }
    );
  };
  return [refuses, check];
}

addCss(
  ".os-prob{margin-top:32px;max-width:1100px;text-align:start;padding:28px 36px 30px;border-radius:" +
    String(ev.radius.panel) +
    "px;background:" +
    ev.panel +
    "}" +
    ".os-prob h3{display:flex;align-items:center;margin:0 0 10px;font-size:" +
    String(typeScale.head) +
    "px;font-weight:700;color:" +
    ev.attention +
    "}" +
    ".os-prob h3 .os-ic{flex:none;margin-right:14px}" +
    "html[dir=rtl] .os-prob h3 .os-ic{margin:0 0 0 14px}" +
    ".os-prob p{margin:0;font-size:" +
    String(typeScale.body) +
    "px;line-height:1.4;color:" +
    ev.text2 +
    "}" +
    ".os-prob ol{margin:18px 0 0;padding:0;list-style:none;counter-reset:s}" +
    ".os-prob li{position:relative;margin-top:12px;padding-left:56px;font-size:" +
    String(typeScale.body) +
    "px;line-height:40px;color:" +
    ev.text +
    "}" +
    "html[dir=rtl] .os-prob li{padding:0 56px 0 0}" +
    ".os-prob li:before{counter-increment:s;content:counter(s);position:absolute;left:0;top:0;width:40px;height:40px;border-radius:20px;text-align:center;font-weight:700;background:" +
    ev.fill +
    "}" +
    "html[dir=rtl] .os-prob li:before{left:auto;right:0}" +
    ".os-prob p+p{margin-top:8px}" +
    ".os-prob .os-acts{margin-top:24px}"
);

/** The four acts that point Developer Mode back at the TV. */
export function TvSteps(): VNode {
  return (
    <ol>
      {[1, 2, 3, 4].map((n) => (
        <li key={n}>{t("tv.step" + String(n))}</li>
      ))}
    </ol>
  );
}

/** What to do about a withdrawn version: update when a newer one is offered, else remove. */
export const withdrawnAdvice = (canUpdate: boolean): string =>
  t(canUpdate ? "withdrawn.update" : "withdrawn.remove");

/** The version the TV runs was withdrawn: a safety fact, said with its reason and what to do. */
export function Withdrawn(props: { reason: string; canUpdate: boolean }): VNode {
  return (
    <div class="os-prob" role="alert">
      <h3>
        <Icon name="warn" size={34} />
        {t("withdrawn.title")}
      </h3>
      <p>{t("withdrawn.reason", { reason: props.reason })}</p>
      <p>{withdrawnAdvice(props.canUpdate)}</p>
    </div>
  );
}

/**
 * A failure, once, under the actions: the TV's own block, or the code's sentence. `children` (a
 * Dismiss button) go under the words.
 */
export function Problem(props: { code: string; children?: ComponentChildren }): VNode {
  const tv = refusedBy(props.code);
  return (
    <div class="os-prob" role="alert">
      <h3>
        <Icon name="warn" size={34} />
        {tv ? t("tv.title") : t("fail.title")}
      </h3>
      <p>{tv ? t("tv.body") : failText(props.code)}</p>
      {tv ? <TvSteps /> : null}
      {props.children ? <div class="os-acts">{props.children}</div> : null}
    </div>
  );
}
