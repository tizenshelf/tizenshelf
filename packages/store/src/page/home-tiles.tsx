// SPDX-License-Identifier: GPL-3.0-only
// Home's two rows: the shelf of large art cards ("Reviewed": the reviewed apps, the featured one
// first, filled to four with the newest others) and "All apps", every app as the same art card,
// four to a row, which peeks at the bottom of the screen until focus moves down to it. The shelf
// moves along by a transform on its strip, never by scrolling, so a held D-pad only ever retargets
// one transition; Home moves the whole page up a row at a time through All apps.

import { h, type VNode } from "preact";
import { useRef } from "preact/hooks";
import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import { Cover, jobPercent, jobShare, stepWords, usePace } from "./app-progress";
import { ArtCanvas, artNow } from "./art";
import { addCss, tallLine } from "./css";
import { Focusable } from "./focusable";
import { addStrings, isRtl, t } from "./i18n";
import { Icon } from "./icons";
import { useInSight } from "./in-sight";
import { notInstalled } from "./install-problem";
import { iconState, Label, Same } from "./kit";
import { isPreview } from "./entry-info";
import { router } from "./router";
import type { Failure, LiveJob } from "./state";
import { contrast, ev, move, type as typeScale } from "./tokens";

addStrings({
  "home.mixed": "Reviewed, then the newest",
  "home.preview": "Preview, then reviewed",
  "home.all": "All apps",
  // (a failed job, under a tile: the whole sentence does not fit there)
  "home.notInstalled": "Not installed",
  "home.notUpdated": "Not updated"
});

const CARD = ev.card;
/**
 * All apps: the shelf's square cards, six a row across the safe area, `rowGap` under each row's
 * last line. `pitch` is a row's height at the default text size; the page measures the real one,
 * which grows with the TV's text size.
 */
export const GRID = { cols: 6, w: CARD.w, h: CARD.h, gap: CARD.gap, rowGap: 54, pitch: 397 };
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
const PLACE = contrast[ev.panel];
/**
 * The places of All apps' cards that were not drawn yet when they came: the first one's box, with a
 * copy of it (a shadow) for each other. `at` are their numbers, `pitch` is from row to row.
 */
function Places(props: { at: number[]; pitch: number }): VNode | null {
  if (props.at.length === 0) return null;
  const x = (i: number): number => (i % GRID.cols) * (CARD.w + GRID.gap) * (isRtl() ? -1 : 1);
  const y = (i: number): number => Math.floor(i / GRID.cols) * props.pitch;
  const [first, ...others] = props.at;
  const px = (i: number): string =>
    String(x(i) - x(first)) + "px " + String(y(i) - y(first)) + "px ";
  return (
    <i
      class="hm-pls"
      style={{
        [isRtl() ? "right" : "left"]: Math.abs(x(first)),
        top: y(first),
        boxShadow: others.map((i) => px(i) + PLACE).join(",") || "none"
      }}
    />
  );
}
/** At most this many cards on the shelf; every app is in the row under it. */
export const SHELF_MAX = 6;

