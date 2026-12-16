// SPDX-License-Identifier: GPL-3.0-only
// Search's right side: the category filters as chips with their counts, then every app the query
// and the filter leave, in rows that scroll. With nothing found it says so and offers the way back
// to every app.

import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import { h, type VNode } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import type { StoreState } from "./api";
import { addCss } from "./css";
import { communityNote } from "./community";
import { actionFor, textsOf } from "./entry-info";
import { Focusable } from "./focusable";
import { focus } from "./focus";
import { addStrings, isRtl, t } from "./i18n";
import { Icon } from "./icons";
import { AppIcon, Label } from "./kit";
import { ScrollArea } from "./scroll";
import { matchIn } from "./search-model";
import { ev, move, type as typeScale } from "./tokens";

addStrings({
  "search.all": "All",
  "search.none": "No apps match “{q}”",
  "search.noneHint": "Check the spelling, or see every app.",
  "search.showAll": "Show all apps",
  "search.noneIn": "Nothing in {category} matches “{q}”",
  "search.elsewhere": "{n} apps in other categories match.",
  "search.elsewhere1": "1 app in another category matches.",
  "search.hidden":
    "{n, plural, one {# more match is not reviewed. Show it} other {# more matches are not reviewed. Show them}}"
});

/**
 * A row: a 96 px icon with 27 px above and below. Focused, the icon grows by 12 % (5.8 px up and
 * down) and its ring stands 9 px out: 12 px of the plate stay clear around it.
 */
const ROW_H = 150;
/** The list starts at y 224 and shows five whole rows, "More below" under them. */
export const LIST_TOP = 224;
const ROWS = 5;
const HINT = 44;

/** Room kept between a chip slid into view and the strip's edge. */
const CHIP_PAD = 48;
/** Room at both ends of the strip for a focused chip's lift (a 400 px chip at 1.06 needs 12). */
const LIFT_ROOM = 16;

/**
 * The filter chips: All, then each category with apps; one the query empties dims. The strip
 * slides by a transform to keep the focused chip in view and fades at an edge with more beyond.
 */
export function Chips(props: {
  filters: { id: string; n: number }[];
  all: number;
  chosen: string;
}): VNode {
  const clip = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ shift: 0, more: false });
  const show = (id: string): void => {
    const c = clip.current;
    const strip = c?.firstElementChild as HTMLElement | null | undefined;
    const el = document.getElementById("f-" + id);
    const last = strip?.lastElementChild as HTMLElement | null | undefined;
    if (!c || !strip || !last || el?.parentElement !== strip) return;
    // layout offsets from the strip's start edge: a transform in flight does not move them
    // the strip's view: the clip less the room it keeps before the strip's start
    const w = c.clientWidth - LIFT_ROOM;
    const from = (e: HTMLElement): number =>
      isRtl() ? strip.offsetWidth - e.offsetLeft - e.offsetWidth : e.offsetLeft;
    const end = from(last) + last.offsetWidth;
    const at = from(el);
    setView((v) => {
      let shift = v.shift;
      if (at + el.offsetWidth + CHIP_PAD > shift + w) shift = at + el.offsetWidth + CHIP_PAD - w;
      if (at - CHIP_PAD < shift) shift = Math.max(0, at - CHIP_PAD);
      // at the end the last chip stops short of the edge by the lift's room; at the start the
      // clip reaches past the first chip by as much (the stylesheet)
      shift = Math.max(0, Math.min(shift, end + LIFT_ROOM - w));
      const more = end + LIFT_ROOM - shift > w + 1;
      return shift === v.shift && more === v.more ? v : { shift: shift, more: more };
    });
  };
  useLayoutEffect(() => {
    show("chip-" + props.chosen);
    return focus.onChange((id) => {
      if (id?.startsWith("chip-")) show(id);
    });
  }, []);
  const chip = (id: string, name: string, n: number): VNode =>
    n === 0 ? (
      <span key={id} class="os-tab sr-chip off">
        <span>{name}</span>
        <em>{String(n)}</em>
      </span>
    ) : (
      <Focusable
        key={id}
        id={"chip-" + id}
        group="chips"
        remembered={props.chosen === id}
        open={props.chosen === id}
        class={"os-tab sr-chip" + (props.chosen === id ? " on" : "")}
      >
        <span>{name}</span>
        <em>{String(n)}</em>
      </Focusable>
    );
  return (
    // data-scroll: a chip slid out of view is not cut off, the strip brings it back
    <div class={"sr-chipv" + (view.more ? " more" : "")} ref={clip} data-scroll="x">
      <div
        class="sr-chips"
        style={{ transform: "translateX(" + String(isRtl() ? view.shift : -view.shift) + "px)" }}
      >
        {chip("all", t("search.all"), props.all)}
        {props.filters.map((f) => chip(f.id, t("common." + f.id), f.n))}
      </div>
    </div>
  );
}

