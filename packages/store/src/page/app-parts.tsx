// Parts of the app page: the fact ribbon, the two panels ("What it can access" and "From source to
// your TV", short rows in plain words), the app's own words (About) and the access list the
// community warning shows.
// Written for TizenShelf (GPL-3.0).

import { h, type VNode } from "preact";
import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import {
  dayText,
  hostGroups,
  sizeText,
  sourceOf,
  textsOf,
  versionOf,
  versionText
} from "./entry-info";
import { addCss } from "./css";
import { Focusable } from "./focusable";
import { addStrings, t } from "./i18n";
import { Icon, type IconName } from "./icons";
import { accessFor, type Access } from "./privileges";
import { GRID, colors, ev, move, type as typeScale } from "./tokens";

addStrings({
  "app.category": "Category",
  "app.checked": "Checked",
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
  ".os-about{margin-top:44px}" +
    ".os-about h4{margin:0 0 14px;font-size:26px;font-weight:700}" +
    ".os-about p{margin:0 0 22px;max-width:30em;font-size:26px;line-height:1.45;color:" +
    colors.text2 +
    ";white-space:pre-line}" +
    ".os-about dl{display:flex;flex-wrap:wrap;margin:0}" +
    ".os-about dl>div{min-width:0;padding:0 40px 14px 0}" +
    ".os-about dt{font-size:" +
    String(typeScale.secondary) +
    "px;color:" +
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

// ---- the Evening app page: the facts and the two panels ----
// The facts are a line of their own under the header: each as wide as its words, no columns or
// rules (five short values, not a table). The two panels are told apart by what they hold: what it
// can reach is a list and takes the wider side; the route from its source to this TV is three
// short rows, each a tick and a sentence.

addCss(
  ".ap-rib{display:flex;margin-top:48px}" +
    ".ap-rib>div{flex:0 1 auto;min-width:0}" +
    ".ap-rib>div+div{margin-left:72px}" +
    "html[dir=rtl] .ap-rib>div+div{margin-left:0;margin-right:72px}" +
    // labels at the secondary size: 20 px is too small to read from the sofa
    ".ap-rib>div>span{display:block;margin-bottom:4px;font-size:" +
    String(typeScale.secondary) +
    "px;font-weight:500;color:" +
    ev.muted +
    "}" +
    ".ap-rib b{display:flex;align-items:center;font-size:" +
    String(typeScale.body) +
    "px;font-weight:600;white-space:nowrap}" +
    ".ap-rib b>bdi,.ap-rib b>span{min-width:0;overflow:hidden;text-overflow:ellipsis}" +
    ".ap-rib b svg{flex:none;margin-right:10px;color:" +
    ev.passed +
    "}" +
    ".ap-pans{display:flex;align-items:flex-start;margin-top:40px}" +
    ".ap-pan{position:relative;flex:5 1 0;min-width:0;padding:26px 34px 14px;border-radius:" +
    String(ev.radius.panel) +
    "px;background:" +
    ev.panel +
    ";transform:scale(1);transition:" +
    move("transform", ev.ms.focus) +
    "}" +
    ".ap-pan.wide{flex-grow:7}" +
    ".ap-pan+.ap-pan{margin-left:" +
    String(GRID.gutter) +
    "px}" +
    "html[dir=rtl] .ap-pan+.ap-pan{margin-left:0;margin-right:" +
    String(GRID.gutter) +
    "px}" +
    // focused: a little lift, a shadow drawn once and a lighter fill, both fading in
    ".ap-pan:before,.ap-pan:after{content:'';position:absolute;left:0;top:0;right:0;bottom:0;border-radius:" +
    String(ev.radius.panel) +
    "px;opacity:0;transition:" +
    move("opacity", ev.ms.focus) +
    "}" +
    ".ap-pan:before{box-shadow:" +
    ev.shadow.row +
    "}" +
    ".ap-pan:after{background:rgba(255,255,255,.06)}" +
    ".ap-pan.f{transform:scale(" +
    String(ev.lift.panel) +
    ")}" +
    ".ap-pan.f:before,.ap-pan.f:after{opacity:1}" +
    ".ap-pan h5{margin:0 0 14px;font-size:" +
    String(typeScale.body) +
    "px;font-weight:700;letter-spacing:-.01em}" +
    ".ap-r{position:relative;display:flex;align-items:flex-start;padding:9px 0;font-size:" +
    String(typeScale.secondary) +
    "px;line-height:1.35;color:" +
    ev.text2 +
    "}" +
    ".ap-r>div{min-width:0;word-wrap:break-word}" +
    // a dot between two words (a drawn one: the font's own sits too close to the second)
    ".os-sep{display:inline-block;width:5px;height:5px;margin:0 12px;border-radius:50%;vertical-align:middle;background:currentColor;opacity:.8}" +
    // version and place: side by side, the place on a line of its own when it is long
    ".ap-r .src{display:flex;flex-wrap:wrap;align-items:center}" +
    ".ap-r .src>bdi{min-width:0;max-width:100%;word-wrap:break-word}" +
    ".ap-r small{display:block;margin-top:2px;font-size:" +
    String(typeScale.secondary) +
    "px;color:" +
    ev.muted +
    "}" +
    ".ap-r .g{display:flex;align-items:center;justify-content:center;flex:none;width:44px;height:44px;margin-right:22px;border-radius:50%;background:rgba(255,255,255,.12)}" +
    ".ap-r .g.w{background:rgba(255,176,77,.2);color:" +
    ev.attention +
    "}" +
    ".ap-r .g.ok{background:rgba(110,214,140,.18);color:" +
    ev.passed +
    "}" +
    "html[dir=rtl] .ap-r .g{margin-right:0;margin-left:22px}"
);

/** Category, how it was checked, size, version and what it needs, in one ribbon of facts. */
export function Ribbon(props: { entry: CatalogEntry; version?: string }): VNode {
  const e = props.entry;
  const cell = (label: string, value: VNode | VNode[] | string): VNode => (
    <div>
      <span>{label}</span>
      <b data-trunc="1">{value}</b>
    </div>
  );
  // the shield sits beside the word, as a flex item of the cell's value (never above it)
  const checked =
    e.badge === "community"
      ? [<span key="w">{t("common.community")}</span>]
      : [
          <Icon key="i" name={e.badge === "verified" ? "shieldok" : "shield"} size={30} />,
          <span key="w">{t(e.badge === "verified" ? "common.verified" : "common.reviewed")}</span>
        ];
  return (
    <div class="ap-rib">
      {cell(t("app.category"), t("common." + e.category))}
      {cell(t("app.checked"), checked)}
      {cell(t("app.size"), sizeText(e.artifact.size))}
      {cell(t("app.version"), <bdi>{"‪" + versionText(props.version ?? versionOf(e)) + "‬"}</bdi>)}
      {cell(t("app.runsOn"), t("app.tizenUp", { v: e.minTizen }))}
    </div>
  );
}

function PanelRow(props: {
  icon: IconName;
  tone?: "w" | "ok";
  title: string;
  detail: VNode | string;
}): VNode {
  return (
    <div class="ap-r">
      <span class={"g" + (props.tone ? " " + props.tone : "")}>
        <Icon name={props.icon} size={24} />
      </span>
      <div>
        {props.title}
        <small>{props.detail}</small>
      </div>
    </div>
  );
}

/** What the app can reach: the DevTools warning, the sites (all of them, in one line), each privilege. */
export function ReachPanel(props: { entry: CatalogEntry }): VNode {
  return (
    <Focusable id="app-access" group="app-side" class="ap-pan wide">
      <h5>{t("app.access")}</h5>
      {accessRows(props.entry).map((row, i) => (
        <PanelRow
          key={i}
          icon={row.icon}
          tone={row.warn ? "w" : undefined}
          title={row.title}
          detail={row.hosts?.length ? "‪" + row.hosts.join(", ") + "‬" : row.detail}
        />
      ))}
    </Focusable>
  );
}

/** How it got here: who approved which version from where, the pinned file, the TV's own step. */
export function ChecksPanel(props: { entry: CatalogEntry; installedAt?: string }): VNode {
  const e = props.entry;
  const src = sourceOf(e);
  const from = (
    <span class="src">
      <bdi>{versionText(src.tag.replace(/^v(?=\d)/, ""))}</bdi>
      <i class="os-sep" />
      <bdi>{src.place}</bdi>
    </span>
  );
  const date = dayText(e.rollout.mergedAt);
  return (
    <Focusable id="app-checks" group="app-side" class="ap-pan">
      <h5>{t("app.route")}</h5>
      {e.badge === "community" ? (
        <PanelRow
          icon="warn"
          tone="w"
          title={t("app.communityStop")}
          detail={t("app.communityDetail")}
        />
      ) : (
        <PanelRow
          icon="check"
          tone="ok"
          title={t(e.rollout.approvedBy === "human" ? "app.approvedHuman" : "app.approvedAuto", {
            date: date
          })}
          detail={from}
        />
      )}
      <PanelRow icon="check" tone="ok" title={t("app.pinned")} detail={t("app.pinnedDetail")} />
      {props.installedAt ? (
        <PanelRow
          icon="check"
          tone="ok"
          title={t("app.yourTv")}
          detail={t("app.installedOn", { date: dayText(props.installedAt) })}
        />
      ) : (
        <PanelRow icon="lock" title={t("app.yourTv")} detail={t("app.signed")} />
      )}
    </Focusable>
  );
}
