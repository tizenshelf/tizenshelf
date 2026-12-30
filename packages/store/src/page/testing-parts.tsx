// SPDX-License-Identifier: GPL-3.0-only
// The parts of Testing's first screen: the words of the app that has the focus, the line of what
// the check found, the row of choices and the tiles. Only transform and opacity move, each on a
// part of its own that is a layer for good: a box that holds layers is never faded. Where many
// layers go at once (the tiles), a plain field of the ground comes over them instead.

import { h, type ComponentChildren, type VNode } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Cover, jobPercent, jobShare, stepWords, usePace } from "./app-progress";
import { ArtCanvas } from "./art";
import { addCss, tall } from "./css";
import { Focusable } from "./focusable";
import { GRID } from "./home-tiles";
import { LINES, type StatusPart } from "./home-hero";
import { isRtl, t } from "./i18n";
import { Icon } from "./icons";
import { useInSight } from "./in-sight";
import { At, iconState, Label, Same } from "./kit";
import { scrolled } from "./scroll";
import type { LiveJob } from "./state";
import { afterDrawn, jump } from "./testing-focus";
import type { Choice, TestApp } from "./testing-model";
import { underName } from "./testing-words";
import { focusPlate, usePlates } from "./plate";
import { ev, move } from "./tokens";

/**
 * Where the parts stand. `page`: how far the check's line goes down to be a page's heading. `top`:
 * the row above the focus; the names of the row before it end at the frame's edge.
 */
export const AT = {
  check: 474,
  choices: 572,
  tiles: 664,
  veil: 640,
  lower: 636,
  /** Where the check's line and what it found stand with the details open. */
  details: 274,
  page: 162,
  top: GRID.rowGap
};

const px = (n: number): string => String(n) + "px";
const fades = "will-change:opacity;transition:" + move("opacity", ev.ms.text, ev.fadeEase);

