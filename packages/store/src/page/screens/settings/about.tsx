// SPDX-License-Identifier: GPL-3.0-only
// Settings: about (version, catalog, licence, where to read more and report, credits).

import { h, type VNode } from "preact";
import { addCss } from "../../css";
import { ev, type as typeScale } from "../../tokens";
import { Facts, PaneHead } from "../../components/settings-parts";
import { Focusable } from "../../focusable";
import { addStrings, t } from "../../i18n";
import type { StoreState } from "../../api";
import { dayText, timeText } from "../../entry-info";
import { Qr } from "../../search-qr";
import { WEBSITE } from "../../help-link";
import { SELF } from "../../updater-host";

const REPORT = "https://github.com/tizenshelf/tizenshelf/issues/new?template=bug.yml";
/** The address as a person types it: no scheme, no form choice, no closing slash. */
const shown = (url: string): string =>
  url
    .replace(/^https:\/\//, "")
    .replace(/\?.*$/, "")
    .replace(/\/new$|\/$/, "");

/** When the catalog was last fetched, in the page's words; nothing before the first time. */
export function catalogTime(state: StoreState | null): string {
  const at = state?.catalog?.fetchedAt;
  if (!at || isNaN(Date.parse(at))) return "";
  const time = timeText(at);
  return new Date(at).toDateString() === new Date().toDateString()
    ? t("settings.about.catalogToday", { time: time })
    : t("settings.about.catalogDay", { date: dayText(at), time: time });
}
/** The signed catalog's version and time. */
function catalogLine(state: StoreState | null): string {
  const time = catalogTime(state);
  const n = state?.catalog?.version;
  if (time === "") return t("settings.about.catalogNone");
  return (n === undefined ? "" : t("settings.about.catalogVersion", { n: String(n) }) + " ") + time;
}
/** The store's own version, from its config.xml as the service read it at start. */
export function ownVersion(state: StoreState | null): string {
  const own = state?.apps.find((app) => app.entryId === SELF);
  return own?.widget ?? own?.version ?? "";
}

/** A QR with its name and its address as text, for a phone's camera or to type. */
function Link(props: { title: string; url: string }): VNode {
  return (
    <div class="ab-l">
      <Qr text={props.url} size={160} />
      <div>
        <b>{props.title}</b>
        <em dir="ltr">
          {/* it may break after a slash */}
          {shown(props.url).replace(/\//g, "/\u200b")}
        </em>
      </div>
    </div>
  );
}

addStrings({
  "settings.about": "About TizenShelf",
  "settings.about.lead": "A store for apps on your Samsung TV, made by the community.",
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

const CREDITS: [string, string][] = [
  ["TizenBrew, TizenBrew Installer, TizenTube", "reisxd"],
  ["NuvioTVSmart", "NuvioMedia"]
];

/** The pane has nothing to press: it takes focus as a whole, so Right enters it and Down scrolls it. */
export function AboutPane(props: { state: StoreState | null }): VNode {
  const test = props.state !== null && props.state.release !== true;
  return (
    <Focusable id="set-about" group="set-pane" class="os-pane-f">
      <PaneHead title={"TizenShelf " + ownVersion(props.state)} lead={t("settings.about.lead")} />
      {test ? <p class="ab-test">{t("settings.about.test")}</p> : null}
      <Facts
        rows={[
          { label: t("settings.about.catalog"), value: catalogLine(props.state) },
          { label: t("settings.about.licence"), value: t("settings.about.gpl") }
        ]}
      />
      <div class="ab-ls">
        <Link title={t("settings.about.website")} url={WEBSITE} />
        <Link title={t("settings.about.report")} url={REPORT} />
      </div>
      <div class="ab-c">
        <span class="os-label">{t("settings.about.credits")}</span>
        {CREDITS.map(([names, by]) => (
          <div key={by}>
            {names} <em>{t("settings.about.by", { name: by })}</em>
          </div>
        ))}
      </div>
    </Focusable>
  );
}

const small = "font-style:normal;font-size:" + String(typeScale.secondary) + "px;color:" + ev.muted;
addCss(
  [
    ".ab-test{margin:8px 0 0;font-weight:600;color:" + ev.attention + "}",
    ".ab-ls{display:flex}",
    ".ab-l{display:flex;align-items:center;flex:0 1 560px;min-width:0;margin-top:28px}",
    ".ab-l svg{flex:none}",
    ".ab-l>div{min-width:0;margin:0 28px}",
    ".ab-l b{display:block;margin-bottom:8px;font-weight:700;line-height:1.2}",
    ".ab-l em{display:block;" + small + ";line-height:1.35}",
    ".ab-c{margin-top:40px;padding-top:22px;border-top:2px solid " +
      ev.hair +
      ";font-weight:500;line-height:1.45}",
    ".ab-c .os-label{display:block;margin-bottom:6px;font-weight:400}",
    ".ab-c em{" + small + "}"
  ].join("\n") + "\n"
);
