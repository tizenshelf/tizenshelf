// SPDX-License-Identifier: GPL-3.0-only
// Settings: about (version, catalog, licence, where to read more and report, credits).

import { h, type VNode } from "preact";
import { addCss } from "../../css";
import { ev, type as typeScale } from "../../tokens";
import { PaneHead } from "../../components/settings-parts";
import { Focusable } from "../../focusable";
import { addStrings, t } from "../../i18n";
import type { StoreState } from "../../api";
import { dayText, timeText } from "../../entry-info";
import { Qr } from "../../search-qr";

const WEBSITE = "https://tizenshelf.github.io/tizenshelf/";
const REPORT = "https://github.com/tizenshelf/tizenshelf/issues/new?template=bug.yml";
/** The address as a person types it: no scheme, no form choice, no closing slash. */
const shown = (url: string): string =>
  url
    .replace(/^https:\/\//, "")
    .replace(/\?.*$/, "")
    .replace(/\/$/, "");

/** The signed catalog's version and when it was last fetched, in the page's words. */
function catalogLine(state: StoreState | null): string {
  const catalog = state?.catalog;
  const at = catalog?.fetchedAt;
  if (!catalog || !at || isNaN(Date.parse(at))) return t("settings.about.catalogNone");
  const time = timeText(at);
  const n = catalog.version;
  return (
    (n === undefined ? "" : t("settings.about.catalogVersion", { n: String(n) }) + " ") +
    (new Date(at).toDateString() === new Date().toDateString()
      ? t("settings.about.catalogToday", { time: time })
      : t("settings.about.catalogDay", { date: dayText(at), time: time }))
  );
}

/** A QR with its name and its address as text, for a phone's camera or to type. */
function Link(props: { title: string; url: string }): VNode {
  return (
    <div class="os-about-l">
      <Qr text={props.url} size={160} />
      <div>
        <b>{props.title}</b>
        <em>{shown(props.url)}</em>
      </div>
    </div>
  );
}

addStrings({
  "settings.about": "About TizenShelf",
  "settings.about.lead": "A store for apps on your Samsung TV, made by the community.",
  "settings.about.version": "Version",
  "settings.about.licence": "Licence",
  "settings.about.gpl": "GPL-3.0, free software",
  "settings.about.catalog": "Catalog",
  "settings.about.catalogVersion": "Version {n}.",
  "settings.about.catalogToday": "Updated today at {time}",
  "settings.about.catalogDay": "Updated {date} at {time}",
  "settings.about.catalogNone": "Not loaded yet",
  "settings.about.website": "Website",
  "settings.about.report": "Report a problem",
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
        <div>
          <span class="os-label">{t("settings.about.catalog")}</span>
          <b>{catalogLine(props.state)}</b>
        </div>
        <div>
          <span class="os-label">{t("settings.about.licence")}</span>
          <b>{t("settings.about.gpl")}</b>
        </div>
      </div>
      <div class="os-about-ls">
        <Link title={t("settings.about.website")} url={WEBSITE} />
        <Link title={t("settings.about.report")} url={REPORT} />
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

addCss(
  [
    ".os-about-ls{margin-top:24px}",
    ".os-about-l{display:flex;align-items:center;margin-top:16px}",
    ".os-about-l svg{flex:none}",
    ".os-about-l>div{min-width:0;margin:0 24px}",
    ".os-about-l b{display:block;font-size:" + String(typeScale.body) + "px;font-weight:600}",
    ".os-about-l em{display:block;margin-top:8px;font-style:normal;font-size:" +
      String(typeScale.secondary) +
      "px;color:" +
      ev.muted +
      ";word-wrap:break-word}"
  ].join("\n") + "\n"
);