addCss(
  [
    // (it and the tiles hand each other the shift, useStill: a transform that comes or goes would
    // have every tile drawn again in that frame, one that changes does not)
    ".tg{position:absolute;left:0;top:0;width:1920px;height:1080px;will-change:transform;transition:" +
      move("transform", ev.ms.scroll) +
      "}",
    ".tg-top.jump *{transition:none!important}",
    // the words and the choices are off the frame while the tiles have the screen (as Home's)
    ".tg-top{position:absolute;left:0;top:0;width:1920px;height:640px;will-change:transform}",
    ".tg.down .tg-top{transform:translateX(-1920px)}",
    // the words grow upwards from their last line; the name goes up to let the maker in
    ".tg-w{position:absolute;left:0;right:0;bottom:0}",
    ".tg-w h2{margin:0 0 12px;" +
      tall() +
      ";font-size:96px;font-weight:700;letter-spacing:-.035em;line-height:1.04;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;will-change:transform,opacity;transition:" +
      move("transform", 300) +
      "," +
      move("opacity", ev.ms.text, ev.fadeEase) +
      "}",
    // (each in its own direction, so that a long one loses its end; all on the page's side)
    ".tg-w h2,.tg-w p,.tg-m{text-align:left}",
    ".tg-w h2.s{font-size:68px;letter-spacing:-.03em;line-height:1.1}",
    ".tg-w h2.q{font-size:54px;letter-spacing:-.03em;line-height:1.25;white-space:normal;-webkit-line-clamp:2}",
    ".tg-w>div{position:relative;max-width:1010px;line-height:1.35;color:" + ev.text2 + "}",
    ".tg-w p{margin:0;" + tall("0px", ".2em") + ";-webkit-line-clamp:2;" + fades + "}",
    ".tg-m{position:absolute;left:0;bottom:100%;margin-bottom:9px;padding-top:.4em;max-width:1010px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font-weight:500;color:" +
      ev.muted +
      ";opacity:0;transform:translateY(12px);will-change:transform,opacity;transition:" +
      move("opacity", 90, ev.fadeEase) +
      "," +
      move("transform", 260) +
      "}",
    ".tg-w.head h2{transform:translateY(-52px)}",
    ".tg-w.head .tg-m{opacity:1;transform:none;transition:" +
      move("opacity", ev.ms.text, ev.fadeEase) +
      " 80ms," +
      move("transform", 260) +
      " 80ms}",
    // the check: its line, and under it what it found; the first becomes the page's heading
    ".tg-ck{display:flex;align-items:center;font-weight:600;line-height:1.35;white-space:nowrap;will-change:transform,opacity;transition:" +
      move("transform", 340) +
      "," +
      move("opacity", ev.ms.text, ev.fadeEase) +
      "}",
    ".tg-ck svg{flex:none;margin-right:10px}",
    ".tg-ck.w{color:" + ev.attention + "}",
    ".tg-ck.head{transform:translateY(" + px(AT.page) + ")}",
    // (the details have a line of their own in its place, which scrolls with them)
    ".tg-ck.head.more{opacity:0;transform:translateY(" +
      px(AT.details - AT.check) +
      ");transition:" +
      move("transform", 340) +
      "}",
    ".tg-fl{display:flex;align-items:center;font-size:24px;line-height:1.35;white-space:nowrap;color:" +
      ev.muted +
      ";" +
      fades +
      "}",
    ".tg-fl>span{display:flex;align-items:center;flex:none}.tg-fl svg{margin-right:9px}",
    ".tg-fl>span:last-child{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;" +
      tall() +
      "}",
    ".tg-fl .os-sep{margin:0 22px;flex:none}",
    ".tg-fl .w{color:" + ev.attention + "}",
    ".tg .out,.tg-w.out h2,.tg-w.out p,.tg-w.out .tg-m{opacity:0;transition-duration:300ms,90ms}",
    ".tg .out,.tg-w.out p{transition-duration:90ms}",
    ".tg-ck.out{transition-duration:340ms,90ms}",
    // the choices: words on the ground; the chosen one white over a short line, the focus a plate
    ".tg-cs{position:relative;display:flex;" + fades + "}",
    ".tg-cs.gone{opacity:0;transition-duration:120ms}",
    ".tg-cs.dim{opacity:.35}",
    ".tg-c{position:relative;z-index:0;height:52px;padding:0 24px;border-radius:26px;font-weight:600;line-height:57px;white-space:nowrap;color:" +
      ev.muted +
      "}",
    ".tg-c b{display:inline-block;margin-left:14px;font-weight:500;line-height:44px;color:" +
      ev.muted +
      "}",
    ".tg-s{display:flex;align-items:center}",
    ".tg-c.on{color:" + ev.text + "}",
    // (in the row the plate is the one mark, as in the bar; on Search it is not on a choice)
    ".tg-cs[data-in='1'] .tg-c.on{color:" + ev.muted + "}",
    ".tg-cs[data-in='1'] .tg-s.f~.tg-c.on{color:" + ev.text + "}",
    ".tg-c:after{content:'';position:absolute;left:50%;bottom:-3px;width:24px;height:3px;margin:0 -12px;border-radius:2px;background:" +
      ev.text +
      ";opacity:0}",
    ".tg-c.on:after{opacity:1;transition:" + move("opacity", ev.ms.text, ev.fadeEase) + "}",
    ".tg-cs[data-in='1'] .tg-c.on:after{opacity:0;transition:none}",
    "html[dir=rtl] .tg-c:after{bottom:-6px}",
    // the tiles are Home's, each in its own place: only the rows near the focus are drawn
    ".tg-ts{position:absolute;left:0;top:" +
      px(AT.tiles) +
      ";width:1920px;height:0;will-change:transform}",
    ".tg-ts .hm-card{position:absolute;margin:0;transition:" + move("transform", 340) + "}",
    ".tg-dot{flex:none;width:8px;height:8px;margin-right:10px;border-radius:4px;background:" +
      ev.text +
      "}",
    ".tg-all{display:flex;align-items:center;justify-content:center;width:100%;height:100%;border-radius:" +
      px(ev.radius.card) +
      ";box-shadow:inset 0 0 0 2px rgba(255,255,255,.2);color:rgba(245,245,247,.8)}",
    ".tg-end{position:absolute;left:" + px(ev.safe.x) + ";font-size:24px;color:" + ev.muted + "}",
    // the field over the tiles
    ".tg-v{position:absolute;left:0;top:" +
      px(AT.veil) +
      ";width:1920px;height:440px;background:" +
      ev.ground +
      ";overflow:hidden;opacity:0;will-change:opacity;transition:" +
      move("opacity", 260, ev.fadeEase) +
      "}",
    ".tg-v.on{opacity:1;transition-duration:130ms}.tg-v.dim{opacity:.65}",
    ".tg-v.some{background:none}.tg-v>b{position:absolute;left:0;right:0;height:100%;background:" +
      ev.ground +
      "}",
    // the field over the whole frame, as a page opens over a list that is scrolled, or goes
    // (in the page for that long only: it is a layer as large as the frame)
    ".tg-u{position:absolute;left:0;top:0;width:1920px;height:1080px;background:" +
      ev.ground +
      ";opacity:0}",
    // the page is open: what is under it stays drawn, off the frame once the field has covered it
    ".tg-low.off{transform:translateX(-1920px);transition:transform 0s linear 130ms}",
    ".tg-low{position:absolute;left:0;top:0;width:1920px;height:1080px;will-change:transform}",
    // places for the tiles while the list is read
    ".tg-pl{position:absolute;top:0;width:248px;height:248px;border-radius:" +
      px(ev.radius.card) +
      ";background:" +
      ev.panel +
      "}",
    // the large tile of a computer: its sign, or the code to compare
    ".tg-pc{display:flex;flex-direction:column;align-items:center;justify-content:center;border-radius:35px;background:#1c1b1a;text-align:center;" +
      fades +
      "}",
    ".tg-pc b{font-size:96px;letter-spacing:.08em;margin-right:-.08em;line-height:1.2}",
    ".tg-pc span{margin-top:28px;padding:0 24px;font-size:24px;color:" + ev.mutedLit + "}",
    "@media (prefers-reduced-motion:reduce){.ev .tg-w h2,.ev .tg-w p,.ev .tg-m,.ev .tg-ck,.ev .tg-fl,.ev .tg-cs,.ev .tg-v,.ev .tg-pc{transition:opacity 160ms!important}}"
  ].join("\n")
);

