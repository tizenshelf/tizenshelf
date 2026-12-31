// SPDX-License-Identifier: GPL-3.0-only
// Parts of the app page: the fact ribbon under the buttons, and the sections of its second screen
// (what a person needs, what is new, the app's own words, what it can reach and how it was checked).
// A section is plain: a title and rows ruled by hairlines, never a filled panel.

import { h, type ComponentChildren, type VNode } from "preact";
import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import { tvYear, versionParts } from "@tizenshelf/core/dist/labels";
import { listedPrivileges } from "@tizenshelf/core/dist/privileges";
import {
  dayText,
  hostGroups,
  isPreview,
  sizeText,
  sourceOf,
  directionOf,
  textsOf,
  versionOf,
  versionWords
} from "./entry-info";
import { addCss, tall } from "./css";
import { Focusable } from "./focusable";
import { addStrings, t } from "./i18n";
import { Icon, type IconName } from "./icons";
import { languageName } from "./language-names";
import { accessFor, type Access } from "./privileges";
import { ev, type as typeScale } from "./tokens";
import type { AppView } from "./state-types";

addStrings({
  "app.version": "Version",
  "app.updated": "Updated",
  "app.size": "Size",
  "app.worksOn": "Works on",
  "app.tvYear": "{year} TVs and newer",
  "app.tizenUp": "Tizen {v}+",
  "app.route": "How it was checked",
  "app.pinned": "One exact file",
  "app.pinnedDetail": "If the file changes, it will not install.",
  "app.communityDetail": "Not reviewed by TizenShelf",
  "preview.not": "Not in the catalog",
  "preview.detail": "Nobody approved it yet. It goes when the TV restarts.",
  "app.approvedHuman": "Approved by a person, {date}",
  "app.approvedAuto": "Checked automatically, {date}",
  "app.yourTv": "Your TV",
  "app.signed": "Signed when you install",
  "app.installedOn": "Installed {date}",
  "app.access": "What it can reach",
  "app.effects": "What it does on your TV",
  "app.fx.listens": "Open to your home network",
  "app.fx.listensDetail": "While it runs, any phone or computer on your Wi-Fi can connect to it.",
  "app.fx.home-network": "Connects to devices in your home",
  "app.fx.home-networkDetail":
    "It talks to devices on your network, such as a PC or a media server.",
  "app.fx.comes-forward": "Can open by itself",
  "app.fx.comes-forwardDetail": "A part of it in the background can bring it to the front.",
  "app.fx.service-start": "Starts when the TV turns on",
  "app.fx.service-startDetail": "It runs before you open it.",
  "app.fx.machine-code": "Contains machine code that we can only check in part",
  "app.fx.service": "Keeps running after you leave it",
  "app.fx.serviceDetail": "A part of it stays on in the background until the TV turns off.",
  "app.devtools": "Starts with its debugger open",
  "app.devtoolsDetail": "Anyone on your home network could look inside it while it runs.",
  "app.needs": "You need",
  "app.req.own-server": "Your own media server",
  "app.req.gaming-pc": "A gaming PC at home",
  "app.req.account": "An account with the service",
  "app.req.subscription": "A paid subscription",
  "app.req.gamepad": "A gamepad",
  "app.req.keyboard": "A keyboard",
  "app.newIn": "New in {v}",
  "app.about": "About",
  "app.readMore": "Read more",
  "app.license": "Licence",
  "app.languages": "Languages",
  "app.listedSince": "Listed since"
});

