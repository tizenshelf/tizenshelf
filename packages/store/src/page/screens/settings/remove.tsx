// SPDX-License-Identifier: GPL-3.0-only
// Settings: remove TizenShelf. The store cannot delete itself while it runs: it removes its apps
// (if the person wants) and its updater, which the TV's Apps list does not show, then says how to
// delete the store on the TV.

import { h, type VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import type { Api, StoreState } from "../../api";
import { PaneHead, StateLine, Note, useAction, Warning } from "../../components/settings-parts";
import { focus } from "../../focus";
import { addStrings, t } from "../../i18n";
import { Button } from "../../kit";

addStrings({
  "settings.remove": "Remove TizenShelf",
  "settings.remove.lead":
    "TizenShelf cannot delete itself while it runs. Here it removes its updater, which the TV's Apps list does not show, and its apps if you want. Then you delete TizenShelf on the TV.",
  "settings.remove.all": "Remove with its apps",
  "settings.remove.keep": "Keep the apps",
  "settings.remove.warnAll": "This removes {n} apps with their data, and the updater.",
  "settings.remove.warnKeep": "This removes the updater. The apps stay, but nothing updates them.",
  "settings.remove.left": "Removing the apps: {n} left",
  "settings.remove.last":
    "Now delete TizenShelf: on the TV, open Apps, hold OK on TizenShelf and delete it."
});

type Choice = "all" | "keep";

export function RemovePane(props: { state: StoreState; api: Api | null }): VNode {
  const [message, run] = useAction();
  // Each choice takes a second press; while it waits, the warning says what it removes.
  const [armed, setArmed] = useState<Choice | null>(null);
  const [done, setDone] = useState<Choice | null>(null);
  useEffect(
    () =>
      focus.onChange((now) => {
        if (now !== "set-remove-all" && now !== "set-remove-keep") setArmed(null);
      }),
    []
  );
  const apps = props.state.apps.filter((app) => app.entryId !== "tizenshelf");
  const remove = (choice: Choice): Promise<void> => {
    const api = props.api;
    if (!api) return Promise.resolve();
    const removed = choice === "all" ? apps.map((app) => api.remove(app.entryId)) : [];
    return Promise.all(removed)
      .then(() => api.remove("tizenshelf"))
      .then(() => {
        setDone(choice);
      });
  };
  // the apps still being removed, after a removal with them
  const left = done === "all" ? apps.length : 0;
  const choice = (id: Choice, label: string): VNode => (
    <Button
      id={"set-remove-" + id}
      group="set-pane"
      kind="secondary"
      label={armed === id ? t("common.remove") : label}
      onSelect={() => {
        if (armed !== id) setArmed(id);
        else {
          setArmed(null);
          void run(() => remove(id));
        }
      }}
    />
  );
  return (
    <div>
      <PaneHead title={t("settings.remove")} lead={t("settings.remove.lead")} />
      {done ? (
        <StateLine
          ok={left === 0}
          text={left > 0 ? t("settings.remove.left", { n: left }) : t("settings.remove.last")}
        />
      ) : null}
      {armed ? (
        <Warning
          tone="warn"
          title={t("settings.remove")}
          body={
            armed === "all"
              ? t("settings.remove.warnAll", { n: apps.length })
              : t("settings.remove.warnKeep")
          }
        />
      ) : null}
      <div class="os-sacts">
        {apps.length > 0 ? choice("all", t("settings.remove.all")) : null}
        {choice("keep", t(apps.length > 0 ? "settings.remove.keep" : "settings.remove"))}
      </div>
      <Note text={message} />
    </div>
  );
}
