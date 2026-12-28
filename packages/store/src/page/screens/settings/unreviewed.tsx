// SPDX-License-Identifier: GPL-3.0-only
// Settings: show apps nobody has reviewed.

import { h, type VNode } from "preact";
import type { Api, StoreState } from "../../api";
import { PaneHead, Toggle } from "../../components/settings-parts";
import { addStrings, t } from "../../i18n";

addStrings({
  "settings.unreviewed": "Unreviewed apps",
  "settings.unreviewed.risk":
    "Nobody has reviewed these apps. Install one only if you trust who made it.",
  "settings.unreviewed.switch": "Show unreviewed apps",
  "settings.hidden": "Hidden",
  "settings.shown": "Shown"
});

export function UnreviewedPane(props: { state: StoreState; api: Api | null }): VNode {
  const on = props.state.settings.unreviewed;
  return (
    <div>
      <PaneHead
        title={t(on ? "settings.shown" : "settings.hidden")}
        lead={t("settings.unreviewed.risk")}
      />
      <Toggle
        id="set-unrev"
        label={t("settings.unreviewed.switch")}
        on={on}
        onSelect={() => {
          if (props.api) void props.api.setSettings({ unreviewed: !on });
        }}
      />
    </div>
  );
}
