// Parts of the app page: the facts row, the route line ("From source to your TV") and the access list.
// Written for TizenShelf (GPL-3.0).

import { h, type VNode } from "preact";
import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import { dayText, hostGroups, sizeText, sourceOf, textsOf, versionOf } from "./entry-info";
import { addCss } from "./css";
import { Focusable } from "./focusable";
import { addStrings, t } from "./i18n";
import { Icon } from "./icons";
import { Panel } from "./kit";
import { ScrollArea } from "./scroll";
import { accessFor, type Access } from "./privileges";
import { colors } from "./tokens";

addStrings({
  "app.version": "Version",
  "app.size": "Size",
  "app.released": "Released",
  "app.runsOn": "Runs on",
  "app.tizenUp": "Tizen {v}+",
  "app.route": "From source to your TV",
  "app.source": "Source",
  "app.pinned": "Pinned",
  "app.pinnedDetail": "File matches the catalog",
  "app.reviewedStop": "Reviewed",
  "app.communityStop": "Community",
  "app.communityDetail": "Not reviewed by TizenShelf",
  "app.approvedHuman": "Approved by a person, {date}",
  "app.approvedAuto": "Checked automatically, {date}",
  "app.yourTv": "Your TV",
  "app.signed": "Signed when you install",
  "app.installedOn": "Installed {date}",
  "app.access": "What it can access",
  "app.nothing": "Nothing special",
  "app.nothingDetail": "It asks for no access beyond showing its own screen.",
  "app.devtools": "DevTools relaunch",
  "app.devtoolsDetail": "Starts with the debugger open, so anyone on your network can inspect it.",
  "app.about": "About",
  "app.license": "Licence",
  "app.homepage": "Website",
  "app.sourceCode": "Source code"
});

addCss(
  // equal cells, never narrower than their value (a long label wraps instead); when the values do
  // not fit side by side, the cells wrap onto a second row
  ".os-facts{display:flex;flex-wrap:wrap;padding:20px 28px 14px}" +
    ".os-facts>div{flex:1 1 0;padding:0 16px 8px 0}" +
    ".os-facts>div:last-child{padding-right:0}" +
    ".os-facts .os-label{display:block}" +
    ".os-facts b{display:block;margin-top:2px;font-size:34px;font-weight:700;white-space:nowrap}" +
    ".os-route h4,.os-acc h4{margin:0 0 20px;font-size:26px;font-weight:700}" +
    ".os-acc h4{margin-bottom:4px}" +
    ".os-stops{position:relative;display:flex}" +
    ".os-stop{position:relative;flex:1;padding-right:12px}" +
    // A passed stop is a filled dot with a check; a stop not reached yet is an open ring.
    ".os-stop i{display:flex;align-items:center;justify-content:center;position:relative;z-index:1;width:38px;height:38px;border-radius:50%;background:" +
    colors.ok +
    ";color:" +
    colors.ground +
    ";border:6px solid " +
    colors.ok +
    "}" +
    ".os-stop.open i{background:" +
    colors.ground +
    ";border-color:" +
    colors.overlay +
    "}" +
    ".os-stop u{position:absolute;left:19px;top:16px;width:100%;height:6px;border-radius:3px;background:" +
    colors.overlay +
    "}" +
    ".os-stop u.ok{background:" +
    colors.ok +
    "}" +
    ".os-stop b{display:block;margin-top:14px;font-size:25px}" +
    ".os-stop span{display:block;font-size:22px;line-height:1.3;color:" +
    colors.muted +
    ";word-wrap:break-word;white-space:pre-line}" +
    ".os-acc{padding:22px 28px 8px}" +
    ".os-ar{display:flex;padding:14px 0;border-bottom:2px solid " +
    colors.overlay +
    "}" +
    ".os-ar:last-child{border-bottom:0}" +
    ".os-ar>*+*{margin-left:16px}" +
    ".os-ar .os-ic{margin-top:2px;color:" +
    colors.text2 +
    "}" +
    ".os-ar>div{min-width:0}" +
    ".os-ar b{display:block;font-size:26px;font-weight:700;word-wrap:break-word}" +
    ".os-ar span{display:block;font-size:22px;color:" +
    colors.muted +
    "}" +
    // one host per line, never broken inside a name; a name too long for the panel ends in "..."
    ".os-ar ul{margin:8px 0 0;padding:0;list-style:none}" +
    ".os-ar li{font-size:24px;line-height:1.4;color:" +
    colors.text2 +
    ";white-space:nowrap;overflow:hidden;text-overflow:ellipsis}" +
    ".os-ar.warn{margin:6px -16px;padding:14px 16px;border-radius:12px;border-bottom:0;background:" +
    colors.warnPlate +
    "}" +
    ".os-ar.warn .os-ic,.os-ar.warn b{color:" +
    colors.warn +
    "}" +
    ".os-acc.f,.os-acc.os-row.f{box-shadow:" +
    "inset 0 0 0 5px " +
    colors.focus +
    "}"
);

addCss(
  ".os-about{margin-top:44px}" +
    ".os-about h4{margin:0 0 14px;font-size:26px;font-weight:700}" +
    ".os-about p{margin:0 0 22px;max-width:30em;font-size:26px;line-height:1.45;color:" +
    colors.text2 +
    ";white-space:pre-line}" +
    ".os-about dl{display:flex;flex-wrap:wrap;margin:0}" +
    ".os-about dl>div{min-width:0;padding:0 40px 14px 0}" +
    ".os-about dt{font-size:22px;color:" +
    colors.muted +
    "}" +
    ".os-about dl>div,.os-about dd{max-width:100%}" +
    ".os-about dd{margin:2px 0 0;font-size:24px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}"
);

