// Settings: show apps nobody has reviewed.
// Written for TizenShelf (GPL-3.0).

import { h, type VNode } from "preact";
import type { Api, StoreState } from "../../api";
import { Callout, PaneHead, Toggle } from "../../components/settings-parts";
import { addStrings, t } from "../../i18n";

addStrings({
  "settings.unreviewed": "Unreviewed apps",
  "settings.unreviewed.lead":
    "The catalog lists apps nobody has reviewed as well. They are hidden unless you turn this on.",
  "settings.unreviewed.switch": "Show unreviewed apps",
  "settings.unreviewed.hidden": "Hidden",
  "settings.unreviewed.shown": "Shown",
  "settings.unreviewed.warnTitle": "Nobody has checked these apps",
  "settings.unreviewed.warn":
    "A review looks at what an app is built from and what it can reach. Unreviewed apps have had none, so install one only if you trust who made it."
});

export function UnreviewedPane(props: { state: StoreState; api: Api | null }): VNode {
  const on = props.state.settings.unreviewed;
  return (
    <div>
      <PaneHead title={t("settings.unreviewed")} lead={t("settings.unreviewed.lead")} />
      <div class="os-gap">
        <Toggle
          id="set-unrev"
          label={t("settings.unreviewed.switch")}
          on={on}
          onSelect={() => {
            if (props.api) void props.api.setSettings({ unreviewed: !on });
          }}
        />
      </div>
      <Callout
        tone="warn"
        title={t("settings.unreviewed.warnTitle")}
        body={t("settings.unreviewed.warn")}
      />
    </div>
  );
}
