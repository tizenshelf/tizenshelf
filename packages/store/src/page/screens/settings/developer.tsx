// SPDX-License-Identifier: GPL-3.0-only
// Settings: for developers (the catalog's pull requests to preview, the commands that install or
// preview from a computer, the development apps).

import { h, type VNode } from "preact";
import { useEffect } from "preact/hooks";
import type { Api, ApiError, StoreState } from "../../api";
import { previewsOf } from "../../entry-info";
import { router } from "../../router";
import { Address, addressOf, phoneOf } from "../../search-view";
import { Button, Label } from "../../kit";
import { Note, PaneHead, useAction } from "../../components/settings-parts";
import { Focusable } from "../../focusable";
import { addStrings, t } from "../../i18n";
import { addCss } from "../../css";
import { ev } from "../../tokens";

addStrings({
  "settings.dev": "For developers",
  "settings.dev.lead": "Run your own module on this TV without waiting for the catalog.",
  "settings.dev.pcTitle": "Develop from a computer",
  "settings.dev.pcHint": "On your computer, in the module's folder, run:",
  "settings.dev.pcNone": "The phone page is not running, so a computer cannot pair.",
  "settings.dev.apps": "Development apps",
  "settings.dev.removeAll": "Remove all development apps",
  "settings.dev.noApps": "No development apps.",
  "settings.dev.prTitle": "Pull requests to the catalog",
  "settings.dev.prLead":
    "Select one to see it as the catalog would show it. Nobody approved it yet.",
  "settings.dev.prNone": "No pull request waits for review.",
  "settings.dev.prBy": "#{n} by {who}",
  "settings.dev.prShown": "#{n} by {who}, shown on Home until the TV restarts",
  "settings.dev.pcPreview": "To see an entry file before you open a pull request, run:",
  "settings.dev.pvRemove": "Remove previews",
  "settings.dev.e.PULL_NOT_ENTRY": "It does not add or change exactly one app.",
  "settings.dev.e.PULL_NOT_SCANNED": "Its scan is not finished. Try again in a few minutes.",
  "settings.dev.e.GITHUB_UNREACHABLE": "GitHub cannot be reached. Try again later."
});

/** A refusal in the page's words, else as the service said it. */
function refusal(error: ApiError): never {
  const key = "settings.dev.e." + error.code;
  throw new Error(t(key) === key ? error.message : t(key));
}

addCss(".os-prs{margin:16px -24px 0}.os-prs .os-li{color:" + ev.text + "}");

/** A command, the same in every language. */
const COMMAND = "tizenshelf dev . --tv ";
const PREVIEW = "tizenshelf preview my-app.json --tv ";

export function DeveloperPane(props: { state: StoreState; api?: Api | null }): VNode {
  const [message, run] = useAction();
  const phone = phoneOf(props.state);
  const devApps = props.state.apps.filter((a) => a.dev === true);
  const previews = previewsOf(props.state);
  const pulls = props.state.pulls ?? [];
  // While this pane is open, a paired computer may install development apps (`tizenshelf dev`).
  const api = props.api;
  useEffect(() => {
    if (!api) return undefined;
    const open = (): void => {
      void api.devWindow().then(undefined, () => undefined);
    };
    open();
    void api.devPulls().then(undefined, () => undefined);
    const timer = setInterval(open, 5 * 60 * 1000);
    return () => {
      clearInterval(timer);
    };
  }, [api]);
  const body = (
    <div>
      <PaneHead title={t("settings.dev")} lead={t("settings.dev.lead")} />
      <h3 class="os-h3">{t("settings.dev.prTitle")}</h3>
      <span class="os-label">{t("settings.dev.prLead")}</span>
      {pulls.length === 0 ? <Note text={t("settings.dev.prNone")} /> : null}
      <div class="os-prs">
        {pulls.map((p) => (
          <Focusable
            key={p.number}
            id={"set-dev-pr-" + String(p.number)}
            group="set-pane"
            class="os-row os-li"
            onSelect={() => {
              if (api) {
                void run(() =>
                  api.devPreview(p.number).then((id) => {
                    router.push("app", { id: id });
                  }, refusal)
                );
              }
            }}
          >
            <div class="os-li-t" data-whole>
              <Label text={p.title} />
              <em>
                <Label
                  text={t(
                    previews.some((e) => e.pull === p.number)
                      ? "settings.dev.prShown"
                      : "settings.dev.prBy",
                    { n: p.number, who: p.user }
                  )}
                />
              </em>
            </div>
          </Focusable>
        ))}
      </div>
      {previews.length > 0 ? (
        <div class="os-acts">
          <Button
            id="set-dev-pv-remove"
            group="set-pane"
            kind="secondary"
            label={t("settings.dev.pvRemove")}
            onSelect={() => {
              if (api) void run(() => api.devPreviewClear());
            }}
          />
        </div>
      ) : null}
      <h3 class="os-h3">{t("settings.dev.pcTitle")}</h3>
      {phone ? (
        <div class="os-gap-s">
          <span class="os-label">{t("settings.dev.pcHint")}</span>
          <b class="os-cmd">
            {COMMAND}
            <Address address={addressOf(phone.url)} />
            {" --code " + phone.code}
          </b>
          <span class="os-label os-gap-s">{t("settings.dev.pcPreview")}</span>
          <b class="os-cmd">
            {PREVIEW}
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
  return devApps.length + previews.length + pulls.length > 0 ? (
    body
  ) : (
    <Focusable id="set-dev" group="set-pane" class="os-pane-f">
      {body}
    </Focusable>
  );
}