// An address as people read it: no scheme, no trailing slash. The TV has no browser to open it.
function linkText(url: string): string {
  return url.replace(/^https:\/\//, "").replace(/\/$/, "");
}

/** The app's own words and where it comes from: description, licence, website, source code. */
export function About(props: { entry: CatalogEntry }): VNode | null {
  const e = props.entry;
  const description = textsOf(e).description;
  const facts: [string, string][] = [];
  if (e.license) facts.push([t("app.license"), e.license]);
  if (e.links?.homepage) facts.push([t("app.homepage"), linkText(e.links.homepage)]);
  if (e.links?.source) facts.push([t("app.sourceCode"), linkText(e.links.source)]);
  if (!description && facts.length === 0) return null;
  return (
    <div class="os-about">
      <h4>{t("app.about")}</h4>
      {/* catalog text is often English inside a right-to-left page: isolated, it keeps its order */}
      {description ? (
        <p>
          <bdi>{description}</bdi>
        </p>
      ) : null}
      {facts.length ? (
        <dl>
          {facts.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd data-trunc="1">{"\u202A" + value + "\u202C"}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </div>
  );
}

/** The access panel's own height around its rows: padding and the heading. */
const ACC_HEAD = 22 + 8 + 38;

/** The facts row, a panel in the app page's flowing column. */
export function Facts(props: { entry: CatalogEntry }): VNode {
  const e = props.entry;
  const cell = (label: string, value: string): VNode => (
    <div>
      <span class="os-label">{label}</span>
      <b>{value}</b>
    </div>
  );
  return (
    <Panel class="os-facts">
      {cell(t("app.version"), "\u202A" + versionOf(e) + "\u202C")}
      {cell(t("app.size"), sizeText(e.artifact.size))}
      {cell(t("app.released"), dayText(e.rollout.mergedAt))}
      {cell(t("app.runsOn"), t("app.tizenUp", { v: e.minTizen }))}
    </Panel>
  );
}

export function RouteLine(props: { entry: CatalogEntry; installedAt?: string }): VNode {
  const e = props.entry;
  const src = sourceOf(e);
  const reviewed = e.badge !== "community";
  const date = dayText(e.rollout.mergedAt);
  const stops = [
    { name: t("app.source"), detail: src.place + "\n" + src.tag, ok: true },
    { name: t("app.pinned"), detail: t("app.pinnedDetail"), ok: true },
    reviewed
      ? {
          name: t("app.reviewedStop"),
          detail: t(e.rollout.approvedBy === "human" ? "app.approvedHuman" : "app.approvedAuto", {
            date: date
          }),
          ok: true
        }
      : { name: t("app.communityStop"), detail: t("app.communityDetail"), ok: false },
    {
      name: t("app.yourTv"),
      detail: props.installedAt
        ? t("app.installedOn", { date: dayText(props.installedAt) })
        : t("app.signed"),
      ok: props.installedAt !== undefined
    }
  ];
  return (
    <div class="os-route">
      <h4>{t("app.route")}</h4>
      <div class="os-stops">
        {stops.map((stop, i) => (
          <div key={i} class={"os-stop" + (stop.ok ? "" : " open")}>
            {i < stops.length - 1 ? (
              <u class={stop.ok && (stops[i + 1] as { ok: boolean }).ok ? "ok" : ""} />
            ) : null}
            <i>{stop.ok ? <Icon name="check" size={22} /> : null}</i>
            <b>{stop.name}</b>
            <span>{stop.detail}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

interface Row extends Access {
  warn?: boolean;
  /** Hosts listed one per line under the row. */
  hosts?: string[];
}
/** Rows of the access list: the DevTools warning first, then the hosts, then each privilege. */
export function accessRows(e: CatalogEntry): Row[] {
  const rows: Row[] = [];
  if (e.debugStart) {
    rows.push({
      icon: "warn",
      title: t("app.devtools"),
      detail: t("app.devtoolsDetail"),
      warn: true
    });
  }
  const groups = hostGroups(e);
  groups.forEach((group) => {
    rows.push({
      icon: "globe",
      title: group.title,
      detail: group.detail ?? "",
      hosts: group.hosts
    });
  });
  e.privileges.forEach((p) => {
    const row = accessFor(p);
    if (!(groups.length > 0 && row.icon === "globe" && p.includes("internet"))) rows.push(row);
  });
  if (rows.length === 0) {
    rows.push({ icon: "power", title: t("app.nothing"), detail: t("app.nothingDetail") });
  }
  return rows;
}

/** The access list: every row, in a panel that scrolls when they are more than `max` px tall. */
export function AccessList(props: {
  entry: CatalogEntry;
  x: number;
  y: number;
  w: number;
  max: number;
}): VNode {
  const rows = accessRows(props.entry);
  return (
    <Panel x={props.x} y={props.y} w={props.w}>
      <Focusable id="app-access" group="app-side" class="os-acc os-row">
        <h4 data-grid="1">{t("app.access")}</h4>
        <ScrollArea max={props.max - ACC_HEAD}>
          {rows.map((row, i) => (
            <div key={i} class={"os-ar" + (row.warn ? " warn" : "")}>
              <Icon name={row.icon} size={32} />
              <div>
                <b>{row.title}</b>
                {row.detail ? <span>{row.detail}</span> : null}
                {row.hosts?.length ? (
                  <ul data-trunc="1">
                    {row.hosts.map((host) => (
                      <li key={host}>{"\u202A" + host + "\u202C"}</li>
                    ))}
                  </ul>
                ) : null}
              </div>
            </div>
          ))}
        </ScrollArea>
      </Focusable>
    </Panel>
  );
}
