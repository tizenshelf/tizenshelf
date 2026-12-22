// SPDX-License-Identifier: GPL-3.0-only
// The start: Home's own frame from the first frame on. The store's mark stands where Home shows an
// app's picture (room.tsx), its name and a running line where the words and the buttons come, and
// empty places where the row comes. Once there is something to show, the icons land in the places
// one after the other, then the mark becomes the first app, and the top bar comes last. First run
// ends in Home the same way. A key pressed on the way ends all of it at once.
// <Stuck> is the same frame when there is nothing to show: the mark dimmed, the places outlined.

import { h, type ComponentChildren, type VNode } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { addCss } from "./css";
import { LINES, Status } from "./home-hero";
import { addStrings, t } from "./i18n";
import { At } from "./kit";
import { RunLine, SLOW_MS } from "./loading";
import { startRoom } from "./room";
import { ev, move } from "./tokens";

addStrings({
  "start.starting": "Starting",
  "start.slow": "This takes longer than usual"
});

/**
 * "wait": nothing to show yet. "rows": Home's icons land while the mark still stands. "hero": the
 * first app takes the mark's place. "leave": another screen comes, the start's words go. "": over.
 */
export type Phase = "wait" | "rows" | "hero" | "leave" | "";
/** How long each lasts. */
const MS = { rows: 320, hero: 700, leave: 120 };

export interface Arrival {
  phase: Phase;
  /** The start's words and places still stand (not after first run, which took their place). */
  frame: boolean;
}

/** The way from the start, and from first run, to the screen `name`; `stuck`: it cannot finish. */
export function useArrival(ready: boolean, name: string, stuck: boolean): Arrival {
  const last = useRef<Arrival & { ready: boolean; name: string }>({
    phase: "",
    frame: false,
    ready,
    name
  });
  const [, redraw] = useState(0);
  const was = last.current;
  // (worked out while it is drawn: no frame shows Home before its arrival begins)
  const phase: Phase = !ready
    ? "wait"
    : !was.ready
      ? name === "home"
        ? "rows"
        : "leave"
      : was.name === "first-run" && name === "home"
        ? "rows"
        : was.name !== name
          ? ""
          : was.phase;
  const frame = phase !== "" && (!was.ready || (was.frame && was.name === name));
  last.current = { phase, frame, ready, name };
  useEffect(() => {
    if (phase === "" || phase === "wait") return;
    const next = (to: Phase): void => {
      last.current.phase = to;
      redraw((n) => n + 1);
    };
    const timer = setTimeout(() => {
      next(phase === "rows" ? "hero" : "");
    }, MS[phase]);
    const onKey = (): void => {
      next("");
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [phase]);
  // first run keeps the mark as well, without the light
  const mark = phase === "wait" || phase === "rows" || name === "first-run";
  const light = useRef(1);
  if (name === "first-run") light.current = 0;
  else if (phase === "wait") light.current = 1;
  useLayoutEffect(() => {
    startRoom(mark ? { picture: "mark", dim: stuck, light: stuck ? 0.15 : light.current } : null);
  }, [mark, stuck, light.current]);
  return { phase, frame };
}

const PLACE = { w: ev.card.w + ev.card.gap, y: 664, next: 1064 };
/** Where the row's cards come, and the tops of the next row's. */
function Places(props: { outline?: boolean }): VNode {
  return (
    <At x={ev.safe.x} y={PLACE.y} w={1728} class={"st-p" + (props.outline ? " o" : "")}>
      {[0, 1].map((row) => (
        <div key={String(row)} style={{ top: row * (PLACE.next - PLACE.y) }}>
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <i key={String(i)} />
          ))}
        </div>
      ))}
    </At>
  );
}

/** The running line, and over it the name (larger text grows upwards). */
const LINE_TOP = 484;
/** What stands until there is something to show; `reads`: the service answers, its list is on the way. */
export function StartFrame(props: { reads: boolean }): VNode {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => {
      setSlow(true);
    }, SLOW_MS);
    return () => {
      clearTimeout(timer);
    };
  }, []);
  return (
    <At x={0} y={0} w={1920} h={1080} class="os-start">
      <At x={ev.safe.x} y={0} w={1100} h={LINE_TOP - 54} class="st-w">
        <h1>TizenShelf</h1>
      </At>
      <At x={ev.safe.x} y={LINE_TOP} w={1100} class="st-w">
        <RunLine width={440} />
        <p>{t(slow ? "start.slow" : props.reads ? "search.reading" : "start.starting")}</p>
      </At>
      <Places />
    </At>
  );
}

