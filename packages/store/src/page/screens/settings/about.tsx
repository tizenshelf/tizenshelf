// Settings: about (version, credits with addresses as text, licence).
// Written for TizenShelf (GPL-3.0).

import { h, type VNode } from "preact";
import { PaneHead } from "../../components/settings-parts";
import { Focusable } from "../../focusable";
import { addStrings, t } from "../../i18n";

addStrings({
  "settings.about": "About TizenShelf",
  "settings.about.lead": "A store for apps on your Samsung TV, made by the community.",
  "settings.about.version": "Version",
  "settings.about.licence": "Licence",
  "settings.about.licenceText": "GNU General Public License, version 3 only. The source is open.",
  "settings.about.credits": "Credits",
  "settings.about.by": "by {name}"
});

export const VERSION = "0.0.0"; // ponytail: filled by the release build when versions exist
const CREDITS = [
  { name: "TizenBrew", by: "reisxd", url: "github.com/reisxd/TizenBrew" },
  { name: "TizenBrew Installer", by: "reisxd", url: "github.com/reisxd/TizenBrew-Installer" },
  { name: "TizenTube", by: "reisxd", url: "github.com/reisxd/TizenTube" },
  { name: "NuvioTVSmart", by: "NuvioMedia", url: "github.com/NuvioMedia/NuvioTVSmart" }
];

/** The pane has nothing to press: it takes focus as a whole, so Right enters it and Down scrolls it. */
export function AboutPane(): VNode {
  return (
    <Focusable id="set-about" group="set-pane" class="os-pane-f">
      <PaneHead title={t("settings.about")} lead={t("settings.about.lead")} />
      <div class="os-sfacts">
        <div>
          <span class="os-label">{t("settings.about.version")}</span>
          <b>{VERSION}</b>
        </div>
        <div style={{ flex: 2 }}>
          <span class="os-label">{t("settings.about.licence")}</span>
          <b>{t("settings.about.licenceText")}</b>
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
