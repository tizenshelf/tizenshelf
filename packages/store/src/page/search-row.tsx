// SPDX-License-Identifier: GPL-3.0-only
// Search's row under the keyboard: the apps the query finds (or every app, the ones opened from
// Search last first) as Home's cards. The places are fixed and the apps change in them: what
// changes fades out and the new one in where it stands, what keeps its place stays as it is, and
// nothing slides across. A place once drawn stays, empty, so typing makes and drops no layer. Apps the switch in Settings hides are never listed: a card with the shield leads there.

import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import { h, type VNode } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { StoreState } from "./api";
import { ArtCanvas } from "./art";
import { addCss } from "./css";
import { communityNote } from "./community";
import { actionFor } from "./entry-info";
import { focus } from "./focus";
import { Focusable } from "./focusable";
import { lean, stripOffset } from "./home-tiles";
import { addStrings, isRtl, language, t } from "./i18n";
import { Icon } from "./icons";
import { At, iconState, Label, Same } from "./kit";
import { Bone } from "./loading";
import { ev, move } from "./tokens";

addStrings({
  "search.last": "Last searched",
  "search.count": "{n, plural, one {# app} other {# apps}}"
});

const CARD = ev.card;
const PITCH = CARD.w + CARD.gap;
/** Places drawn past the focused one: a screen full and room for the next steps. */
const AHEAD = 10;

/** The old cards fade out in this long, then the new ones come in. */
const OUT_MS = 80;

/** What stands in a place: an app, or the way to the hidden ones ("hidden"). */
export interface Row {
  apps: CatalogEntry[];
  /** How many apps the query finds that the switch hides. */
  hidden: number;
  /** The card for them comes first: nothing else was found. */
  hiddenFirst: boolean;
  /** How many of the first apps are the ones searched last. */
  last: number;
  /** The heading: how many were found; null over every app. */
  found: number | null;
  /** The second line of an app in Testing, by its id. */
  under: Record<string, string | undefined>;
}

/** The card's second line: a state, else how the app was checked. */
function Sub(props: { state: StoreState; entry: CatalogEntry; under?: string }): VNode {
  if (props.under !== undefined) return <Label class="cat" text={props.under} />;
  const action = actionFor(props.state, props.entry.id);
  if (action === "update") return <Label class="cat warn" text={t("common.updateAvailable")} />;
  return (
    <div class="cat">
      {action === "open" ? <Icon name="check" size={24} /> : null}
      <Label
        text={
          action === "open"
            ? t("common.installed")
            : (communityNote(props.entry) ?? t("common." + props.entry.badge))
        }
      />
    </div>
  );
}

/** One place of the row: a card, or nothing (its layers stay for the next query). */
function Place(props: {
  id: string;
  empty: boolean;
  /** Drawn after the row was: it fades in. */
  added: boolean;
  /** What it shows is on its way out. */
  going: boolean;
  onSelect: () => void;
  art: VNode;
  lab: VNode;
}): VNode {
  // a place added to the row comes in as one that changes does
  const [drawn, setDrawn] = useState(!props.added);
  useEffect(() => {
    setDrawn(true);
  }, []);
  const fade = "sr-fd" + (props.empty || props.going || !drawn ? " go" : "");
  return (
    <div class="sr-p" data-held={props.empty ? "1" : undefined}>
      <Focusable id={props.id} group="hits" row class="hm-card" onSelect={props.onSelect}>
        <div class="hm-lean">
          <div class="art">
            <div class={fade}>{props.art}</div>
          </div>
        </div>
        <div class={"lab " + fade + (props.id === "hit-hidden" ? " sr-to" : "")}>{props.lab}</div>
      </Focusable>
    </div>
  );
}

/** Every heading over the row: Home's, 26 px over the cards. */
function Heading(props: { text: string }): VNode {
  return <h4>{props.text}</h4>;
}

/** What stands in each place, first to last: an entry's id, or "hidden" for the way to those. */
export function placesOf(row: Row): string[] {
  const ids = row.apps.map((e) => e.id);
  if (row.hidden === 0) return ids;
  return row.hiddenFirst ? ["hidden"].concat(ids) : ids.concat("hidden");
}

/**
 * The row now shown, and whether the next one is on its way: the old cards that do not stay fade
 * out first. (The next one is `row` itself; `key` names it.)
 */