/** A section's title: 62 % white while the section waits, full white once focus is on it. */
addCss(
  // as wide as its text column: the focus engine weighs how far a target's centre is to the side
  ".ap-sec{max-width:1100px;margin-top:72px}" +
    ".ap-sec h3{margin:0 0 8px;font-size:" +
    String(typeScale.head) +
    "px;letter-spacing:-.01em;line-height:1.2;color:" +
    ev.muted +
    "}" +
    ".ap-sec.f h3{color:" +
    ev.text +
    "}" +
    // rows: a 40 px glyph, a first line and a second line, ruled by hairlines
    ".ap-r{display:flex;align-items:flex-start;padding:18px 0;border-top:1px solid " +
    ev.sep +
    "}" +
    ".ap-r:first-of-type{border-top:0}" +
    ".ap-r>div{flex:1 1 auto;min-width:0;word-wrap:break-word}" +
    ".ap-r small{display:block;margin-top:4px;font-size:" +
    String(typeScale.secondary) +
    "px;line-height:1.35;color:" +
    ev.muted +
    "}" +
    // version and place: side by side, the place on a line of its own when it is long
    ".ap-r .src{display:flex;flex-wrap:wrap;align-items:center}" +
    ".ap-r .src>bdi{min-width:0;max-width:100%;word-wrap:break-word}" +
    ".ap-r .g{display:flex;align-items:center;justify-content:center;flex:none;width:40px;height:40px;margin:2px 24px 0 0;color:" +
    ev.muted +
    "}" +
    "html[dir=rtl] .ap-r .g{margin:2px 0 0 24px}" +
    ".ap-r .g.ok{color:" +
    ev.passed +
    "}" +
    // the two lists side by side, each half of the grid
    ".ap-two{display:flex;align-items:flex-start}" +
    ".ap-two>.ap-sec{flex:1 1 0;min-width:0;max-width:none}" +
    ".ap-two>.ap-sec+.ap-sec{margin-left:48px}" +
    // the app's own words: 32 px in an 1100 px column, eight lines until it is opened
    // the description, and what is new clamped to four lines
    ".ap-desc,.ap-new{max-width:1100px;margin:8px 0 0;line-height:1.45;color:" +
    ev.text2 +
    ";white-space:pre-line;word-wrap:break-word}" +
    ".ap-more-w{display:inline-block;margin-top:12px;font-weight:600}" +
    ".ap-new{-webkit-line-clamp:4}" +
    ".ap-needs{display:flex;flex-wrap:wrap;align-items:center;margin-top:8px;line-height:1.5}" +
    ".ap-needs>span{display:inline-flex;align-items:center}"
);

/** A row of a list: glyph, first line, second line. */
export function Row(props: {
  icon: IconName;
  tone?: "w" | "ok";
  title: string;
  detail?: VNode | string;
  children?: ComponentChildren;
}): VNode {
  return (
    <div class="ap-r">
      <span class={"g" + (props.tone ? " " + props.tone : "")}>
        <Icon name={props.icon} size={32} />
      </span>
      <div>
        {props.title}
        {props.detail ? <small>{props.detail}</small> : null}
        {props.children}
      </div>
    </div>
  );
}

// ---- the facts ----
// Columns across the grid that share the spare room, hairlines between them; a label over a value that ends in an
// ellipsis when it does not fit.
addCss(
  // at a large text size the facts wrap to a second line rather than cut their labels. Each fact
  // has its hairline at its start; the ribbon starts one hairline and its padding early inside a
  // box that hides what lies there, so every line starts on the grid with no hairline before it
  ".ap-ribw{overflow:hidden;margin-top:24px}" +
    ".ap-rib{display:flex;flex-wrap:wrap;margin-left:-33px}" +
    ".ap-rib>div{flex:1 1 auto;max-width:100%;margin-top:24px;padding:0 32px;border-left:1px solid " +
    ev.sep +
    "}" +
    "html[dir=rtl] .ap-rib>div{border-left:0;border-right:1px solid " +
    ev.sep +
    "}" +
    ".ap-rib>div>span{display:block;margin-bottom:6px;font-size:" +
    String(typeScale.secondary) +
    "px;font-weight:500;white-space:nowrap;color:" +
    ev.muted +
    "}" +
    ".ap-rib b{display:flex;align-items:center;font-weight:600;white-space:nowrap}" +
    ".ap-rib b>bdi,.ap-rib b>span{min-width:0;overflow:hidden;text-overflow:ellipsis;" +
    tall() +
    "}" +
    ".ap-ribw.small{margin-top:8px}" +
    // the first screen's: plain words with hairlines between them (the one before a line's first
    // fact lies outside the box)
    ".ap-facts{overflow:hidden;" +
    tall() +
    ";line-height:1.35;font-weight:500;color:" +
    ev.text2 +
    "}" +
    ".ap-facts>div{display:flex;flex-wrap:wrap;margin-left:-45px}" +
    ".ap-facts .it{position:relative;margin-left:22px;padding-left:23px;white-space:nowrap}" +
    ".ap-facts .it:before{content:'';position:absolute;left:0;top:50%;width:1px;height:20px;margin-top:-10px;background:" +
    ev.sep +
    "}" +
    // the app's own facts: each as wide as its words, the language list shortened when needed
    ".ap-rib.small>div{flex:none;max-width:100%}" +
    ".ap-rib.small>div.fill{flex:0 1 auto;min-width:0}" +
    ".ap-rib.small>div.all b{white-space:normal;max-width:1100px;line-height:1.45}" +
    ".ap-rib .all span>bdi{white-space:nowrap}"
);