/** The field over the tiles; `from`: the tiles before this one stay in sight. */
export function Veil(props: { look: "on" | "dim" | ""; from: number }): VNode {
  // (as it leaves it is the one that came)
  const from = useRef(0);
  const pitch = useRef(GRID.pitch);
  if (props.look !== "" && from.current !== props.from) {
    from.current = props.from;
    pitch.current =
      Number(document.querySelector(".tg-ts")?.getAttribute("data-pitch")) || GRID.pitch;
  }
  const n = from.current;
  const col = n % GRID.cols;
  const top = AT.tiles - AT.veil - GRID.rowGap / 2 + Math.floor(n / GRID.cols) * pitch.current;
  const near = ev.safe.x + col * (GRID.w + GRID.gap) - GRID.gap / 2;
  return (
    <i class={"tg-v" + (props.look && " " + props.look) + (n > 0 ? " some" : "")}>
      {n > 0 ? <b style={{ top: top, [isRtl() ? "right" : "left"]: near }} /> : null}
      {n > 0 && col > 0 ? <b style={{ top: top + pitch.current }} /> : null}
    </i>
  );
}

/** The name and the summary; `up`: on its page, with the maker between them. */
export function TestWords(props: {
  name: string;
  summary: string;
  maker?: string;
  up?: boolean;
  out?: boolean;
  small?: boolean;
  asks?: boolean;
  children?: ComponentChildren;
}): VNode {
  const { up, out } = props;
  return (
    <At x={ev.safe.x} y={0} w={1290} h={LINES.words}>
      <div class={"tg-w" + (up ? " head" : "") + (out ? " out" : "")}>
        <h2
          class={props.asks ? "q os-clamp" : props.small ? "s" : undefined}
          data-trunc="1"
          dir="auto"
        >
          {props.name}
        </h2>
        <div>
          <div class="tg-m" data-trunc="1" dir="auto">
            <span>{props.maker ?? ""}</span>
          </div>
          <p class="os-clamp" data-trunc="1" dir="auto">
            {props.children ?? props.summary}
          </p>
        </div>
      </div>
    </At>
  );
}

/** The check's line: a sign and what it says. */
export const Verdict = (props: {
  part: StatusPart | null;
  class: string;
  at?: { current: HTMLDivElement | null };
}): VNode => (
  <div ref={props.at} class={"tg-ck" + (props.part?.tone === "w" ? " w " : " ") + props.class}>
    {props.part?.icon ? <Icon name={props.part.icon} size={34} /> : null}
    <span>{props.part?.text ?? ""}</span>
  </div>
);