function useLate(row: Row, key: string): { row: Row; going: boolean } {
  const [late, setLate] = useState({ row: row, key: key });
  useEffect(() => {
    if (late.key === key) return undefined;
    const timer = setTimeout(() => {
      setLate({ row: row, key: key });
    }, OUT_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [key, late.key]);
  return late.key === key ? { row: row, going: false } : { row: late.row, going: true };
}

export function ResultRow(props: {
  state: StoreState;
  row: Row;
  /** The query the row is of. */
  query: string;
  /** The place the focus is on, or was last. */
  col: number;
  onOpen: (id: string) => void;
  onHidden: () => void;
}): VNode {
  const next = placesOf(props.row);
  const { row, going } = useLate(props.row, props.query);
  const ids = placesOf(row);
  const n = ids.length;
  const off = stripOffset(props.col, n, PITCH, CARD.w, 2);
  // (as many more as a person can reach before the next step: a long list is not drawn whole)
  const wanted = Math.min(n, Math.floor(props.col / 3) * 3 + AHEAD);
  const pool = useRef(0);
  pool.current = Math.max(pool.current, wanted);
  // a new query is entered at its best match, whatever card had the focus before
  useLayoutEffect(() => {
    if (ids.length > 0) focus.remember("hits", "hit-" + ids[0]);
  }, [row]);
  useLayoutEffect(() => {
    let was: string | null = null;
    return focus.onChange((id) => {
      const hit = id?.startsWith("hit-") ? id : null;
      if (hit && was && hit !== was) lean(was, hit);
      was = hit;
    });
  }, []);
  const opened = useRef(false);
  useEffect(() => {
    opened.current = true;
  }, []);
  const places: VNode[] = [];
  for (let i = 0; i < pool.current; i += 1) {
    const id = i < wanted ? ids[i] : undefined;
    const e = id === undefined ? undefined : row.apps.find((x) => x.id === id);
    const leaves = going && next[i] !== id;
    const said = e
      ? [actionFor(props.state, e.id), iconState(e.id), language(), row.under[e.id]].join()
      : "";
    places.push(
      <Same key={i} k={[id, leaves, said, id === "hidden" ? row.hidden : 0].join("|")}>
        <Place
          id={id === undefined ? "none-" + String(i) : "hit-" + id}
          empty={id === undefined}
          going={leaves}
          added={opened.current}
          onSelect={() => {
            if (e) props.onOpen(e.id);
            else props.onHidden();
          }}
          art={
            e ? (
              <ArtCanvas key={e.id} entry={e} kind="card" />
            ) : (
              <div class="sr-way">
                <Icon name="shield" size={72} />
              </div>
            )
          }
          lab={
            e ? (
              <div>
                <Label text={e.name} isolate />
                <Sub state={props.state} entry={e} under={row.under[e.id]} />
              </div>
            ) : (
              <div>{t("settings.unreviewed")}</div>
            )
          }
        />
      </Same>
    );
  }
  // where "All apps" starts: after the ones searched last, or after the way to the hidden ones. (One
  // app alone cannot carry a heading of its own in every language: it is then the first of all)
  const late = row.last > 1 && row.last < row.apps.length;
  const all = late ? row.last : row.hidden > 0 ? 1 : 0;
  const shift = { transform: "translateX(" + String(isRtl() ? off : -off) + "px)" };
  // the heading says the coming row's words with the letter that was typed
  const found = props.row.found;
  return (
    <div class="hm-row sr-row">
      <div class="hm-strip sr-heads" style={found === null ? shift : undefined}>
        {found !== null ? (
          <Heading text={t("search.count", { n: found })} />
        ) : (
          <div>
            {late ? <Heading text={t("search.last")} /> : null}
            <At x={all * PITCH} y={0} w={1920 - all * PITCH}>
              <Heading text={t("home.all")} />
            </At>
          </div>
        )}
      </div>
      {/* data-scroll: a card past the frame's edge is not cut off, the row brings it in */}
      <div class="hm-clip" data-scroll="x">
        <div class="hm-strip" style={shift}>
          {places}
        </div>
      </div>
    </div>
  );
}

/** The row's places while the list of apps is not there yet. */
export function RowPlaces(): VNode {
  return (
    <div class="sr-bones" aria-hidden="true">
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <Bone key={i} w={CARD.w} h={CARD.h} />
      ))}
    </div>
  );
}

addCss(
  [
    // what changes with the query fades in place (a layer for good: a fade makes and drops none)
    ".sr-fd{will-change:opacity;transition:" + move("opacity", 180, ev.fadeEase) + "}",
    ".sr-fd.go{opacity:0;transition-duration:" + String(OUT_MS) + "ms}",
    // (over the rule that ends every move with the TV's setting for less motion: a short fade stays)
    "@media (prefers-reduced-motion:reduce){.ev .sr-fd{transition-duration:160ms!important}}",
    ".sr-p{flex:none;width:" + String(CARD.w) + "px;margin-right:" + String(CARD.gap) + "px}",
    ".sr-row .art>.sr-fd{height:100%}",
    ".sr-row h4{margin-top:0}",
    // (the foot of a heading stays 24 px over the cards: larger text grows into the 16 px above)
    ".sr-row .sr-heads{position:relative;display:block;height:76px;margin-top:-16px;padding:0}",
    ".sr-row .hm-card>.lab{transition-duration:180ms}",
    ".sr-row .hm-card>.lab.go{opacity:0;transition-duration:80ms}",
    // the way to the hidden apps: a place with nothing in it but the sign
    ".sr-way{display:flex;align-items:center;justify-content:center;height:100%;border-radius:" +
      String(ev.radius.card) +
      "px;box-shadow:inset 0 0 0 2px rgba(255,255,255,.2);color:" +
      ev.mutedLit +
      "}",
    // (a little into the room before the next card)
    ".sr-row .hm-card>.lab.sr-to{margin-right:-40px}",
    ".sr-bones{display:flex;margin:0 " + String(ev.safe.x) + "px}",
    ".sr-bones .os-bone{margin-right:" +
      String(CARD.gap) +
      "px;border-radius:" +
      String(ev.radius.card) +
      "px}"
  ].join("\n")
);