/** Label, value, and its class: "fill" is shortened when the facts do not fit, "all" takes lines. */
type Fact = [string, VNode | VNode[] | string, ("fill" | "all")?];
function Facts(props: { facts: Fact[]; small?: boolean }): VNode {
  return (
    <div class={"ap-ribw" + (props.small ? " small" : "")}>
      <div class={"ap-rib" + (props.small ? " small" : "")}>
        {props.facts.map(([label, value, how]) => (
          <div key={label} class={how}>
            <span>{label}</span>
            {/* bare text in the flex value cannot shrink to its ellipsis: a span can */}
            <b data-trunc="1">{typeof value === "string" ? <span>{value}</span> : value}</b>
          </div>
        ))}
      </div>
    </div>
  );
}

/** The model years an app runs on, from the Tizen version it needs. */
export function worksOn(minTizen: string): string {
  const year = tvYear(minTizen);
  return year === null
    ? t("app.tizenUp", { v: minTizen })
    : t("app.tvYear", { year: String(year) });
}

/** One line of plain facts: its version, size, when it was released and the TVs it runs on. */
export function Ribbon(props: { entry: CatalogEntry; installed: AppView | null }): VNode {
  const { entry: e, installed } = props;
  // "" is an app found on the TV, whose version nobody knows, or one on its way for the first time
  const comes = !installed || (installed.status === "installing" && !installed.version);
  const version = comes ? versionOf(e) : installed.version;
  const facts = [sizeText(e.artifact.size), worksOn(e.minTizen)];
  if (e.released) facts.splice(1, 0, t("app.updated") + " " + dayText(e.released + "T12:00:00"));
  if (version) {
    const words = versionWords(version);
    facts.unshift(versionParts(version).kind === "build" ? words : t("app.version") + " " + words);
  }
  return (
    <div class="ap-facts">
      <div>
        {facts.map((fact) => (
          <span key={fact} class="it">
            <bdi>{fact}</bdi>
          </span>
        ))}
      </div>
    </div>
  );
}

// ---- the second screen ----

/** A scroll stop: a section with a title; OK does `onSelect` when it has one. */
function Section(props: {
  id: string;
  group?: string;
  title: string;
  onSelect?: () => void;
  children?: ComponentChildren;
}): VNode {
  return (
    // a group of its own: Down from above lands on the section below, not on one it remembers
    <Focusable
      id={props.id}
      group={props.group ?? props.id}
      class="ap-sec"
      onSelect={props.onSelect}
    >
      <h3>{props.title}</h3>
      {props.children}
    </Focusable>
  );
}

/** "You need": what a person must have besides the TV, only when the entry says. */
export function Needs(props: { entry: CatalogEntry }): VNode | null {
  const list = props.entry.requires ?? [];
  if (list.length === 0) return null;
  return (
    <Section id="app-needs" title={t("app.needs")}>
      <div class="ap-needs">
        {list.map((need, i) => (
          <span key={need}>
            {i > 0 ? <i class="os-sep" /> : null}
            {t("app.req." + need)}
          </span>
        ))}
      </div>
    </Section>
  );
}

