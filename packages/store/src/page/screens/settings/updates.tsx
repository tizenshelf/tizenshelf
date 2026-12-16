// SPDX-License-Identifier: GPL-3.0-only
// Settings: updates and quiet hours.

import { h, type VNode } from "preact";
import type { Policy, StoreState } from "../../api";
import { extras } from "../../components/settings-extras";
import {
  Note,
  PaneHead,
  Segmented,
  Stepper,
  Toggle,
  useAction
} from "../../components/settings-parts";
import { addStrings, t } from "../../i18n";
import { two } from "../../entry-info";
import type { Api } from "../../api";

addStrings({
  "settings.updates": "Updates and quiet hours",
  "settings.updates.lead":
    "Automatic updates run only inside quiet hours, so nothing changes while you watch.",
  "settings.updates.from": "From",
  "settings.updates.until": "Until",
  "settings.updates.policy": "For new apps",
  "settings.updates.early": "Get new versions two days early",
  "settings.updates.earlyRisk": "Fewer people have tried them."
});

const STEP_MIN = 30;
/** "HH:MM" moved by `delta` minutes, around midnight. */
export function shiftTime(time: string, delta: number): string {
  const parts = time.split(":");
  const total = (Number(parts[0]) * 60 + Number(parts[1]) + delta + 1440) % 1440;
  const hh = Math.floor(total / 60);
  const mm = total % 60;
  return two(hh) + ":" + two(mm);
}

export function UpdatesPane(props: { state: StoreState; api: Api | null }): VNode {
  const s = props.state.settings;
  const [message, run] = useAction();
  const policy = (s as { defaultPolicy?: Policy }).defaultPolicy ?? "ask";
  const set = (patch: Record<string, unknown>): void => {
    if (props.api) void props.api.setSettings(patch);
  };
  return (
    <div>
      <PaneHead title={t("settings.updates")} lead={t("settings.updates.lead")} />
      <div class="os-gap">
        <Stepper
          id="set-qs"
          label={t("settings.updates.from")}
          less={t("quiet.earlierStart")}
          more={t("quiet.laterStart")}
          value={s.quietStart}
          onMinus={() => {
            set({ quietStart: shiftTime(s.quietStart, -STEP_MIN) });
          }}
          onPlus={() => {
            set({ quietStart: shiftTime(s.quietStart, STEP_MIN) });
          }}
        />
        <Stepper
          id="set-qe"
          label={t("settings.updates.until")}
          less={t("quiet.earlierEnd")}
          more={t("quiet.laterEnd")}
          value={s.quietEnd}
          onMinus={() => {
            set({ quietEnd: shiftTime(s.quietEnd, -STEP_MIN) });
          }}
          onPlus={() => {
            set({ quietEnd: shiftTime(s.quietEnd, STEP_MIN) });
          }}
        />
      </div>
      <div class="os-gap">
        <span class="os-label">{t("settings.updates.policy")}</span>
        <Segmented
          idPrefix="set-pol-"
          value={policy}
          options={(["auto", "ask", "manual"] as Policy[]).map((p) => ({
            value: p,
            label: t("myApps.policy." + p)
          }))}
          onPick={(p) => {
            const setPolicy = extras.setDefaultPolicy;
            void run(setPolicy ? () => setPolicy(p as Policy) : undefined);
          }}
        />
      </div>
      <div class="os-gap">
        <Toggle
          id="set-early"
          label={t("settings.updates.early")}
          hint={t("settings.updates.earlyRisk")}
          on={s.earlyGroup}
          onSelect={() => {
            set({ earlyGroup: !s.earlyGroup });
          }}
        />
      </div>
      <Note text={message} />
    </div>
  );
}