/** Nothing to show, or a start that cannot finish: why, and the buttons that lead on. */
export function Stuck(props: {
  title: string;
  lead: string;
  status?: string;
  /** In the status' place: what a pressed button does. */
  busy?: VNode | null;
  children: ComponentChildren;
}): VNode {
  return (
    <div class="st-stuck">
      <At x={ev.safe.x} y={0} w={1100} h={LINES.words}>
        <div class="hm-tx">
          <h2 class={props.title.length > 24 ? "l" : undefined}>{props.title}</h2>
          <p>{props.lead}</p>
        </div>
      </At>
      <At x={ev.safe.x} y={LINES.buttons} w={1200} class="os-acts">
        {props.children}
      </At>
      <At x={ev.safe.x} y={LINES.status} w={1300}>
        {props.busy ??
          (props.status ? (
            <Status parts={[{ icon: "warn", tone: "w", text: props.status }]} />
          ) : null)}
      </At>
      <Places outline />
    </div>
  );
}

const rise = (ms: number, wait: number, name = "st-up"): string =>
  name +
  " " +
  String(ms) +
  "ms " +
  (name === "os-ld-in" ? ev.fadeEase : ev.ease) +
  " " +
  String(wait) +
  "ms backwards";
/** The words and the buttons come from 12 px under their place, the icons from 14. */
const comes = (wait: number): string =>
  "{animation:" + rise(220, wait, "os-ld-in") + "," + rise(300, wait) + "}";

addCss(
  [
    ".st-w h1{position:absolute;left:0;bottom:0;margin:0;font-size:96px;letter-spacing:-.035em;line-height:1.04}",
    ".st-w p{margin:22px 0 0;font-weight:500;line-height:1.35;color:" + ev.text2 + "}",
    ".st-w{transition:" + move("opacity", MS.leave, ev.fadeEase) + "}",
    ".st-p>div{position:absolute;left:0;width:1728px;height:" + String(ev.card.h) + "px}",
    ".st-p i{float:left;width:" +
      String(ev.card.w) +
      "px;height:" +
      String(ev.card.h) +
      "px;margin-right:" +
      String(ev.card.gap) +
      "px;border-radius:" +
      String(ev.radius.card) +
      "px;background:" +
      ev.panel +
      "}",
    ".st-p i:last-child{margin-right:0}",
    ".st-p.o i{background:none;box-shadow:inset 0 0 0 2px rgba(255,255,255,.08)}",
    // all of the lead: it says what to do
    ".st-stuck .hm-tx h2~p{display:block}",
    "@keyframes st-up{from{transform:translateY(14px)}to{transform:none}}",
    // the arrival (classes on the frame): "arr" from the first icon on, "w" once the first app comes
    ".arr:not(.w) .hm-hero,.arr:not(.w) .os-bar{opacity:0}",
    [0, 1, 2, 3, 4, 5]
      .map(
        (i) =>
          ".arr .hm-sh .hm-card:nth-child(" +
          String(i + 1) +
          "){animation:" +
          rise(200, i * 45, "os-ld-in") +
          "," +
          rise(300, i * 45) +
          "}"
      )
      .join(""),
    ".arr .hm-sh h4{animation:" + rise(200, 0, "os-ld-in") + "}",
    ".arr .hm-all{animation:" + rise(200, 270, "os-ld-in") + "}",
    // (the places stand until the cards over them are there)
    ".arr .st-p{opacity:0;transition:opacity 1ms linear 520ms}",
    ".arr.w .st-w,.arr-l .st-w,.arr-l .st-p{opacity:0}",
    ".arr-l .st-p{transition:" + move("opacity", MS.leave, ev.fadeEase) + "}",
    ".arr.w .hm-tx" + comes(120),
    ".arr.w .hm-hero .os-acts" + comes(160),
    ".arr.w .hm-hero .hm-st{animation:" + rise(200, 200, "os-ld-in") + "}",
    ".arr.w .os-bar{animation:" + rise(200, 0, "os-ld-in") + "}",
    "@media (prefers-reduced-motion:reduce){.arr .hm-sh .hm-card:nth-child(n),.arr.w .hm-tx,.arr.w .hm-hero .os-acts{animation:os-ld-in 160ms ease-out}.arr .st-p{transition-delay:160ms}}"
  ].join("\n")
);