const WEEK_MS = 7 * 86400000;
/**
 * "New in 1.5.5": what the listed version changes, while an update to it is waiting or in the
 * week after its release.
 */
export function NewIn(props: {
  entry: CatalogEntry;
  updateReady: boolean;
  now: number;
}): VNode | null {
  const e = props.entry;
  if (!e.changes) return null;
  const recent = e.released !== undefined && props.now - Date.parse(e.released) < WEEK_MS;
  if (!props.updateReady && !recent) return null;
  return (
    <Section id="app-new" title={t("app.newIn", { v: versionWords(versionOf(e)) })}>
      <p class="ap-new os-clamp">
        <bdi dir={directionOf(e.changes)}>{e.changes}</bdi>
      </p>
    </Section>
  );
}

/** About 60 characters fill a line of the 1100 px column at 32 px; eight lines show at first. */
const LINE = 60;
const LINES = 8;
/**
 * The description cut to about eight lines, at a word, with an ellipsis; null when it fits. Cut
 * here rather than by the stylesheet, so nothing past the cut is laid out under it.
 */
export function cutText(text: string): string | null {
  let left = LINES;
  const kept: string[] = [];
  for (const part of text.split("\n")) {
    const lines = Math.max(1, Math.ceil(part.length / LINE));
    if (lines <= left) {
      kept.push(part);
      left -= lines;
      continue;
    }
    const room = part.slice(0, left * LINE);
    const at = room.lastIndexOf(" ");
    if (left > 0) kept.push(at > 0 ? room.slice(0, at) : room);
    return kept.join("\n").replace(/[\s.,;:]+$/, "") + "\u2026";
  }
  return null;
}

/** About as many characters of names fill their line. */
const NAMES = 66;
/** The first names of a list longer than that; null when it fits. */
function cutLanguages(names: string[]): string[] | null {
  if (names.join(", ").length <= NAMES) return null;
  let length = 0;
  return names.filter((name) => (length += name.length + 2) <= NAMES + 2);
}

/** Each name whole on its line, and in its own direction. */
const wholeNames = (names: string[], end = ""): VNode => (
  <span>
    {names.map((name, i) => [i > 0 ? ", " : "", <bdi key={name}>{name}</bdi>])}
    {end}
  </span>
);

/** The app's own words, then its licence, its languages and when it was listed. */
export function About(props: {
  entry: CatalogEntry;
  open: boolean;
  onOpen: () => void;
}): VNode | null {
  const e = props.entry;
  const description = textsOf(e).description;
  const facts: Fact[] = [];
  if (e.license) facts.push([t("app.license"), <bdi key="l">{e.license}</bdi>]);
  const languages = (e.languages ?? [])
    .map(languageName)
    .filter((name): name is string => name !== null);
  const some = props.open ? null : cutLanguages(languages);
  if (languages.length)
    facts.push([
      t("app.languages"),
      some ? wholeNames(some, "\u2026") : wholeNames(languages),
      props.open ? "all" : "fill"
    ]);
  if (e.listed) facts.push([t("app.listedSince"), dayText(e.listed + "T12:00:00")]);
  if (!description && facts.length === 0) return null;
  const cut = props.open ? null : cutText(description);
  const more = <span class="ap-more-w">{t("app.readMore")}</span>;
  return (
    <Section
      id="app-about"
      title={t("app.about")}
      onSelect={cut === null && some === null ? undefined : props.onOpen}
    >
      {/* catalog text is often English inside a right-to-left page: isolated, it keeps its order */}
      {description ? (
        <p class="ap-desc">
          <bdi dir={directionOf(description)}>{cut ?? description}</bdi>
        </p>
      ) : null}
      {cut !== null ? more : null}
      {facts.length ? <Facts facts={facts} small /> : null}
      {cut === null && some !== null ? more : null}
    </Section>
  );
}

