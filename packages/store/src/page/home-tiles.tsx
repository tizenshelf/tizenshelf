// Home's two rows: the shelf of large art cards ("For the evening": the trusted apps, the featured
// one first) and the row of every app's icon ("All apps"), which peeks at the bottom of the screen
// until focus moves down to it. A row moves along by a transform on its strip, never by scrolling,
// so a held D-pad only ever retargets one transition.
// Written for TizenShelf (GPL-3.0).

import { h, type VNode } from "preact";
import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import { ArtCanvas } from "./art";
import { addCss } from "./css";
import { Focusable } from "./focusable";
import { addStrings, isRtl, t } from "./i18n";
import { Icon } from "./icons";
import { Label } from "./kit";
import { flipLeave } from "./flip";
import { router } from "./router";
import { ev, move } from "./tokens";

addStrings({
  "home.shelf": "For the evening",
  "home.all": "All apps"
});

const CARD = ev.card;
const TILE = { w: 120, gap: 40 };

/**
 * The lifted art's shadow (ev.shadow.card, 0 22px 36px) as the art casts it: from a box 5 % in at
 * the sides and 10 % down from the top, here drawn by the art's own box, shrunk by a negative
 * spread and moved down by as much, so the edges below and beside the art fall where they did.
 */
function under(w: number): string {
  const inset = Math.round(w * 0.05);
  return "0 " + String(22 + inset) + "px 36px -" + String(inset) + "px rgba(0,0,0,.65)";
}
/** At most this many cards on the shelf; every app is in the row under it. */
export const SHELF_MAX = 6;

addCss(
  ".hm-row h4{margin:0 0 22px;padding:0 " +
    String(ev.safe.x) +
    "px;font-size:30px;line-height:36px;font-weight:600;letter-spacing:-.01em;color:" +
    ev.text2 +
    "}" +
    // the strip is clipped at the frame's sides only: room above and below for the lift and shadow
    ".hm-clip{overflow:hidden;margin:-20px 0 -110px;padding:20px 0 110px}" +
    ".hm-strip{display:flex;padding:0 " +
    String(ev.safe.x) +
    "px;will-change:transform;transition:" +
    move("transform", ev.ms.scroll) +
    "}" +
    ".hm-card,.hm-tile{flex:none;position:relative}" +
    ".hm-card{width:" +
    String(CARD.w) +
    "px;margin-right:" +
    String(CARD.gap) +
    "px}" +
    ".hm-tile{width:" +
    String(TILE.w) +
    "px;margin-right:" +
    String(TILE.gap) +
    "px}" +
    // the art lifts: scale, a shadow drawn once that fades in under it, and a sheen over it
    ".hm-row .art{position:relative;transform:scale(1);transform-origin:50% 60%;transition:" +
    move("transform", ev.ms.card) +
    "}" +
    ".hm-card .art{width:" +
    String(CARD.w) +
    "px;height:" +
    String(CARD.h) +
    "px}" +
    ".hm-tile .art{width:" +
    String(TILE.w) +
    "px;height:" +
    String(TILE.w) +
    "px}" +
    ".hm-row .art .os-art,.hm-row .art:after{border-radius:" +
    String(ev.radius.card) +
    "px}" +
    ".hm-tile .art .os-art,.hm-tile .art:after{border-radius:27px!important}" +
    // the sheen and the shadow are one layer over the art, fading in together: the shadow is cast
    // outside the art only, so it can sit on top
    ".hm-row .art:after{content:'';position:absolute;left:0;top:0;right:0;bottom:0;background:" +
    ev.sheen +
    ";box-shadow:inset 0 0 0 1px rgba(255,255,255,.10)," +
    under(CARD.w) +
    ";opacity:0;transition:" +
    move("opacity", ev.ms.card) +
    "}" +
    ".hm-tile .art:after{box-shadow:inset 0 0 0 1px rgba(255,255,255,.10)," +
    under(TILE.w) +
    "}" +
    ".hm-row .f .art{transform:scale(" +
    String(ev.lift.card) +
    ")}" +
    ".hm-row .f .art:after{opacity:1}" +
    // the shelf's few cards keep their moving parts in layers of their own, so a lift neither makes
    // nor drops layers, and the row under them is not drawn again when one ends
    ".hm-card .art{will-change:transform}.hm-card .art:after{will-change:opacity}" +
    // the name steps down from under the lifted art by a transform, not a margin, and brightens in
    // the same time: one end for the whole lift, so the page wakes once to finish it, not twice
    ".hm-row .lab{margin:18px 0 0;font-size:26px;line-height:1.25;font-weight:600;opacity:.82;transition:" +
    move("transform", ev.ms.card) +
    "," +
    move("opacity", ev.ms.card) +
    "}" +
    ".hm-row .f .lab{transform:translateY(16px);opacity:1}" +
    // a tile's name may use the gap after it too, short of the next name by 16 px, and wraps to
    // a second line, so "Sample Player" is not cut to "Sample P…" under a 120 px tile
    ".hm-tile .lab{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;width:" +
    String(TILE.w + TILE.gap - 16) +
    "px;margin:14px 0 0;font-size:24px;line-height:1.25}" +
    // the community tile: a plain plate with the shield
    ".hm-cm{display:flex;align-items:center;justify-content:center;width:120px;height:120px;border-radius:27px;background:" +
    ev.fill +
    ";color:" +
    ev.text +
    "}"
);

