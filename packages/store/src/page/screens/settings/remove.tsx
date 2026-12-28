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
import { sharedStore, type Failure, type LiveJob } from "../../state";
import { SELF } from "../../updater-host";

addStrings({
  "settings.remove": "Remove TizenShelf",
  "settings.remove.ask": "Remove TizenShelf from this TV?",
  "settings.remove.goes": "TizenShelf and its settings",
  "settings.remove.updater": "Its updater, which Apps does not show",
  "settings.remove.apps": "Also remove its apps ({n})",
  "settings.remove.appsOn": "They go with their data.",
  "settings.remove.appsOff":
    "They stay, but get no updates. Set TizenShelf up again with the same Android phone, or each app's next update deletes its data.",
  "settings.remove.stay": "Keep TizenShelf"
});

const appsOf = (state: StoreState): string[] =>
  state.apps.map((app) => app.entryId).filter((id) => id !== SELF);
const busy = (state: StoreState, id: string): boolean =>
  state.queue.some((job) => job.entryId === id);

/** The apps are being removed, and the store goes after them. */
let withApps = false;
/**
 * The apps first, the store last and only once they are gone: its updater comes to the front and
 * removes it. An app that stays (it is open, or the TV keeps it) keeps the store too. It goes on
 * when the person leaves this page.
 */
function removeWithApps(api: Api, state: StoreState): void {
  withApps = true;
  appsOf(state).forEach((id) => void api.remove(id));
  const store = sharedStore();
  const stop = store.subscribe(() => {
    const now = store.view().state;
    if (!now || appsOf(now).some((id) => busy(now, id))) return;
    stop();
    withApps = false;
    if (appsOf(now).length === 0) void api.remove(SELF);
  });
}

/** The store's own removal began: its job ends a moment before the removal screen covers this one. */
let leaving = false;

export function RemovePane(props: {
  state: StoreState;
  api: Api | null;
  /** The store's own job, as it runs. */
  job?: LiveJob;
  failed?: Failure;
  /** Asked for on another page: the focus starts on Keep, which goes back there. */
  ask?: boolean;
}): VNode {
  const [all, setAll] = useState(false);
  const { api, state } = props;
  const apps = appsOf(state);
  if (props.job?.kind === "remove") leaving = true;
  if (props.failed) leaving = false;
  const [, again] = useState(0);
  // (this page in sight again: the removal screen went without removing the store)
  useEffect(() => {
    const seen = (): void => {
      if (document.hidden) return;
      leaving = false;
      again((n) => n + 1);
    };
    document.addEventListener("visibilitychange", seen);
    return () => {
      document.removeEventListener("visibilitychange", seen);
    };
  }, []);
  const removing = withApps || leaving || busy(state, SELF);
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
          hint={t(all ? "settings.remove.appsOn" : "settings.remove.appsOff")}
          on={all}
          onSelect={() => {
            setAll(!all);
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
            if (!api || removing) return;
            if (all && apps.length > 0) removeWithApps(api, state);
            else void api.remove(SELF);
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
