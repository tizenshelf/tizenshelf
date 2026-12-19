// SPDX-License-Identifier: GPL-3.0-only
// Home's two rows: the shelf of large art cards ("Reviewed": the reviewed apps, the featured one
// first, filled to four with the newest others) and "All apps", every app as the same art card,
// four to a row, which peeks at the bottom of the screen until focus moves down to it. The shelf
// moves along by a transform on its strip, never by scrolling, so a held D-pad only ever retargets
// one transition; Home moves the whole page up a row at a time through All apps.

import { h, type VNode } from "preact";
import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import { ArtCanvas } from "./art";
import { addCss } from "./css";
import { Focusable } from "./focusable";
import { addStrings, isRtl, t } from "./i18n";
import { Icon } from "./icons";
import { notInstalled } from "./install-problem";
import { Label } from "./kit";
import { isPreview } from "./entry-info";
import { flipLeave } from "./flip";
import { router } from "./router";
import type { Failure } from "./state";
import { ev, move, type as typeScale } from "./tokens";

addStrings({
  "home.mixed": "Reviewed, then the newest",
  "home.preview": "Preview, then reviewed",
  "home.all": "All apps"
});

const CARD = ev.card;
/**
 * All apps: the shelf's square cards, six a row across the safe area, `rowGap` under each row's
 * last line. `pitch` is a row's height at the default text size; the page measures the real one,
 * which grows with the TV's text size.
 */
export const GRID = { cols: 6, w: CARD.w, h: CARD.h, gap: CARD.gap, rowGap: 48, pitch: 397 };
/** The shelf fills up to this many cards (a full row) with apps not reviewed. */
const SHELF_FILL = 6;

/**
 * The lifted art's shadow (ev.shadow.card, 0 22px 36px) as the art casts it: from a box 5 % in at
 * the sides and 10 % down from the top, here drawn by the art's own box, shrunk by a negative
 * spread and moved down by as much, so the edges below and beside the art fall where they did.
 */
function under(w: number): string {
  const inset = Math.round(w * 0.05);
  return "0 " + String(30 + inset) + "px 48px -" + String(inset) + "px rgba(0,0,0,.9)";
}
/** At most this many cards on the shelf; every app is in the row under it. */
export const SHELF_MAX = 6;

