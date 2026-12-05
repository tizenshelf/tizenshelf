// SPDX-License-Identifier: GPL-3.0-only
// Settings: certificate (status, facts, back up, lock, renew, the shared copy as a warning row).

import { h, type VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { focus } from "../../focus";
import type { StoreState } from "../../api";
import { Button } from "../../kit";
import { extras } from "../../components/settings-extras";
import {
  Facts,
  Note,
  PaneHead,
  StateLine,
  useAction,
  Warning
} from "../../components/settings-parts";
import { addStrings, language, t } from "../../i18n";

addStrings({
  "settings.cert": "Certificate",
  "settings.cert.lead":
    "Every app TizenShelf installs is signed with this certificate, made for this TV with your Samsung account. Without it the TV refuses installs and updates.",
  "settings.cert.valid": "Valid until {date}",
  "settings.cert.none": "No certificate on this TV",
  "settings.cert.madeFor": "Made for",
  "settings.cert.thisTv": "This TV, ID ending {id}",
  "settings.cert.protected": "Locked with a PIN",
  "settings.cert.signs": "Signs apps",
  "settings.cert.yes": "Yes",
  "settings.cert.no": "No",
  "settings.cert.backup": "Back up to your phone",
  "settings.cert.lock": "Lock with a PIN",
  "settings.cert.renew": "Renew",
  "settings.cert.backupReady":
    "On your phone, open the address in Search and download the backup. Keep this passphrase with it: {pass}",
  "settings.cert.sharedTitle": "A copy is kept for other apps",
  "settings.cert.shared":
    "TizenBrew Installer and apps that update themselves sign their installs with a copy in the TV's shared folder, which any app on this TV can read.",
  "settings.cert.removeWarn":
    "Removing it stops TizenBrew Installer and those apps from installing or updating.",
  "settings.cert.removeCopy": "Remove the copy"
});

/** "14 March 2028" in the store's language. */
export function longDate(iso: string, language: string): string {
  const d = new Date(iso);
  try {
    return d.toLocaleDateString(language, { day: "numeric", month: "long", year: "numeric" });
  } catch {
    return iso.slice(0, 10);
  }
}

export function CertificatePane(props: { state: StoreState }): VNode {
  const c = props.state.certificate;
  const [message, run] = useAction();
  // Remove takes a second press, and while it waits the warning says what removing stops.
  const [armed, setArmed] = useState(false);
  useEffect(
    () =>
      focus.onChange((now) => {
        if (now !== "set-cert-remove") setArmed(false);
      }),
    []
  );
  const id = c.deviceIds[0] ? c.deviceIds[0].slice(-4).toUpperCase() : "";
  const until = c.present ? c.validUntil : null;
  const good = until !== null;
  return (
    <div>
      <PaneHead title={t("settings.cert")} lead={t("settings.cert.lead")} />
      <StateLine
        ok={good}
        text={
          good
            ? t("settings.cert.valid", { date: longDate(until, language()) })
            : t("settings.cert.none")
        }
      />
      <Facts
        rows={[
          {
            label: t("settings.cert.madeFor"),
            value: id ? t("settings.cert.thisTv", { id: id }) : "-"
          },
          {
            label: t("settings.cert.protected"),
            value: t(c.locked ? "settings.cert.yes" : "settings.cert.no")
          }
        ].concat(
          // the lead says the certificate signs apps; only a certificate that cannot gets a row
          c.signsApps ? [] : [{ label: t("settings.cert.signs"), value: t("settings.cert.no") }]
        )}
      />
      <div class="os-sacts">
        <Button
          id="set-cert-backup"
          group="set-pane"
          icon="phone"
          label={t("settings.cert.backup")}
          onSelect={() => {
            void run(extras.backup);
          }}
        />
        <Button
          id="set-cert-lock"
          group="set-pane"
          kind="secondary"
          label={t("settings.cert.lock")}
          onSelect={() => {
            void run(extras.lock);
          }}
        />
        <Button
          id="set-cert-renew"
          group="set-pane"
          kind="secondary"
          label={t("settings.cert.renew")}
          onSelect={() => {
            void run(extras.renew);
          }}
        />
      </div>
      {c.sharedCopyPresent ? (
        <Warning
          tone="warn"
          title={t("settings.cert.sharedTitle")}
          body={t(armed ? "settings.cert.removeWarn" : "settings.cert.shared")}
        >
          <Button
            id="set-cert-remove"
            group="set-pane"
            kind="secondary"
            label={t(armed ? "myApps.confirmRemove" : "settings.cert.removeCopy")}
            onSelect={() => {
              if (!armed) setArmed(true);
              else {
                setArmed(false);
                void run(extras.removeSharedCopy);
              }
            }}
          />
        </Warning>
      ) : null}
      <Note text={message} />
    </div>
  );
}
