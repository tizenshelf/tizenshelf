// SPDX-License-Identifier: GPL-3.0-only
// Settings: for developers. The switch that puts Testing in the bar at the top, with what it means,
// and what it left on the TV: the apps on trial and the computers that may put apps here.

import { h, type VNode } from "preact";
import { useState } from "preact/hooks";
import type { Api, StoreState } from "../../api";
import { Note, PaneHead, Toggle, useAction } from "../../components/settings-parts";
import { addCss, tallLine } from "../../css";
import { dayText } from "../../entry-info";
import { focus } from "../../focus";
import { addStrings, t } from "../../i18n";
import { Button } from "../../kit";
import { RunLine } from "../../loading";
import { sharedStore, useStore } from "../../state";
import { useTesting } from "../../testing-data";
import { removeAllWords } from "../../testing-lines";
import { ev, type as typeScale } from "../../tokens";

addStrings({
  "settings.dev": "For developers",
  "settings.dev.off": "Try apps before they are approved, and your own from a computer.",
  "settings.dev.on":
    "Testing is in the bar at the top. Try apps before they are approved, and your own from a computer.",
  "settings.dev.show": "Show Testing",
  "settings.dev.warn": "Nobody approved the apps in Testing. Try only what you would trust.",
  "settings.dev.trials": "{n, plural, one {# app on trial} other {# apps on trial}}",
  "settings.dev.oldest": "The oldest since {day}",
  "settings.dev.computers":
    "{n, plural, one {# computer may put apps here} other {# computers may put apps here}}",
  "settings.dev.forget": "Forget"
});

addCss(
  ".os-hr{display:flex;align-items:center;margin-top:20px;padding-top:20px;border-top:1px solid " +
    ev.sep +
    "}.os-hr>span{flex:1;min-width:0;padding-right:32px;font-weight:600;line-height:1.3}" +
    ".os-hr small{display:block;overflow:hidden;text-overflow:ellipsis;" +
    tallLine() +
    ";font-size:" +
    String(typeScale.secondary) +
    "px;font-weight:400;color:" +
    ev.muted +
    "}.os-hr>.os-btn+.os-btn{margin-left:24px}.os-tog+.os-hr{margin-top:44px}" +
    // (as high as the button whose place it takes)
    ".os-hr-go{display:flex;align-items:center;height:78px}"
);

export function DeveloperPane(props: { state: StoreState; api?: Api | null }): VNode {
  const { state, api } = props;
  const [message, run] = useAction();
  const { answer, lists } = useTesting(useStore(sharedStore()));
  // (said once, as it is turned on)
  const [said, setSaid] = useState(false);
  const on = state.settings.testing;
  // (one that was approved is the store's own app now)
  const trials = lists.here.filter((a) => a.adopted === undefined);
  const [asks, setAsks] = useState(false);
  const going = trials.some((a) =>
    state.queue.some((job) => job.entryId === a.id && job.kind === "remove")
  );
  const words = removeAllWords(trials);
  const oldest = trials.map((a) => a.app?.installedAt ?? "").sort()[0];
  const computers = answer?.computer.known ?? [];
  return (
    <div>
      <PaneHead title={t("settings.dev")} lead={t(on ? "settings.dev.on" : "settings.dev.off")} />
      <Toggle
        id="set-dev-testing"
        label={t("settings.dev.show")}
        hint={said && on ? t("settings.dev.warn") : undefined}
        on={on}
        onSelect={() => {
          setSaid(!on);
          if (api) void run(() => api.setSettings({ testing: !on }));
        }}
      />
      {trials.length > 0 ? (
        <div class="os-hr">
          <span>
            {asks ? words.name : t("settings.dev.trials", { n: trials.length })}
            <small>
              {going
                ? t("app.step.remove")
                : asks
                  ? words.summary
                  : t("settings.dev.oldest", { day: dayText(oldest) })}
            </small>
          </span>
          {going ? (
            <div class="os-hr-go">
              <RunLine width={120} />
            </div>
          ) : (
            <Button
              id="set-dev-removeall"
              group="set-pane"
              kind="secondary"
              label={t(asks ? "testing.keepThem" : "testing.removeThem")}
              onSelect={() => {
                setAsks(!asks);
              }}
            />
          )}
          {asks ? (
            <Button
              id="set-dev-removeyes"
              group="set-pane"
              kind="secondary"
              label={t("testing.removeThem")}
              onSelect={() => {
                // (its button goes with the question)
                focus.set("set-dev-testing");
                setAsks(false);
                if (api)
                  void run(() => Promise.all(trials.map((a) => api.remove(a.id))).then(() => ""));
              }}
            />
          ) : null}
        </div>
      ) : null}
      {computers.length > 0 ? (
        <div class="os-hr">
          <span>
            {t("settings.dev.computers", { n: computers.length })}
            <small>
              <bdi>{computers.map((c) => c.name).join(", ")}</bdi>
            </small>
          </span>
          <Button
            id="set-dev-forget"
            group="set-pane"
            kind="secondary"
            label={t("settings.dev.forget")}
            onSelect={() => {
              if (api) void run(() => api.testingForget());
            }}
          />
        </div>
      ) : null}
      <Note text={message} />
    </div>
  );
}