addCss(
  // (the heading's line grows with the text size, upwards: its words keep their room above a
  // lifted card's ring, and the cards stay where they are)
  ".hm-row h4{margin:calc(36px - 1.2em) 0 26px;padding:0 " +
    String(ev.safe.x) +
    "px;font-size:30px;line-height:1.2;font-weight:600;letter-spacing:-.01em;color:" +
    ev.text2 +
    "}" +
    // the strip is clipped at the frame's sides only: room above and below for the lift and shadow
    ".hm-clip{overflow:hidden;margin:-26px 0 -130px;padding:26px 0 130px}" +
    ".hm-strip{display:flex;padding:0 " +
    String(ev.safe.x) +
    "px;will-change:transform;transition:" +
    move("transform", ev.ms.scroll) +
    "}" +
    ".hm-card{flex:none;position:relative;width:" +
    String(CARD.w) +
    "px;margin-right:" +
    String(CARD.gap) +
    "px}" +
    // All apps: the same cards, six to a row, half the gap on each side of a card (the same in
    // both directions)
    ".hm-grid{display:flex;flex-wrap:wrap;padding:0 " +
    String(ev.safe.x - GRID.gap / 2) +
    "px}" +
    // (above the shelf card's margin and its right-to-left twin)
    ".hm-row .hm-grid>.hm-card{margin:0 " +
    String(GRID.gap / 2) +
    "px " +
    String(GRID.rowGap) +
    "px}" +
    // the names of the cards out of view stay out of it
    ".hm-card.far .lab{visibility:hidden!important}" +
    // a shelf card is whole inside the safe area or not drawn: none peeks in at an edge
    ".hm-strip>.hm-card{transition:" +
    move("opacity", ev.ms.scroll) +
    "}.hm-strip>.far{opacity:0}" +
    // the art lifts: scale, and a ring with a shadow, drawn once, that fade in around it: a gap of
    // the ground, then white, so the ring stands out whatever the icon's colour
    ".hm-row .art{position:relative;width:" +
    String(CARD.w) +
    "px;height:" +
    String(CARD.h) +
    "px;transform:scale(1);transform-origin:50% 50%;transition:" +
    move("transform", ev.ms.card) +
    "}" +
    ".hm-row .art .os-art,.hm-row .art:after{border-radius:" +
    String(ev.radius.card) +
    "px}" +
    // the shadow is a layer over the art, fading in: it is cast outside the art only, so it can
    // sit on top
    ".hm-row .art:after{content:'';position:absolute;left:0;top:0;right:0;bottom:0;box-shadow:" +
    ev.ring +
    "," +
    under(CARD.w) +
    ";opacity:0;transition:" +
    move("opacity", ev.ms.card) +
    "}" +
    ".hm-row .f .art{transform:scale(" +
    String(ev.lift.card) +
    ")}" +
    ".hm-row .f .art:after{opacity:1}" +
    ".hm-row .f.p .art{transform:scale(1.04);transition-duration:" +
    String(ev.ms.press) +
    "ms}" +
    // the cards keep their moving parts in layers of their own, so a lift neither makes nor drops
    // layers, and the rest of the screen is not drawn again when one ends
    ".hm-card .art{will-change:transform}.hm-card .art:after{will-change:opacity}" +
    // the name stays where it is and brightens to full white; it sits far enough under the art
    // that the lifted art still clears it, and above the art's shadow layer (positioned, so it is
    // painted after the art), which would otherwise dim the focused card's name below the others
    ".hm-row .lab{position:relative;margin:34px 0 0;font-size:26px;line-height:1.25;font-weight:600;opacity:.82;transition:" +
    move("opacity", ev.ms.card) +
    "}" +
    ".hm-row .f .lab{opacity:1;color:#fff}.hm-row .f .lab>:first-child{font-weight:700}" +
    // under the name, what the app is: its category, or Community for an app nobody reviewed
    ".hm-row .cat{margin-top:4px;font-size:" +
    String(typeScale.secondary) +
    "px;opacity:.62}" +
    "html.os-hc .hm-row .cat:not(.warn){opacity:1;color:#fff}" +
    // its last job failed: the line says so instead, as the app page does
    ".hm-row .cat.warn{color:" +
    ev.attention +
    ";opacity:1}" +
    // the community card: a plain field with the shield
    ".hm-cm{display:flex;align-items:center;justify-content:center;width:100%;height:100%;border-radius:" +
    String(ev.radius.card) +
    "px;background:" +
    ev.fill +
    ";color:" +
    ev.text +
    "}"
);

const unreviewed = (e: CatalogEntry): boolean => e.badge === "community";
/** Newest approval first. */
const newest = (a: CatalogEntry, b: CatalogEntry): number => {
  const x = a.rollout.mergedAt;
  const y = b.rollout.mergedAt;
  return x > y ? -1 : x < y ? 1 : 0;
};

/**
 * The shelf: the featured app, then the other reviewed apps; while that is fewer than four, the
 * newest of the others fill it. With fewer than three apps to show there is no shelf (All apps is
 * enough).
 */
export function shelfOf(all: CatalogEntry[], first: CatalogEntry): CatalogEntry[] {
  if (all.length < 3) return [];
  const rest = all.filter((e) => e.id !== first.id);
  const row = [first].concat(rest.filter((e) => !unreviewed(e))).slice(0, SHELF_MAX);
  if (row.length >= SHELF_FILL) return row;
  return row.concat(
    rest
      .filter(unreviewed)
      .sort(newest)
      .slice(0, SHELF_FILL - row.length)
  );
}

/**
 * How far a row's strip moves for item `col` of `n` (item `width`, `pitch` apart): focus stays in
 * slot `slot` from the start while the row has more to show, and the strip moves by whole items
 * until the last is inside the safe area. A card that leaves goes all the way out past the margin
 * (as screenshots do on the app page): stopping part way would leave a card, its name cut by the
 * screen's edge, in the margin.
 */
export function stripOffset(
  col: number,
  n: number,
  pitch: number,
  width: number,
  slot: number
): number {
  const most = Math.max(0, ev.safe.x + (n - 1) * pitch + width - (1920 - ev.safe.x));
  return Math.min(Math.max(0, (col - slot) * pitch), Math.ceil(most / pitch) * pitch);
}

