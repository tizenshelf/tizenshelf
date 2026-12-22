// SPDX-License-Identifier: GPL-3.0-only
// Settings: remove TizenShelf. The page is the question itself: what goes, whether its apps go too,
// and Keep, where the focus lands. The updater removes the store, then itself.

import { h, type VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import type { Api, StoreState } from "../../api";
import { Note, PaneHead, Toggle } from "../../components/settings-parts";
import { addCss } from "../../css";
import { focus } from "../../focus";
import { addStrings, t } from "../../i18n";
import { Button } from "../../kit";
import { failText } from "../../install-problem";
import { router } from "../../router";
import type { Failure } from "../../state";
import { SELF } from "../../updater-host";

addStrings({
  "settings.remove": "Remove TizenShelf",
  "settings.remove.ask": "Remove TizenShelf from this TV?",
  "settings.remove.goes": "TizenShelf and its settings",
  "settings.remove.updater": "Its updater, which Apps does not show",
  "settings.remove.apps": "Also remove its apps ({n})",
  "settings.remove.appsOn": "They go with their data.",
  "settings.remove.appsOff":
    "They stay, but nothing updates them. If you install TizenShelf again, it can only replace them, and their data goes then.",
  "settings.remove.stay": "Keep TizenShelf"
});

/**
 * The apps first, the store last and only once they are gone: its updater comes to the front and
 * removes it. An app that stays (it is open, or the TV keeps it) keeps the store too.
 */
function useRemoval(state: StoreState, api: Api | null): [boolean, (withApps: boolean) => void] {
  const [step, setStep] = useState<"" | "apps" | "store">("");
  const apps = state.apps.filter((app) => app.entryId !== SELF);
  const busy = (id: string): boolean => state.queue.some((job) => job.entryId === id);
  const left = apps.length;
  const working = apps.some((app) => busy(app.entryId));
  useEffect(() => {
    if (step !== "apps" || working) return;
    setStep(left > 0 ? "" : "store");
    if (left === 0 && api) void api.remove(SELF);
  }, [step, working, left]);
  const start = (withApps: boolean): void => {
    if (!api || step === "apps" || busy(SELF)) return;
    if (!withApps || left === 0) void api.remove(SELF);
    else {
      apps.forEach((app) => void api.remove(app.entryId));
      setStep("apps");
    }
  };
  return [step === "apps" || busy(SELF), start];
}

export function RemovePane(props: {
  state: StoreState;
  api: Api | null;
  failed?: Failure;
  /** Asked for on another page: the focus starts on Keep, which goes back there. */
  ask?: boolean;
}): VNode {
  const [withApps, setWithApps] = useState(false);
  const [removing, start] = useRemoval(props.state, props.api);
  const apps = props.state.apps.filter((app) => app.entryId !== SELF);
  const message = removing
    ? t("app.step.remove")
    : props.failed?.kind === "remove"
      ? t("fail.remove") + ". " + failText(props.failed.code)
      : "";
  return (
    <div>
      <PaneHead title={t("settings.remove.ask")} />
      <div class="rm-l">
        <div class="os-hr">{t("settings.remove.goes")}</div>
        <div class="os-hr">{t("settings.remove.updater")}</div>
      </div>
      {apps.length > 0 ? (
        <Toggle
          id="rm-apps"
          label={t("settings.remove.apps", { n: apps.length })}
          hint={t(withApps ? "settings.remove.appsOn" : "settings.remove.appsOff")}
          on={withApps}
          onSelect={() => {
            setWithApps(!withApps);
          }}
        />
      ) : null}
      <div class="os-sacts">
        <Button
          id="rm-keep"
          group="set-pane"
          initial={props.ask}
          remembered
          kind="secondary"
          label={t("settings.remove.stay")}
          onSelect={() => {
            if (props.ask) router.back();
            else focus.set("set-li-remove");
          }}
        />
        <Button
          id="rm-yes"
          group="set-pane"
          class=" rm-x"
          label={t("common.remove")}
          onSelect={() => {
            start(withApps);
          }}
        />
      </div>
      <Note text={message} />
    </div>
  );
}

// The one red on the page: a removal that cannot be undone. At rest its words are red on the
// usual fill; focused, the plate is red with white words instead of the white plate.
const RED = "#ff7a6e";
const RED_PLATE = "#d33b30";
addCss(
  [
    ".rm-l{margin-top:28px;font-weight:600}",
    ".os-btn.rm-x{color:" + RED + "}",
    ".os-btn.rm-x.f{color:#fff}",
    ".os-btn.rm-x.f:after{background:" + RED_PLATE + "}"
  ].join("\n")
);
