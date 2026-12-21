// SPDX-License-Identifier: GPL-3.0-only
// Settings: remove TizenShelf. The pane says what Remove does; the question before it takes the
// whole screen, apart from install and update, and Keep is where focus starts. The updater
// removes the store, then itself.

import { h, type VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import type { Api, StoreState } from "../../api";
import { Note, PaneHead, Toggle } from "../../components/settings-parts";
import { addCss } from "../../css";
import { addStrings, t } from "../../i18n";
import { At, Button } from "../../kit";
import { Mark } from "../../mark";
import { registerScreen, router } from "../../router";
import { failText } from "../../install-problem";
import { useStore, type Failure } from "../../state";
import { SELF } from "../../updater-host";
import { ScrollArea } from "../../scroll";
import { FRAME, colX, ev, spanW, type as typeScale } from "../../tokens";

addStrings({
  "settings.remove": "Remove TizenShelf",
  "settings.remove.lead":
    "Removes TizenShelf, its settings and its updater from this TV. You choose if its apps go too.",
  "settings.remove.ask": "Remove TizenShelf from this TV?",
  "settings.remove.goes": "TizenShelf and its settings",
  "settings.remove.updater": "Its updater, which Apps does not show",
  "settings.remove.apps": "Also remove its apps ({n})",
  "settings.remove.appsOn": "They go with their data.",
  "settings.remove.appsOff": "They stay, but nothing updates them.",
  "settings.remove.stay": "Keep TizenShelf"
});

export function RemovePane(): VNode {
  return (
    <div>
      <PaneHead title={t("settings.remove")} lead={t("settings.remove.lead")} />
      <div class="os-sacts">
        <Button
          id="set-remove"
          group="set-pane"
          kind="secondary"
          label={t("settings.remove") + "…"}
          onSelect={() => {
            router.push("remove-store");
          }}
        />
      </div>
    </div>
  );
}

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

function RemoveStore(props: { state: StoreState; api: Api | null; failed?: Failure }): VNode {
  const [withApps, setWithApps] = useState(false);
  const [removing, start] = useRemoval(props.state, props.api);
  const apps = props.state.apps.filter((app) => app.entryId !== SELF);
  const message = removing
    ? t("app.step.remove")
    : props.failed?.kind === "remove"
      ? t("fail.remove") + ". " + failText(props.failed.code)
      : "";
  return (
    <At x={colX(0)} y={TOP} w={spanW(8)} grid>
      {/* at a large text size, with its apps, the question scrolls like the app page's */}
      <ScrollArea max={FRAME.h - FRAME.safeY - TOP} bleed={40}>
        <Mark size={144} />
        <div class="rm-t">{t("settings.remove.ask")}</div>
        <ul class="rm-l">
          <li>{t("settings.remove.goes")}</li>
          <li>{t("settings.remove.updater")}</li>
        </ul>
        {apps.length > 0 ? (
          <div class="rm-apps">
            <Toggle
              id="rm-apps"
              label={t("settings.remove.apps", { n: apps.length })}
              hint={t(withApps ? "settings.remove.appsOn" : "settings.remove.appsOff")}
              on={withApps}
              onSelect={() => {
                setWithApps(!withApps);
              }}
            />
          </div>
        ) : null}
        <div class="os-acts rm-a">
          <Button
            id="rm-keep"
            group="set-pane"
            initial
            kind="secondary"
            label={t("settings.remove.stay")}
            onSelect={() => router.back()}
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
      </ScrollArea>
    </At>
  );
}

/** Under the top bar, as the app page's full views. */
const TOP = 156;

registerScreen({
  name: "remove-store",
  parent: "settings",
  rail: "settings",
  render: function () {
    const store = useStore();
    return store.state ? (
      <RemoveStore state={store.state} api={store.api} failed={store.failed?.[SELF]} />
    ) : (
      <div />
    );
  }
});

// The one red on the page: a removal that cannot be undone. At rest its words are red on the
// usual fill; focused, the plate is red with white words instead of the white plate.
const RED = "#ff7a6e";
const RED_PLATE = "#d33b30";
addCss(
  [
    ".rm-t{margin-top:40px;font-size:" +
      String(typeScale.title) +
      "px;font-weight:700;letter-spacing:-.03em;line-height:1.1}",
    ".rm-l{margin:32px 0 0;padding:0;list-style:none;color:" + ev.text2 + "}",
    ".rm-l>li{padding:18px 0;border-top:2px solid " + ev.hair + "}",
    ".rm-l>li:last-child{border-bottom:2px solid " + ev.hair + "}",
    ".rm-apps{margin-top:16px}",
    ".rm-a{margin-top:48px}",
    ".os-btn.rm-x{color:" + RED + "}",
    ".os-btn.rm-x.f{color:#fff}",
    ".os-btn.rm-x.f:after{background:" + RED_PLATE + "}"
  ].join("\n")
);
