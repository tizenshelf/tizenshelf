// Settings: for developers (add a module, live reload status, DevTools per app).
// Written for TizenShelf (GPL-3.0).

import { h, type VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import type { Api, StoreState } from "../../api";
import { timeText } from "../../entry-info";
import { phoneOf } from "../../search-view";
import { Button } from "../../kit";
import { extras } from "../../components/settings-extras";
import { Callout, Note, PaneHead, Toggle, useAction } from "../../components/settings-parts";
import { addStrings, t } from "../../i18n";

addStrings({
  "settings.dev": "For developers",
  "settings.dev.lead": "Run your own module on this TV without waiting for the catalog.",
  "settings.dev.add": "Add a module",
  "settings.dev.npm": "From npm",
  "settings.dev.github": "From GitHub",
  "settings.dev.url": "From an address",
  "settings.dev.reload": "Live reload",
  "settings.dev.reloadOff": "Off",
  "settings.dev.devtools": "DevTools per app",
  "settings.dev.devtoolsHint": "Opens a debugging port on your network when the app starts.",
  "settings.dev.warnTitle": "DevTools is open to your whole network",
  "settings.dev.warn":
    "Anyone on your Wi-Fi can read and change the app while its DevTools is on. Turn it on only while you work.",
  "settings.dev.none": "No apps installed yet.",
  "settings.dev.pcTitle": "Develop from a computer",
  "settings.dev.pcHint": "On your computer, in the module's folder, run:",
  "settings.dev.pcNone": "The phone page is not running, so a computer cannot pair.",
  "settings.dev.apps": "Development apps",
  "settings.dev.tag": "DEV",
  "settings.dev.removeAll": "Remove all development apps",
  "settings.dev.noApps": "No development apps.",
  "settings.dev.offAt": "Off at {time}"
});

export function DeveloperPane(props: { state: StoreState; api?: Api | null }): VNode {
  const [message, run] = useAction();
  const [reload, setReload] = useState(t("settings.dev.reloadOff"));
  const phone = phoneOf(props.state);
  const devApps = props.state.apps.filter((a) => a.dev === true);
  const devtools = props.state.devtools ?? {};
  useEffect(() => {
    if (extras.liveReload) void extras.liveReload().then(setReload, () => undefined);
  }, []);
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
  const entries = props.state.catalog ? props.state.catalog.entries : [];
  const apps = props.state.apps.map((a) => ({
    id: a.entryId,
    name: entries.find((e) => e.id === a.entryId)?.name ?? a.name ?? a.entryId
  }));
  const add = (from: "npm" | "github" | "url"): void => {
    void run(
      extras.addModule ? () => (extras.addModule as (f: string) => Promise<void>)(from) : undefined
    );
  };
  return (
    <div>
      <PaneHead title={t("settings.dev")} lead={t("settings.dev.lead")} />
      <div class="os-sacts">
        <Button
          id="set-dev-npm"
          group="set-pane"
          kind="secondary"
          label={t("settings.dev.npm")}
          onSelect={() => {
            add("npm");
          }}
        />
        <Button
          id="set-dev-gh"
          group="set-pane"
          kind="secondary"
          label={t("settings.dev.github")}
          onSelect={() => {
            add("github");
          }}
        />
        <Button
          id="set-dev-url"
          group="set-pane"
          kind="secondary"
          label={t("settings.dev.url")}
          onSelect={() => {
            add("url");
          }}
        />
      </div>
      <h3 class="os-h3">{t("settings.dev.pcTitle")}</h3>
      {phone ? (
        <div class="os-kv">
          <span class="os-label">{t("settings.dev.pcHint")}</span>
          <b>
            {"tizenshelf dev . --tv " +
              phone.url.replace(/^http:\/\//, "").replace(/\/$/, "") +
              " --code " +
              phone.code}
          </b>
        </div>
      ) : (
        <Note text={t("settings.dev.pcNone")} />
      )}
      <h3 class="os-h3">{t("settings.dev.apps")}</h3>
      {devApps.length === 0 ? <Note text={t("settings.dev.noApps")} /> : null}
      {devApps.map((a) => (
        <div class="os-kv" key={a.entryId}>
          <span class="os-label">{t("settings.dev.tag")}</span>
          <b>{a.name ?? a.entryId}</b>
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
              const api = props.api;
              if (api) void run(() => api.devRemoveAll());
            }}
          />
        </div>
      ) : null}
      <div class="os-kv">
        <span class="os-label">{t("settings.dev.reload")}</span>
        <b>{reload}</b>
      </div>
      <div class="os-kv">
        <span class="os-label">{t("settings.dev.devtools")}</span>
      </div>
      {apps.length === 0 ? <Note text={t("settings.dev.none")} /> : null}
      {apps.slice(0, 4).map((a) => (
        <Toggle
          key={a.id}
          id={"set-dt-" + a.id}
          label={a.name}
          hint={
            devtools[a.id]
              ? t("settings.dev.offAt", { time: timeText(devtools[a.id]) })
              : t("settings.dev.devtoolsHint")
          }
          on={!!devtools[a.id]}
          onSelect={() => {
            const api = props.api;
            void run(api ? () => api.setDevtools(a.id, !devtools[a.id]) : undefined);
          }}
        />
      ))}
      <Callout tone="warn" title={t("settings.dev.warnTitle")} body={t("settings.dev.warn")} />
      <Note text={message} />
    </div>
  );
}