/** The shelf: the featured app, then the other trusted apps (every app while none is trusted). */
export function shelfOf(all: CatalogEntry[], first: CatalogEntry): CatalogEntry[] {
  const trusted = all.filter((e) => e.badge !== "community");
  const pool = trusted.length > 0 ? trusted : all;
  return [first].concat(pool.filter((e) => e.id !== first.id)).slice(0, SHELF_MAX);
}

/**
 * How far a row's strip moves for item `col` of `n` (item `width`, `pitch` apart): focus stays in
 * slot `slot` from the start while the row has more to show, and the last item ends at the safe
 * area's edge.
 */
export function stripOffset(
  col: number,
  n: number,
  pitch: number,
  width: number,
  slot: number
): number {
  const most = Math.max(0, ev.safe.x + (n - 1) * pitch + width - (1920 - ev.safe.x));
  return Math.min(Math.max(0, (col - slot) * pitch), most);
}

function shift(px: number): Record<string, string> {
  return { transform: "translateX(" + String(isRtl() ? px : -px) + "px)" };
}

export function Shelf(props: {
  entries: CatalogEntry[];
  col: number;
  shots: Record<string, string[] | undefined>;
}): VNode {
  const n = props.entries.length;
  return (
    <div class="hm-row">
      <h4>{t("home.shelf")}</h4>
      <div class="hm-clip">
        <div
          class="hm-strip"
          style={shift(stripOffset(props.col, n, CARD.w + CARD.gap, CARD.w, 2))}
        >
          {props.entries.map((e) => (
            <Focusable
              key={e.id}
              id={"home-card-" + e.id}
              group="home-cards"
              class="hm-card"
              onSelect={() => {
                flipLeave(e.id);
                router.push("app", { id: e.id });
              }}
            >
              <div class="art">
                <ArtCanvas entry={e} kind="card" shot={props.shots[e.id]?.[0]} />
              </div>
              <div class="lab">
                <Label text={e.name} isolate />
              </div>
            </Focusable>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Every app's icon; with unreviewed apps shown, the Community tile ends the row. */
export function AllApps(props: {
  entries: CatalogEntry[];
  col: number;
  community: number;
  onCommunity: () => void;
}): VNode {
  const n = props.entries.length + (props.community > 0 ? 1 : 0);
  return (
    <div class="hm-row">
      <h4>{t("home.all")}</h4>
      <div class="hm-clip">
        <div
          class="hm-strip"
          style={shift(stripOffset(props.col, n, TILE.w + TILE.gap, TILE.w, 8))}
        >
          {props.entries.map((e) => (
            <Focusable
              key={e.id}
              id={"home-all-" + e.id}
              group="home-all"
              class="hm-tile"
              onSelect={() => {
                flipLeave(e.id);
                router.push("app", { id: e.id });
              }}
            >
              <div class="art">
                <ArtCanvas entry={e} kind="tile" />
              </div>
              <div class="lab" data-trunc="1">
                <bdi>{e.name}</bdi>
              </div>
            </Focusable>
          ))}
          {props.community > 0 ? (
            <Focusable
              id="home-community"
              group="home-all"
              class="hm-tile"
              onSelect={props.onCommunity}
            >
              <div class="art">
                <div class="hm-cm">
                  <Icon name="shield" size={48} />
                </div>
              </div>
              <div class="lab">
                <Label text={t("common.community") + " · " + String(props.community)} />
              </div>
            </Focusable>
          ) : null}
        </div>
      </div>
    </div>
  );
}