addCss(
  // (the heading's line grows with the text size, most of it upwards: its foot is 32 px over the
  // cards, 29 at the largest text, clear of a lifted one's ring and of the hero's status above it.
  // The cards stay where they are)
  ".hm-row h4{box-sizing:content-box;height:1.125em;margin:-24px 0 calc(40.4px - .26em);padding:calc(43.6px - .865em) " +
    String(ev.safe.x) +
    "px 0;font-size:32px;line-height:1.125;font-weight:600;letter-spacing:-.01em;color:" +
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
    move("transform", ev.ms.focus) +
    "}" +
    ".hm-row .art .os-art,.hm-row .art:after{border-radius:" +
    String(ev.radius.card) +
    "px}" +
    // the places of All apps' cards, as the start shows them, until each picture is drawn over its
    // own: one box and its copies, under every art, so that they are no layer. (A pixel smaller all
    // round: no edge of it shows past a picture)
    ".hm-row .hm-grid{position:relative}.hm-pls{position:absolute;margin:1px " +
    String(ev.safe.x + 1) +
    "px;width:" +
    String(CARD.w - 2) +
    "px;height:" +
    String(CARD.h - 2) +
    "px;border-radius:" +
    String(ev.radius.card - 1) +
    "px;background:" +
    PLACE +
    "}.under .hm-pls,.back .hm-pls{visibility:hidden}" +
    // (the lifted card's grows with its ring)
    ".hm-row .bare.f .art{border-radius:" +
    String(ev.radius.card) +
    "px;background:" +
    PLACE +
    "}.under .bare.f .art{background:none}" +
    // the ring and the shadow are a layer over the art, cast outside it only. They are on the card
    // in the key's own frame, and grow with it
    ".hm-row .art:after{content:'';position:absolute;left:0;top:0;right:0;bottom:0;box-shadow:" +
    ev.ring +
    "," +
    under(CARD.w) +
    ";opacity:0}" +
    ".hm-row .f .art{transform:scale(" +
    String(ev.lift.card) +
    ")}" +
    ".hm-row .f .art:after{opacity:1}" +
    ".hm-row .f.p .art{transform:scale(1.04);transition-duration:" +
    String(ev.ms.press) +
    "ms}" +
    // the cards keep their moving parts in layers of their own, so a lift neither makes nor drops
    // layers, and the rest of the screen is not drawn again when one ends
    // (the edge stands out from the ground also where the icon is still dark)
    ".hm-card .job-c:after{content:'';position:absolute;left:0;top:0;right:0;bottom:0;border-radius:" +
    String(ev.radius.card) +
    "px;box-shadow:inset 0 0 0 2px rgba(255,255,255,.36)}" +
    ".hm-card .art{will-change:transform}.hm-card .art:after{will-change:opacity}" +
    // two lines of one size, clear of the ring; the name is white once its card has the focus
    ".hm-row .lab{position:relative;margin:32px 0 0;font-size:" +
    String(typeScale.secondary) +
    "px;line-height:1.3;font-weight:600;color:rgba(245,245,247,.82)}" +
    ".hm-row .f .lab{color:#fff}" +
    // under the name, what the app is, or how it stands with it
    ".hm-row .cat{display:flex;align-items:center;margin-top:1px;font-weight:400;color:" +
    ev.muted +
    "}.hm-row .cat.os-mq{" +
    tallLine("1px") +
    "}.hm-row .cat svg{flex:none;margin-right:8px}" +
    ".hm-row .cat em{flex:none;margin-left:.35em;font-style:normal}" +
    ".hm-row .cat.now{color:" +
    ev.text +
    "}" +
    "html.os-hc .hm-row .lab,html.os-hc .hm-row .cat:not(.warn){color:#fff}" +
    // its last job failed: the line says so instead, as the app page does
    ".hm-row .cat.warn{color:" +
    ev.attention +
    "}" +
    // All apps under the shelf: its title and names stay behind strips of the ground until the
    // page has moved to it. (Three strips fade, not a name on each card.)
    ".hm-sh-c{position:absolute;left:0;width:1920px;background:" +
    ev.ground +
    ";will-change:opacity;transition:" +
    move("opacity", 120, ev.fadeEase) +
    "}.hm.down .hm-sh-c{opacity:0;transition:" +
    move("opacity", ev.ms.text, ev.fadeEase) +
    " 120ms}" +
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

interface CardProps {
  entry: CatalogEntry;
  id: string;
  group: string;
  far?: boolean;
  /** What did not happen, when its install or update failed. */
  failed?: string;
  /** The group Up enters from the card (the shelf's: the hero's buttons). */
  up?: string;
  /** The row is entered here until another of its cards has had the focus. */
  first?: boolean;
  /** Its place stands under it (Places), and is all there is while its icon is on its way. */
  placed?: boolean;
  /** Installed, or an update ready. */
  owned?: string;
  /** Its job, while it runs: the icon fills with the download and the line says the step. */
  job?: LiveJob;
}

/** An app's card: its art, its name, and how it stands with it. */
function Card(props: CardProps): VNode {
  const e = props.entry;
  const { job } = props;
  const share = jobShare(job);
  const ms = usePace(share);
  const warn = !job && (props.failed || isPreview(e));
  const kind = t("common." + (unreviewed(e) ? "community" : e.category));
  const what = job ? stepWords(job) : (props.failed ?? (isPreview(e) ? t("preview.not") : null));
  const percent = jobPercent(job);
  const have = what === null && props.owned !== undefined;
  return (
    <Focusable
      id={props.id}
      group={props.group}
      up={props.up}
      remembered={props.first}
      label={[e.name, what ?? kind].concat(percent || [], props.owned ?? []).join(", ")}
      column
      class={"hm-card" + (props.far ? " far" : "") + (props.placed ? " bare" : "")}
      onSelect={() => {
        router.push("app", { id: e.id });
      }}
    >
      <div class="art">
        {/* always the icon on its field: every card in a row is the same kind of thing (the
          pictures belong to the app page) */}
        {props.placed && iconState(e.id) === "wait" ? null : <ArtCanvas entry={e} kind="card" />}
        {share !== null ? (
          <Cover share={share} size={CARD.w} radius={ev.radius.card} ms={ms} />
        ) : null}
      </div>
      <div class="lab">
        <Label text={e.name} isolate />
        <div class={"cat" + (warn ? " warn" : job ? " now" : "")}>
          {have && props.owned === t("common.installed") ? <Icon name="check" size={24} /> : null}
          <Label text={what ?? props.owned ?? t("common." + e.category)} />
          {percent ? <em>{percent}</em> : null}
        </div>
      </div>
    </Focusable>
  );
}

const failedLine = (f: Failure | undefined, owned: string | undefined): string | undefined =>
  notInstalled(f)
    ? t(owned !== undefined && f?.kind === "update" ? "home.notUpdated" : "home.notInstalled")
    : undefined;

/** A card that draws again only when what it shows changes: not with the percent of another one. */
function OneCard(props: CardProps): VNode {
  const { entry, far, failed, owned, job } = props;
  const k = [iconState(entry.id), far, failed, owned, JSON.stringify(job)].join("|");
  return (
    <Same k={k}>
      <Card {...props} />
    </Same>
  );
}

export function Shelf(props: {
  entries: CatalogEntry[];
  col: number;
  /** Entry id to its last job's failure. */
  failed?: Record<string, Failure>;
  /** Entry id to its installed state, for Voice Guide (Card). */
  owned?: Record<string, string>;
  /** Entry id to its running job. */
  jobs?: Record<string, LiveJob>;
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
            <OneCard
              key={e.id}
              entry={e}
              id={"home-card-" + e.id}
              group="home-cards"
              up="home-actions"
              first={i === 0}
              failed={failedLine(props.failed?.[e.id], props.owned?.[e.id])}
              owned={props.owned?.[e.id]}
              job={props.jobs?.[e.id]}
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
 * two rows. `peeks`: it stands under the shelf, its names covered until the page moves to it;
 * `pitch`: its rows as drawn.
 */
export function AllApps(props: {
  entries: CatalogEntry[];
  community: number;
  row: number;
  peeks?: boolean;
  pitch?: number;
  onCommunity: () => void;
  failed?: Record<string, Failure>;
  owned?: Record<string, string>;
  /** Entry id to its running job. */
  jobs?: Record<string, LiveJob>;
}): VNode {
  const top = Math.max(0, props.row - 1);
  const pitch = props.pitch ?? GRID.pitch;
  const far = (i: number): boolean => {
    const r = Math.floor(i / GRID.cols);
    return r < top || r > top + 1;
  };
  const grid = useRef<HTMLDivElement>(null);
  // (a place stays under its picture: taking it away would draw the others again)
  const drawn = useRef<Record<string, boolean | undefined>>({}).current;
  props.entries.forEach((e) => {
    drawn[e.id] = drawn[e.id] ?? artNow(e, "card") !== null;
  });
  const bare = props.entries.map((_, i) => i).filter((i) => !drawn[props.entries[i].id]);
  useInSight(grid, GRID.cols, Math.max(0, props.row));
  return (
    <div class="hm-row">
      <h4>{t("home.all")}</h4>
      <div ref={grid} class="hm-grid">
        <Places at={bare} pitch={pitch} />
        {props.entries.map((e, i) => (
          <OneCard
            key={e.id}
            entry={e}
            id={"home-all-" + e.id}
            group="home-all"
            failed={failedLine(props.failed?.[e.id], props.owned?.[e.id])}
            owned={props.owned?.[e.id]}
            job={props.jobs?.[e.id]}
            far={far(i)}
            placed={!drawn[e.id]}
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
      {props.peeks
        ? [0, 1, 2].map((i) => (
            // (the title over the cards, then the names under each of the two rows in sight, from
            // where a lifted card's ring ends)
            <i
              key={String(i)}
              class="hm-sh-c"
              style={{
                top: String(i === 0 ? -16 : 60 + (i - 1) * pitch + 272) + "px",
                height: String(i === 0 ? 52 : pitch - 272 - 24) + "px"
              }}
            />
          ))
        : null}
    </div>
  );
}