function shift(px: number): Record<string, string> {
  return { transform: "translateX(" + String(isRtl() ? px : -px) + "px)" };
}

/** An app's card: its art, its name, and what it is. */
function Card(props: {
  entry: CatalogEntry;
  id: string;
  group: string;
  far?: boolean;
  failed?: boolean;
  /** The group Up enters from the card (the shelf's: the hero's buttons). */
  up?: string;
  /** Installed, or an update ready: said after the name and what it is (Voice Guide). */
  owned?: string;
}): VNode {
  const e = props.entry;
  const what =
    props.failed || isPreview(e)
      ? t(props.failed ? "fail.title" : "preview.not")
      : t("common." + (unreviewed(e) ? "community" : e.category));
  return (
    <Focusable
      id={props.id}
      group={props.group}
      up={props.up}
      label={[e.name, what].concat(props.owned ?? []).join(", ")}
      column
      class={"hm-card" + (props.far ? " far" : "")}
      onSelect={() => {
        flipLeave(e.id);
        router.push("app", { id: e.id });
      }}
    >
      <div class="art">
        {/* always the icon on its field: every card in a row is the same kind of thing (the
            pictures belong to the app page) */}
        <ArtCanvas entry={e} kind="card" />
      </div>
      <div class="lab">
        <Label text={e.name} isolate />
        <Label class={"cat" + (props.failed || isPreview(e) ? " warn" : "")} text={what} />
      </div>
    </Focusable>
  );
}

export function Shelf(props: {
  entries: CatalogEntry[];
  col: number;
  /** Entry id to its last job's failure. */
  failed?: Record<string, Failure>;
  /** Entry id to its installed state, for Voice Guide (Card). */
  owned?: Record<string, string>;
}): VNode {
  const n = props.entries.length;
  const pitch = CARD.w + CARD.gap;
  const off = stripOffset(props.col, n, pitch, CARD.w, 2);
  // a card the safe area does not hold whole is going past the screen's edge: it goes, name and all
  const far = (i: number): boolean =>
    i * pitch < off || i * pitch - off + CARD.w > 1920 - 2 * ev.safe.x;
  return (
    <div class="hm-row">
      <h4>
        {t(
          props.entries.some(isPreview)
            ? "home.preview"
            : props.entries.some(unreviewed)
              ? "home.mixed"
              : "common.reviewed"
        )}
      </h4>
      <div class="hm-clip">
        <div class="hm-strip" style={shift(off)}>
          {props.entries.map((e, i) => (
            <Card
              key={e.id}
              entry={e}
              id={"home-card-" + e.id}
              group="home-cards"
              up="home-actions"
              failed={notInstalled(props.failed?.[e.id])}
              owned={props.owned?.[e.id]}
              far={far(i)}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * Every app as a card, four to a row; with unreviewed apps shown, the Community card ends it.
 * `row` is the row with focus (-1: none): the page shows it and the one before it, or the first
 * two rows.
 */
export function AllApps(props: {
  entries: CatalogEntry[];
  community: number;
  row: number;
  onCommunity: () => void;
  failed?: Record<string, Failure>;
  owned?: Record<string, string>;
}): VNode {
  const top = Math.max(0, props.row - 1);
  const far = (i: number): boolean => {
    const r = Math.floor(i / GRID.cols);
    return r < top || r > top + 1;
  };
  return (
    <div class="hm-row">
      <h4>{t("home.all")}</h4>
      <div class="hm-grid">
        {props.entries.map((e, i) => (
          <Card
            key={e.id}
            entry={e}
            id={"home-all-" + e.id}
            group="home-all"
            failed={notInstalled(props.failed?.[e.id])}
            owned={props.owned?.[e.id]}
            far={far(i)}
          />
        ))}
        {props.community > 0 ? (
          <Focusable
            id="home-community"
            group="home-all"
            column
            class={"hm-card" + (far(props.entries.length) ? " far" : "")}
            onSelect={props.onCommunity}
          >
            <div class="art">
              <div class="hm-cm">
                <Icon name="shield" size={72} />
              </div>
            </div>
            <div class="lab">
              <Label text={t("common.community") + " · " + String(props.community)} />
            </div>
          </Focusable>
        ) : null}
      </div>
    </div>
  );
}