/**
 * The name with the part the query matched at full white, the rest a step down. A name too long
 * for the row ends in an ellipsis and runs through once while its row has focus.
 */
function Name(props: { name: string; query: string }): VNode {
  const m = matchIn(props.name, props.query);
  return (
    <b class={"nm os-mq" + (m ? " hl" : "")} dir="auto">
      <span>
        {m
          ? [
              props.name.slice(0, m[0]),
              <i key="m">{props.name.slice(m[0], m[1])}</i>,
              props.name.slice(m[1])
            ]
          : props.name}
      </span>
    </b>
  );
}

/**
 * What the row says at its end: a state, never a button's verb (OK on the row opens the app's
 * page). An update waiting, installed, or how the app was checked.
 */
function StateOf(props: { state: StoreState; entry: CatalogEntry }): VNode {
  const action = actionFor(props.state, props.entry.id);
  if (action === "update") return <span class="st due">{t("common.updateAvailable")}</span>;
  if (action === "open") return <span class="st">{t("common.installed")}</span>;
  const b = props.entry.badge;
  return (
    <span class="st">
      {b === "community" ? null : <Icon name="check" size={24} />}
      <span>{t("common." + b)}</span>
    </span>
  );
}

/**
 * With unreviewed apps hidden (Settings), how many of them the query also matches: a row that
 * opens that setting.
 */
export function HiddenRow(props: { n: number; onSelect: () => void }): VNode | null {
  return props.n > 0 ? (
    <Focusable id="hit-hidden" group="hits" class="sr-row sr-hid" onSelect={props.onSelect}>
      <Label text={t("search.hidden", { n: props.n })} />
    </Focusable>
  ) : null;
}

export function Results(props: {
  state: StoreState;
  hits: CatalogEntry[];
  query: string;
  hidden: number;
  onHidden: () => void;
  onOpen: (id: string) => void;
}): VNode {
  return (
    <ScrollArea max={ROWS * ROW_H + HINT} bleed={22}>
      {props.hits.map((e) => (
        <Focusable
          key={e.id}
          id={"hit-" + e.id}
          group="hits"
          class="sr-row"
          onSelect={() => {
            props.onOpen(e.id);
          }}
        >
          <AppIcon id={e.id} name={e.name} size={96} />
          <div class="sr-tx">
            <Name name={e.name} query={props.query} />
            {/* an English summary in a right-to-left page still ends in its ellipsis */}
            <span class="sm" data-trunc="1" dir="auto">
              {communityNote(e) ?? textsOf(e).summary}
            </span>
          </div>
          <StateOf state={props.state} entry={e} />
        </Focusable>
      ))}
      <HiddenRow n={props.hidden} onSelect={props.onHidden} />
    </ScrollArea>
  );
}