/** What is to be said of the app, between its words and the choices. */
export function TestCheck(props: {
  head: StatusPart | null;
  parts: StatusPart[];
  /** Its page is open: the line is that page's heading ("up"; "more": its details are open), or
   *  not there ("gone"). */
  page?: "up" | "more" | "gone";
  out?: boolean;
}): VNode {
  const { head, page, out } = props;
  const gone = out || page === "gone" || !head;
  const line = useRef<HTMLDivElement>(null);
  const was = useRef(page);
  useLayoutEffect(() => {
    const el = line.current;
    // the details close: it takes over from their own line, where that one was scrolled to
    if (el && was.current === "more" && page === "up") {
      el.style.transition = "none";
      el.style.transform = "translateY(" + px(AT.details - AT.check - scrolled()) + ")";
      // (read, so that it moves on from there)
      if (el.offsetHeight) el.style.transition = el.style.transform = "";
    }
    was.current = page;
  }, [page]);
  return (
    <div>
      <At x={ev.safe.x} y={AT.check} w={1290}>
        <Verdict
          at={line}
          part={head}
          class={
            (page === "up" ? "head" : page === "more" ? "head more" : "") + (gone ? " out" : "")
          }
        />
      </At>
      {/* (under the line above it, as high as the TV's text size makes that) */}
      <At x={ev.safe.x} y={AT.check} w={1290} style={{ paddingTop: "1.44em" }}>
        <div class={"tg-fl" + (out || page ? " out" : "")}>
          {props.parts.map((p, i) => [
            i > 0 ? <i key={"s" + String(i)} class="os-sep" /> : null,
            <span key={String(i)} class={p.tone} data-trunc="1">
              {p.icon ? <Icon name={p.icon} size={24} /> : null}
              <bdi>{p.text}</bdi>
            </span>
          ])}
        </div>
      </At>
    </div>
  );
}

/** The way to Search, then one line of choices, each with how many apps it has. */
export function Choices(props: {
  list: { id: Choice; n: number | null }[];
  chosen: Choice;
  /** The chosen one takes the focus as they come. */
  enters: boolean;
  /** "gone" under a page, "dim" under a question. */
  look?: "gone" | "dim";
  onSelect: () => void;
  /** None while there is nothing to search. */
  onSearch?: () => void;
  /** Back from Search: the focus is on its way in. */
  searched: boolean;
}): VNode {
  const box = useRef<HTMLDivElement>(null);
  usePlates(box, props.list.map((c) => c.id + String(c.n)).join("|") + String(!!props.onSearch));
  const search = <Icon name="search" size={28} />;
  const words = (c: (typeof props.list)[number]): ComponentChildren => [
    t("testing." + c.id),
    c.n === null ? null : <b>{String(c.n)}</b>
  ];
  return (
    <At x={ev.safe.x - 24} y={AT.choices} w={1800}>
      <div ref={box} class={"tg-cs" + (props.look ? " " + props.look : "")}>
        {props.onSearch ? (
          <Focusable
            id="tg-search"
            group="tg-choices"
            class="tg-c tg-s"
            label={t("rail.search")}
            initial={props.searched}
            onSelect={props.onSearch}
          >
            {search}
          </Focusable>
        ) : null}
        {props.list.map((c) => (
          <Focusable
            key={c.id}
            id={"tg-c-" + c.id}
            group="tg-choices"
            class={"tg-c" + (c.id === props.chosen ? " on" : "")}
            open={c.id === props.chosen}
            remembered={c.id === props.chosen}
            initial={props.enters && !props.searched && c.id === props.chosen}
            onSelect={props.onSelect}
          >
            {words(c)}
          </Focusable>
        ))}
        {focusPlate(52, [
          props.onSearch ? <div class="tg-c tg-s">{search}</div> : null,
          props.list.map((c) => (
            <div key={c.id} class="tg-c">
              {words(c)}
            </div>
          ))
        ])}
      </div>
    </At>
  );
}

const place = (i: number, pitch: number): Record<string, string | number> => ({
  [isRtl() ? "right" : "left"]: ev.safe.x + (i % GRID.cols) * (GRID.w + GRID.gap),
  top: Math.floor(i / GRID.cols) * pitch
});

