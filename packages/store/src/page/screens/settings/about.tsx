// SPDX-License-Identifier: GPL-3.0-only
// Settings: about (version, credits with addresses as text, licence).

import { h, type VNode } from "preact";
import { PaneHead } from "../../components/settings-parts";
import { Focusable } from "../../focusable";
import { addStrings, t } from "../../i18n";
import type { StoreState } from "../../api";

addStrings({
  "settings.about": "About TizenShelf",
  "settings.about.lead": "A store for apps on your Samsung TV, made by the community.",
  "settings.about.version": "Version",
  "settings.about.licence": "Licence",
  "settings.about.gpl": "GNU General Public License, version 3 only",
  "settings.about.credits": "Credits",
  "settings.about.by": "by {name}",
  "settings.about.test": "Test build, not a release"
});

const CREDITS = [
  { name: "TizenBrew", by: "reisxd", url: "github.com/reisxd/TizenBrew" },
  { name: "TizenBrew Installer", by: "reisxd", url: "github.com/reisxd/TizenBrew-Installer" },
  { name: "TizenTube", by: "reisxd", url: "github.com/reisxd/TizenTube" },
  { name: "NuvioTVSmart", by: "NuvioMedia", url: "github.com/NuvioMedia/NuvioTVSmart" }
];

/** The pane has nothing to press: it takes focus as a whole, so Right enters it and Down scrolls it. */
export function AboutPane(props: { state: StoreState | null }): VNode {
  // The store's own version, from its config.xml as the service read it at start.
  const own = props.state?.apps.find((app) => app.entryId === "tizenshelf");
  const test = props.state !== null && props.state.release !== true;
  return (
    <Focusable id="set-about" group="set-pane" class="os-pane-f">
      <PaneHead title={t("settings.about")} lead={t("settings.about.lead")} />
      <div class="os-sfacts">
        <div>
          <span class="os-label">{t("settings.about.version")}</span>
          <b>{own?.widget ?? own?.version ?? "?"}</b>
          {test ? <em class="os-about-test">{t("settings.about.test")}</em> : null}
        </div>
        <div style={{ flex: 2 }}>
          <span class="os-label">{t("settings.about.licence")}</span>
          <b>{t("settings.about.gpl")}</b>
        </div>
      </div>
      <h3 class="os-h3">{t("settings.about.credits")}</h3>
      <div class="os-credits">
        {CREDITS.map((c) => (
          <div key={c.name}>
            <b>{c.name}</b>
            <span>{t("settings.about.by", { name: c.by })}</span>
            <em>{c.url}</em>
          </div>
        ))}
      </div>
    </Focusable>
  );
}
