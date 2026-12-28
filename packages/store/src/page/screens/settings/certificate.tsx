// SPDX-License-Identifier: GPL-3.0-only
// Settings: certificate (until when it is valid, the code that leads to the installer, the copy
// kept for other apps).

import { h, type VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import type { CertificateView } from "../../state-types";
import { tizenMajor } from "../../address";
import { addCss } from "../../css";
import { focus } from "../../focus";
import { Focusable } from "../../focusable";
import { WEBSITE } from "../../help-link";
import type { StoreState } from "../../api";
import { Button } from "../../kit";
import { extras } from "../../components/settings-extras";
import { Facts, Note, PaneHead, useAction } from "../../components/settings-parts";
import { addStrings, language, t } from "../../i18n";
import { Qr } from "../../search-qr";
import { ev, type as typeScale } from "../../tokens";

addStrings({
  "settings.cert": "Certificate",
  "settings.cert.why": "The TV takes apps from TizenShelf only with this certificate.",
  "settings.cert.valid": "Valid until {date}",
  "settings.cert.until": "Until {date}",
  "settings.cert.ends": "Ends on {date}",
  "settings.cert.ended": "Ended on {date}",
  "settings.cert.none": "No certificate on this TV",
  "settings.cert.madeFor": "Made for",
  "settings.cert.thisTv": "This TV, ID ending {id}",
  "settings.cert.signs": "Signs apps",
  "settings.cert.no": "No",
  "settings.cert.renew": "Renew it from your phone",
  "settings.cert.get": "Get one from your phone",
  "settings.cert.scan": "Scan the code and run the installer.",
  "settings.cert.stay": "Your apps stay.",
  "settings.cert.renewHow": "To renew, run the installer on your phone or computer again.",
  "settings.cert.getHow": "To get one, run the installer on your phone or computer.",
  "settings.cert.sharedTitle": "A copy is kept for other apps",
  "settings.cert.removeWarn":
    "Removing it stops TizenBrew Installer and those apps from installing or updating.",
  "settings.cert.removeCopy": "Remove the copy"
});

/** The part of the website with the installer for each phone and computer. */
const INSTALLER = WEBSITE + "#install";
/** As the health check (service/health.ts): from here on it asks to be renewed. */
const SOON_MS = 14 * 86400000;

// kept: the list says the date at each of its draws, and to format one is most of such a draw
const texts: Record<string, string> = {};
function dateText(iso: string, language: string, options: Intl.DateTimeFormatOptions): string {
  const key = [iso, language, options.year].join();
  if (key in texts) return texts[key];
  try {
    return (texts[key] = new Date(iso).toLocaleDateString(language, options));
  } catch {
    return iso.slice(0, 10);
  }
}
/** "14 March 2028" in the store's language. */
export const longDate = (iso: string, language: string): string =>
  dateText(iso, language, { day: "numeric", month: "long", year: "numeric" });

/** The certificate in one line: the page's first (`title`), and the list's when it is shorter. */
export function certificateAnswer(c: CertificateView): {
  title: string;
  short: string;
  warn: boolean;
} {
  const say = (title: string, short: string, warn: boolean) => ({ title, short, warn });
  if (!c.present || c.validUntil === null) {
    const none = t("settings.cert.none");
    return say(none, none, true);
  }
  const date = longDate(c.validUntil, language());
  const left = Date.parse(c.validUntil) - Date.now();
  if (left >= SOON_MS)
    return say(t("settings.cert.valid", { date }), t("settings.cert.until", { date }), false);
  const day = dateText(c.validUntil, language(), { day: "numeric", month: "long" });
  const ends = t(left > 0 ? "settings.cert.ends" : "settings.cert.ended", { date: day });
  return say(ends, ends, true);
}

/** Tizen 3.0 takes no renewal: there an app is installed again, and loses its data. */
function howTo(): string {
  const scan = t("settings.cert.scan");
  if (tizenMajor() < 4) return scan;
  // (Chinese and Japanese write no space after a full stop)
  return scan + (scan.endsWith("。") ? "" : " ") + t("settings.cert.stay");
}

export function CertificatePane(props: { state: StoreState }): VNode {
  const c = props.state.certificate;
  const [message, run] = useAction();
  // Remove takes a second press, and while it waits the row says what removing stops.
  const [armed, setArmed] = useState(false);
  useEffect(
    () =>
      focus.onChange((now) => {
        if (now !== "set-cert-remove") setArmed(false);
      }),
    []
  );
  const answer = certificateAnswer(c);
  const id = c.deviceIds[0] ? c.deviceIds[0].slice(-4).toUpperCase() : "";
  const facts = (
    id ? [{ label: t("settings.cert.madeFor"), value: t("settings.cert.thisTv", { id }) }] : []
  ).concat(
    // only a certificate that cannot sign says so
    !c.present || c.signsApps
      ? []
      : [{ label: t("settings.cert.signs"), value: t("settings.cert.no") }]
  );
  const body = (
    <div>
      <PaneHead title={answer.title} warn={answer.warn} lead={t("settings.cert.why")} />
      <div class="cert-qr">
        <Qr text={INSTALLER} size={216} />
        <div>
          <b>{t(c.present ? "settings.cert.renew" : "settings.cert.get")}</b>
          {howTo()}
        </div>
      </div>
      {facts.length > 0 ? <Facts rows={facts} /> : null}
      {c.sharedCopyPresent ? (
        <div class="os-hr cert-copy">
          <div class="tx">
            <b>{t("settings.cert.sharedTitle")}</b>
            <span class="d">{armed ? t("settings.cert.removeWarn") : "TizenBrew Installer"}</span>
          </div>
          <Button
            id="set-cert-remove"
            group="set-pane"
            kind="secondary"
            label={t(armed ? "common.remove" : "settings.cert.removeCopy")}
            onSelect={() => {
              if (!armed) setArmed(true);
              else {
                setArmed(false);
                void run(extras.removeSharedCopy);
              }
            }}
          />
        </div>
      ) : null}
      <Note text={message} />
    </div>
  );
  // with nothing to press, the pane takes focus as a whole, as About does
  return c.sharedCopyPresent ? (
    body
  ) : (
    <Focusable id="set-cert" group="set-pane" class="os-pane-f">
      {body}
    </Focusable>
  );
}

addCss(
  [
    ".cert-qr{display:flex;align-items:center;margin-top:40px}",
    ".cert-qr svg{flex:none}",
    ".cert-qr>div{min-width:0;max-width:870px;margin-left:40px;line-height:1.35;color:" +
      ev.text2 +
      "}",
    ".cert-qr b{display:block;margin-bottom:8px;font-size:" +
      String(typeScale.head) +
      "px;font-weight:700;letter-spacing:-.01em;line-height:1.2;color:" +
      ev.text +
      "}",
    ".cert-copy{margin-top:18px}"
  ].join("\n")
);