function Tile(props: {
  app: TestApp;
  i: number;
  pitch: number;
  first: boolean;
  job?: LiveJob;
  under: { text: string; sign?: "dot" | "tick" };
  onSelect: () => void;
}): VNode {
  const { app, job, under } = props;
  const share = jobShare(job);
  const ms = usePace(share);
  const words = job ? stepWords(job) : under.text;
  const percent = jobPercent(job);
  return (
    <Focusable
      id={"tg-t-" + app.id}
      group="tg-tiles"
      up={props.i < GRID.cols ? "tg-choices" : undefined}
      remembered={props.first}
      label={[app.name, words].concat(percent || []).join(", ")}
      column
      class="hm-card"
      style={place(props.i, props.pitch)}
      onSelect={props.onSelect}
    >
      <div class="art">
        <ArtCanvas entry={app.entry} kind="card" />
        {share !== null ? (
          <Cover share={share} size={GRID.w} radius={ev.radius.card} ms={ms} />
        ) : null}
      </div>
      <div class="lab">
        <Label text={app.name} isolate />
        <div class={"cat" + (job ? " now" : "")}>
          {job || !under.sign ? null : under.sign === "dot" ? (
            <i class="tg-dot" />
          ) : (
            <Icon name="check" size={24} />
          )}
          <Label text={words} />
          {percent ? <em>{percent}</em> : null}
        </div>
      </div>
    </Focusable>
  );
}

/** How far the page moves up for a tile of `row`: the row before it stands under the frame's top. */
export const shiftFor = (row: number, pitch: number): number =>
  row < 1 ? 0 : AT.tiles - AT.top + (row - 1) * pitch;

/** So many rows on each side of the focus stay drawn: a held key then moves the page and no more. */
const KEPT = 16;

/** The tiles, six a row. `near`: the row that the drawn ones are around. */
export function Tiles(props: {
  apps: TestApp[];
  near: number;
  /** The row with the focus. */
  row: number;
  /** Rows to draw at most, from the first one (the first frame of a screen draws one). */
  most: number;
  first: string;
  jobs: Record<string, LiveJob>;
  under?: (app: TestApp) => string;
  /** An app's page is open over them: how far they stay moved up under it. */
  held: number;
  /** "Remove all 4", at the end. */
  all?: { label: string; onSelect: () => void };
  /** A line under the last row. */
  after?: string;
  onOpen: (app: TestApp) => void;
}): VNode {
  const { apps, near } = props;
  const box = useRef<HTMLDivElement>(null);
  // a row's height grows with the TV's text size: read once from a tile as drawn
  const [pitch, setPitch] = useState(GRID.pitch);
  useLayoutEffect(() => {
    const tile = box.current?.querySelector<HTMLElement>(".hm-card");
    if (tile && tile.offsetHeight > GRID.h) setPitch(tile.offsetHeight + GRID.rowGap);
  }, [apps.length > 0 && props.most > 0]);
  useInSight(box, GRID.cols, props.row, Math.max(0, near - KEPT));
  const drawn = (i: number): boolean => {
    const row = Math.floor(i / GRID.cols);
    return row < props.most && row >= near - KEPT && row <= near + KEPT;
  };
  return (
    <div
      ref={box}
      class="tg-ts hm-row"
      data-pitch={String(pitch)}
      style={props.held > 0 ? { transform: "translateY(-" + px(props.held) + ")" } : undefined}
    >
      {apps.map((app, i) => {
        if (!drawn(i)) return null;
        const own = props.under?.(app);
        const under = own === undefined ? underName(app) : { text: own };
        const job = props.jobs[app.id] as LiveJob | undefined;
        const first = app.id === props.first;
        return (
          <Same
            key={app.id}
            k={JSON.stringify([app.name, i, pitch, first, job, under, iconState(app.id)])}
          >
            <Tile
              app={app}
              i={i}
              pitch={pitch}
              first={first}
              job={job}
              under={under}
              onSelect={() => {
                props.onOpen(app);
              }}
            />
          </Same>
        );
      })}
      {props.all && drawn(apps.length) ? (
        <Focusable
          key="all"
          id="tg-all"
          group="tg-tiles"
          up={apps.length < GRID.cols ? "tg-choices" : undefined}
          column
          class="hm-card"
          style={place(apps.length, pitch)}
          onSelect={props.all.onSelect}
        >
          <div class="art">
            <div class="tg-all">
              <Icon name="trash" size={72} />
            </div>
          </div>
          <div class="lab">
            <Label text={props.all.label} />
          </div>
        </Focusable>
      ) : null}
      {props.after && drawn(apps.length - 1) ? (
        <div class="tg-end" style={{ top: Math.ceil(apps.length / GRID.cols) * pitch }}>
          {props.after}
        </div>
      ) : null}
    </div>
  );
}