interface AccessRow extends Access {
  warn?: boolean;
  /** Hosts listed under the row. */
  hosts?: string[];
}
/** Rows of the access list: the debugger warning first, then the hosts, then each privilege. */
export function accessRows(e: CatalogEntry): AccessRow[] {
  const rows: AccessRow[] = [];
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
  listedPrivileges(e).forEach((p) => {
    const row = accessFor(p);
    // (a native app can ask for one thing under two names)
    if (rows.some((other) => other.title === row.title)) return;
    if (!(groups.length > 0 && row.icon === "globe" && p.includes("internet"))) rows.push(row);
  });
  return rows;
}

const FX_ICONS: Record<string, IconName> = {
  listens: "warn",
  "home-network": "home",
  "comes-forward": "play",
  "service-start": "power",
  service: "refresh",
  "machine-code": "lock"
};
/** The title says it all. */
const FX_IN_ONE_LINE = ["machine-code"];
/** What the app does to the TV, from the entry: its effects, and a service that starts with the TV. */
export function effectsOf(e: CatalogEntry): string[] {
  const all: string[] = (e.effects ?? []).concat();
  if (e.background?.includes("service-start")) all.push("service-start");
  return Object.keys(FX_ICONS).filter((name) => all.includes(name));
}

export function Effects(props: { entry: CatalogEntry }): VNode | null {
  const list = effectsOf(props.entry);
  if (list.length === 0) return null;
  return (
    <Section id="app-effects" title={t("app.effects")}>
      {list.map((name) => (
        <Row
          key={name}
          icon={FX_ICONS[name]}
          tone={name === "listens" ? "w" : undefined}
          title={t("app.fx." + name)}
          detail={FX_IN_ONE_LINE.includes(name) ? undefined : t("app.fx." + name + "Detail")}
        />
      ))}
    </Section>
  );
}

/** What the app can reach, as ruled rows. */
export function ReachList(props: { entry: CatalogEntry }): VNode {
  return (
    <Section id="app-access" group="app-lists" title={t("app.access")}>
      {accessRows(props.entry).map((row, i) => (
        <Row
          key={i}
          icon={row.warn ? "warn" : row.icon}
          tone={row.warn ? "w" : undefined}
          title={row.title}
          detail={row.hosts?.length ? "‪" + row.hosts.join(", ") + "‬" : row.detail}
        />
      ))}
    </Section>
  );
}

/** How it got here: who approved which version from where, the one file, the TV's own step. */
export function ChecksList(props: { entry: CatalogEntry; installedAt?: string }): VNode {
  const e = props.entry;
  const src = sourceOf(e);
  const from = (
    <span class="src">
      <bdi>{versionWords(src.tag)}</bdi>
      <i class="os-sep" />
      <bdi>{src.place}</bdi>
    </span>
  );
  const date = dayText(e.rollout.mergedAt);
  return (
    <Section id="app-checks" group="app-lists" title={t("app.route")}>
      {e.badge === "community" ? (
        <Row
          icon="warn"
          tone="w"
          title={t(isPreview(e) ? "preview.not" : "app.communityDetail")}
          detail={isPreview(e) ? t("preview.detail") : ""}
        />
      ) : (
        <Row
          icon="check"
          tone="ok"
          title={t(e.rollout.approvedBy === "human" ? "app.approvedHuman" : "app.approvedAuto", {
            date: date
          })}
          detail={from}
        />
      )}
      <Row icon="check" tone="ok" title={t("app.pinned")} detail={t("app.pinnedDetail")} />
      {props.installedAt ? (
        <Row
          icon="check"
          tone="ok"
          title={t("app.yourTv")}
          detail={t("app.installedOn", { date: dayText(props.installedAt) })}
        />
      ) : (
        <Row icon="lock" title={t("app.yourTv")} detail={t("app.signed")} />
      )}
    </Section>
  );
}