/** Nothing found: in every app, or only in the chosen filter while other apps match. */
export function NoMatch(props: {
  query: string;
  filter: string;
  elsewhere: number;
  onShow: () => void;
}): VNode {
  const inFilter = props.filter !== "all" && props.elsewhere > 0;
  return (
    <div class="sr-none">
      <h3>
        {inFilter
          ? t("search.noneIn", { category: t("common." + props.filter), q: props.query })
          : t("search.none", { q: props.query })}
      </h3>
      <p>
        {!inFilter
          ? t("search.noneHint")
          : props.elsewhere === 1
            ? t("search.elsewhere1")
            : t("search.elsewhere", { n: props.elsewhere })}
      </p>
      <Focusable id="search-show" group="hits" class="os-btn" onSelect={props.onShow}>
        <span>{t("search.showAll")}</span>
      </Focusable>
    </div>
  );
}

addCss(
  [
    // the strip has room above and below for the lifted fill; it is clipped at its sides only
    // the clip reaches past the strip's start, so the first chip's lift is not cut off
    ".sr-chipv{overflow:hidden;margin:-8px 0;padding:8px 0;margin-left:-" +
      String(LIFT_ROOM) +
      "px;padding-left:" +
      String(LIFT_ROOM) +
      "px}",
    ".sr-chipv.more{-webkit-mask-image:linear-gradient(to left,transparent,#000 96px)}",
    "html[dir=rtl] .sr-chipv.more{-webkit-mask-image:linear-gradient(to right,transparent,#000 96px)}",
    // as wide as its chips, so a chip past the edge is still inside it
    ".sr-chips{position:relative;display:flex;width:max-content;transition:" +
      move("transform", ev.ms.scroll) +
      "}",
    // a chip is a tab (rail.tsx) a size down: muted at rest, white when chosen
    ".sr-chip{flex:none;padding:0 26px;margin-right:12px;font-size:" +
      String(typeScale.secondary) +
      "px}",
    ".sr-chip.off{opacity:.38}",
    // a row: the plate runs 22 px past it on both sides, so the focused icon's ring has 12 px clear
    ".sr-row{display:flex;align-items:center;height:" +
      String(ROW_H) +
      "px;padding:0 22px;margin:0 -22px;border-radius:" +
      String(ev.radius.iconRow) +
      "px}",
    ".sr-row.f{background:" + ev.plate + "}",
    ".sr-hid{height:88px;font-size:" + String(typeScale.secondary) + "px;color:" + ev.muted + "}",
    ".sr-hid.f{color:" + ev.text + "}",
    // high contrast: the white ring at its plate's edge (css.ts, as a row with no icon)
    "html.os-hc .sr-hid.f{box-shadow:inset 0 0 0 4px #fff}",
    ".sr-none+.sr-hid{margin-top:24px}",
    ".sr-row .os-appicon{flex:none}",
    // (36 px after the icon: 12 px clear of its ring, which grows to the end side)
    ".sr-tx{flex:1;min-width:0;margin:0 24px;margin-left:36px}",
    ".sr-tx .nm{font-size:" + String(typeScale.head) + "px;line-height:1.2;font-weight:600}",
    ".sr-tx .nm.hl{color:" + ev.mutedLit + "}",
    ".sr-row.f .nm{font-weight:700}",
    ".sr-tx .nm i{font-style:normal;color:" + ev.text + "}",
    ".sr-tx .sm{display:block;max-width:520px;margin-top:4px;font-size:" +
      String(typeScale.secondary) +
      "px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:" +
      ev.muted +
      "}",
    "html[dir=rtl] .sr-tx>*{text-align:right}",
    ".sr-row .st{display:flex;flex:none;align-items:center;font-size:" +
      String(typeScale.secondary) +
      "px;font-weight:600;color:" +
      ev.muted +
      "}",
    ".sr-row .st svg{margin-right:8px}",
    ".sr-none h3{margin:24px 0 0;font-size:" +
      String(typeScale.head) +
      "px;line-height:1.2;font-weight:600}",
    ".sr-none p{margin:12px 0 0;color:" + ev.muted + "}",
    ".sr-none .os-btn{margin-top:40px}"
  ].join("\n")
);