/** One part's own way in or out, over what the stylesheet says of it. */
function play(
  el: HTMLElement | null | undefined,
  frames: Keyframe[],
  ms: number,
  delay = 0,
  ease = ev.fadeEase
): void {
  if (typeof el?.animate !== "function") return;
  el.animate(frames, { duration: ms, delay: delay, easing: ease, fill: "backwards" });
}

/** The field over the whole frame, `top` px down the page, for as long as its `frames` take. */
function cover(top: number, frames: Keyframe[], ms: number): void {
  const words = document.querySelector(".tg-top");
  const field = document.createElement("i");
  if (!words?.parentNode || typeof field.animate !== "function") return;
  field.className = "tg-u";
  field.style.top = px(top);
  words.parentNode.insertBefore(field, words);
  field.animate(frames, { duration: ms, easing: ev.fadeEase }).onfinish = () => {
    field.remove();
  };
}

/**
 * An app's page opens and closes over the list where the list stands, `shift` px down: the shift
 * goes from the page to the tiles and back in one frame, so that nothing is seen to move. The words
 * were off the frame, and come in where they belong.
 */
export function useStill(page: boolean, shift: number): void {
  const was = useRef(page);
  useLayoutEffect(() => {
    if (was.current === page) return;
    was.current = page;
    if (shift === 0) return;
    jump();
    if (!page) {
      // (from less than all of it: no frame is without the list)
      cover(shift, [{ opacity: 0.6 }, { opacity: 0 }], 200);
      return;
    }
    const top = document.querySelector<HTMLElement>(".tg-top");
    if (top) top.className = "tg-top jump";
    afterDrawn(() => {
      if (top) top.className = "tg-top";
    });
    // (it stays until the tiles have gone, and leaves before the large picture comes)
    cover(0, [{ opacity: 0 }, { opacity: 1, offset: 0.8 }, { opacity: 1 }], 160);
    // (so do the buttons: the plate that they come out of would cut through the tiles)
    play(document.querySelector<HTMLElement>(".tg-up"), [{ opacity: 0 }, { opacity: 0 }], 130);
    play(document.querySelector<HTMLElement>(".tg-f"), [{ opacity: 1 }, { opacity: 0 }], 120, 130);
    [".tg-w h2", ".tg-w .tg-m", ".tg-w p", ".tg-ck.head"].forEach((part) => {
      const words = document.querySelector<HTMLElement>(part);
      play(words, [{ opacity: 0 }, { opacity: 1 }], 160, 100);
    });
  }, [page]);
}

/**
 * An app that was removed left its place, `at`: the tiles after it in the row come up to close it,
 * one after another, and the words of the app that is there now come in by themselves.
 */
export function closeRow(apps: TestApp[], at: number): void {
  const words = document.querySelector<HTMLElement>(".tg-w");
  ["h2", "p", ".tg-m"].forEach((part) => {
    const shown = part === ".tg-m" ? 0 : 1;
    play(words?.querySelector<HTMLElement>(part), [{ opacity: 0 }, { opacity: shown }], 340, 90);
  });
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const row = apps.map((a) => "tg-t-" + a.id).concat("tg-all");
  const end = (Math.floor(at / GRID.cols) + 1) * GRID.cols;
  const step = (isRtl() ? -1 : 1) * (GRID.w + GRID.gap);
  const moves = [{ transform: "translateX(" + String(step) + "px)" }, { transform: "none" }];
  row.slice(at, end).forEach((id, i) => {
    play(document.getElementById("f-" + id), moves, 340, 140 + i * 30, ev.ease);
  });
}

/** Six quiet places while the list is read. */
export const Places = (): VNode => (
  <div class="tg-ts">
    {[0, 1, 2, 3, 4, 5].map((i) => (
      <i key={i} class="tg-pl" style={place(i, 0)} />
    ))}
  </div>
);

/** The large tile while it is about a computer: its sign, or the code that both must show. */
export function PcTile(props: { code?: string; out?: boolean }): VNode {
  return (
    <At x={1424} y={156} w={400} h={400} class={"tg-pc" + (props.out ? " out" : "")}>
      {props.code ? <b dir="ltr">{props.code}</b> : <Icon name="computer" size={176} />}
      {props.code ? <span>{t("pc.same")}</span> : null}
    </At>
  );
}
