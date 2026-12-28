// SPDX-License-Identifier: GPL-3.0-only
// Settings: updates and quiet hours.

import { h, type VNode } from "preact";
import type { Policy, StoreState } from "../../api";
import { extras } from "../../components/settings-extras";
import { Note, Segmented, Stepper, Toggle, useAction } from "../../components/settings-parts";
import { addCss } from "../../css";
import { addStrings, t } from "../../i18n";
import { two } from "../../entry-info";
import { RestartLimit } from "../../limit";
import type { Api } from "../../api";

addStrings({
  "settings.updates": "Updates and quiet hours",
  "settings.updates.only": "Apps update by themselves only in these hours.",
  "settings.updates.from": "From",
  "settings.updates.until": "Until",
  "settings.updates.policy": "For new apps",
  "settings.updates.early": "Get new versions two days early",
  "settings.updates.earlyRisk": "Fewer people have tried them."
});

/** The full hour before (-1) or after (+1) "HH:MM", around midnight. */
export function nextHour(time: string, way: 1 | -1): string {
  const [hour, minutes] = time.split(":").map(Number);
  return two((hour + (way > 0 ? 1 : minutes > 0 ? 0 : 23)) % 24) + ":00";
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
      <div>
        <Stepper
          id="set-qs"
          label={t("settings.updates.from")}
          less={t("quiet.earlierStart")}
          more={t("quiet.laterStart")}
          value={s.quietStart}
          onMinus={() => {
            set({ quietStart: nextHour(s.quietStart, -1) });
          }}
          onPlus={() => {
            set({ quietStart: nextHour(s.quietStart, 1) });
          }}
        />
        <Stepper
          id="set-qe"
          label={t("settings.updates.until")}
          less={t("quiet.earlierEnd")}
          more={t("quiet.laterEnd")}
          value={s.quietEnd}
          onMinus={() => {
            set({ quietEnd: nextHour(s.quietEnd, -1) });
          }}
          onPlus={() => {
            set({ quietEnd: nextHour(s.quietEnd, 1) });
          }}
        />
      </div>
      <p class="os-lead set-only">{t("settings.updates.only")}</p>
      <div class="set-pol">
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
      <Toggle
        id="set-early"
        label={t("settings.updates.early")}
        hint={t("settings.updates.earlyRisk")}
        on={s.earlyGroup}
        onSelect={() => {
          set({ earlyGroup: !s.earlyGroup });
        }}
      />
      <div class="set-lim">
        <RestartLimit />
      </div>
      <Note text={message} />
    </div>
  );
}

addCss(
  // the times begin where a page's first line stands
  ".set-lim{margin-top:44px}.set-only{margin-top:26px}.set-pol{margin-top:44px}.set-pol .os-label{display:block;margin-bottom:14px;font-weight:400}"
);
