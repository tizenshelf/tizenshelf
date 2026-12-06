// SPDX-License-Identifier: GPL-3.0-only
// Settings: for developers (the command that installs from a computer, the development apps).

import { h, type VNode } from "preact";
import { useEffect } from "preact/hooks";
import type { Api, StoreState } from "../../api";
import { Address, addressOf, phoneOf } from "../../search-view";
import { Button, Label } from "../../kit";
import { Note, PaneHead, useAction } from "../../components/settings-parts";
import { Focusable } from "../../focusable";
import { addStrings, t } from "../../i18n";

addStrings({
  "settings.dev": "For developers",
  "settings.dev.lead": "Run your own module on this TV without waiting for the catalog.",
  "settings.dev.pcTitle": "Develop from a computer",
  "settings.dev.pcHint": "On your computer, in the module's folder, run:",
  "settings.dev.pcNone": "The phone page is not running, so a computer cannot pair.",
  "settings.dev.apps": "Development apps",
  "settings.dev.removeAll": "Remove all development apps",
  "settings.dev.noApps": "No development apps."
});

/** A command, the same in every language. */
const COMMAND = "tizenshelf dev . --tv ";

export function DeveloperPane(props: { state: StoreState; api?: Api | null }): VNode {
  const [message, run] = useAction();
  const phone = phoneOf(props.state);
  const devApps = props.state.apps.filter((a) => a.dev === true);
  // While this pane is open, a paired computer may install development apps (`tizenshelf dev`).
  const api = props.api;
  useEffect(() => {
    if (!api) return undefined;
    const open = (): void => {
      void api.devWindow().then(undefined, () => undefined);
    };
    open();
    const timer = setInterval(open, 5 * 60 * 1000);
    return () => {
      clearInterval(timer);
    };
  }, [api]);
  const body = (
    <div>
      <PaneHead title={t("settings.dev")} lead={t("settings.dev.lead")} />
      <h3 class="os-h3">{t("settings.dev.pcTitle")}</h3>
      {phone ? (
        <div class="os-gap-s">
          <span class="os-label">{t("settings.dev.pcHint")}</span>
          <b class="os-cmd">
            {COMMAND}
            <Address address={addressOf(phone.url)} />
            {" --code " + phone.code}
          </b>
        </div>
      ) : (
        <Note text={t("settings.dev.pcNone")} />
      )}
      <h3 class="os-h3">{t("settings.dev.apps")}</h3>
      {devApps.length === 0 ? <Note text={t("settings.dev.noApps")} /> : null}
      {devApps.map((a) => (
        <div class="os-dev" key={a.entryId}>
          <Label text={a.name ?? a.entryId} />
        </div>
      ))}
      {devApps.length > 0 ? (
        <div class="os-acts">
          <Button
            id="set-dev-removeall"
            group="set-pane"
            kind="secondary"
            label={t("settings.dev.removeAll")}
            onSelect={() => {
              if (api) void run(() => api.devRemoveAll());
            }}
          />
        </div>
      ) : null}
      <Note text={message} />
    </div>
  );
  // with nothing to press, the pane takes focus as a whole, as About does
  return devApps.length > 0 ? (
    body
  ) : (
    <Focusable id="set-dev" group="set-pane" class="os-pane-f">
      {body}
    </Focusable>
  );
}
