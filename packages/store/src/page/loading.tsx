// SPDX-License-Identifier: GPL-3.0-only
// Loading states: one way for every screen to wait on the service.
//
//   useLoad(fetch)  runs a read on mount and on reload(): its value, whether it failed, is busy, is slow
//   useShown(busy)  when an indicator may show: never in the first 200 ms (a fast answer is not a
//                   flash), then for at least 600 ms (no blink), then 240 ms of crossfade
//   Loading         the skeleton while shown, then the content fading in over it
//   RunLine         the indicator when the layout is not known: a hairline track with a light
//                   segment running along it
//   Bone            a skeleton block, one surface step above what it sits on
//
// While the skeleton waits out its first 200 ms it is laid out but invisible, so the content and
// the buttons below it stay where they will be. Skeletons hold no focusable item: focus stays on
// what it was on (the pane's own buttons), and nothing moves under it when the content arrives.
// Only opacity and transform move; with reduced motion asked for, the car stops and pulses in place.

/* eslint-disable @typescript-eslint/restrict-plus-operands -- px sizes join into CSS text */
import { h, type ComponentChildren, type VNode } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { addCss } from "./css";
import { ev } from "./tokens";

/** Before an indicator shows. */
export const WAIT_MS = 200;
/** An indicator, once shown, stays at least this long. */
const MIN_MS = 600;
/** The crossfade from the skeleton to the content. */
const FADE_MS = 240;
/** A read still running after this long is called slow ("taking longer than usual"). */
export const SLOW_MS = 12000;

/** The loading CSS, shared by the TV page and the phone page (both draw the same bones and line). */
export const loadingCss = [
  // the track lays out left to right in every language (no left/right for the page's mirroring to
  // swap); right to left, the whole track flips so the car runs from the right
  ".os-run{position:relative;display:block;flex:none;overflow:hidden;direction:ltr;height:6px;border-radius:3px;background:" +
    ev.hair +
    "}",
  // The light is part of a strip that always covers the track. As a box of its own that came in from
  // outside, it was not to be seen on a TV (Tizen 9) for the first second of each 1.5 s.
  ".os-run>i{position:absolute;left:0;top:0;width:230%;height:100%;will-change:transform;background:linear-gradient(90deg,transparent 43.4%,rgba(245,245,247,1) 44.4%,rgba(245,245,247,1) 55.6%,transparent 56.6%);animation:os-run 1.5s cubic-bezier(.45,0,.55,1) infinite}",
  "html[dir=rtl] .os-run{transform:scaleX(-1)}",
  ".os-bone{display:block;border-radius:" + ev.radius.button + "px;background:" + ev.panel + "}",
  // on a panel, the next step up
  ".os-bone.o{background:" + ev.fill + "}",
  ".os-bone.r{border-radius:50%}",
  ".os-ld-x{position:relative}",
  ".os-ld{animation:os-ld-in " + WAIT_MS + "ms ease-out both}",
  ".os-ld .os-bone{animation:os-ld-pulse 1.6s ease-in-out infinite}",
  ".os-ld.wait{visibility:hidden;animation:none}",
  ".os-ld.out{position:absolute;left:0;top:0;right:0;animation:os-ld-out " +
    FADE_MS +
    "ms ease-in both}",
  // (not held at its end: a held opacity stands over any later fade of the same thing)
  ".os-ld-in{animation:os-ld-in " + FADE_MS + "ms ease-out backwards}",
  "@keyframes os-run{0%{transform:translateX(-56.6%)}100%{transform:translateX(0)}}",
  "@keyframes os-ld-in{0%{opacity:0}100%{opacity:1}}",
  "@keyframes os-ld-out{0%{opacity:1}100%{opacity:0}}",
  "@keyframes os-ld-pulse{0%,100%{opacity:1}50%{opacity:.55}}",
  "@media (prefers-reduced-motion:reduce){.os-run>i{transform:translateX(-28.3%);animation-name:os-ld-pulse}" +
    ".os-ld .os-bone{animation:none}}"
].join("\n");
addCss(loadingCss);

export type Shown = "hidden" | "shown" | "leaving";

/** Whether an indicator for `busy` shows now (see the top of the file for the timing). */
export function useShown(busy: boolean): Shown {
  const [shown, setShown] = useState<Shown>("hidden");
  const since = useRef(0);
  // (as drawn last: the timer below can fire after the answer came and before this effect is
  // cleaned up, and must not show a skeleton over content already there)
  const still = useRef(busy);
  still.current = busy;
  useEffect(() => {
    const show = (): void => {
      since.current = performance.now();
      setShown("shown");
    };
    if (busy && shown === "leaving") show();
    const wait =
      busy && shown === "hidden"
        ? WAIT_MS
        : !busy && shown === "shown"
          ? Math.max(0, MIN_MS - (performance.now() - since.current))
          : !busy && shown === "leaving"
            ? FADE_MS
            : -1;
    if (wait < 0) return;
    const timer = setTimeout(() => {
      if (shown === "hidden") {
        if (still.current) show();
      } else setShown(shown === "shown" ? "leaving" : "hidden");
    }, wait);
    return () => {
      clearTimeout(timer);
    };
  }, [busy, shown]);
  return shown;
}

/** The skeleton while loading (after the wait), then the children fading in as it fades out. */
export function Loading(props: {
  busy: boolean;
  skeleton: VNode;
  children?: ComponentChildren;
}): VNode {
  const shown = useShown(props.busy);
  const content = !props.busy && shown !== "shown";
  const skeleton = props.busy || shown !== "hidden";
  const state = props.busy && shown === "hidden" ? " wait" : shown === "leaving" ? " out" : "";
  return (
    <div class="os-ld-x">
      {content ? (
        <div key="c" class={shown === "leaving" ? "os-ld-in" : undefined}>
          {props.children}
        </div>
      ) : null}
      {skeleton ? (
        <div key="s" class={"os-ld" + state} aria-hidden="true">
          {props.skeleton}
        </div>
      ) : null}
    </div>
  );
}

/** The indeterminate indicator: `width` (px or a share) of track with the car running along it. */
export function RunLine(props: { width: number | string; class?: string }): VNode {
  return (
    <span class={"os-run" + (props.class ? " " + props.class : "")} style={{ width: props.width }}>
      <i />
    </span>
  );
}

/** A skeleton block: `w` x `h` px (or a share like "60%"); `on` "raised" when it sits on a panel. */
export function Bone(props: {
  w: number | string;
  h: number;
  on?: "raised";
  round?: boolean;
  class?: string;
}): VNode {
  const cls =
    "os-bone" +
    (props.on ? " o" : "") +
    (props.round ? " r" : "") +
    (props.class ? " " + props.class : "");
  return <i class={cls} style={{ width: props.w, height: props.h }} />;
}

export interface Load<T> {
  /** The last value read (kept while a reload runs), undefined until the first one arrives. */
  value: T | undefined;
  /** The last read failed. */
  failed: boolean;
  /** A read is running (or there is nothing to read with yet). */
  busy: boolean;
  /** The running read has taken longer than SLOW_MS. */
  slow: boolean;
  reload(): void;
}

/**
 * Runs `fetch` now (unless an `initial` value is given) and on reload(); a reply to an older read
 * is dropped. Without `fetch` (no service yet) and no value it stays busy, which shows as loading
 * and then as slow, never as empty.
 */
export function useLoad<T>(fetch: (() => Promise<T>) | null, initial?: T): Load<T> {
  const [value, setValue] = useState<T | undefined>(initial);
  const [failed, setFailed] = useState(false);
  const [running, setRunning] = useState(0);
  const [slow, setSlow] = useState(false);
  const seq = useRef(0);
  const start = (): void => {
    const mine = (seq.current += 1);
    if (!fetch) return;
    setRunning(mine);
    setSlow(false);
    fetch().then(
      (v) => {
        if (mine !== seq.current) return;
        setValue(v);
        setFailed(false);
        setRunning(0);
      },
      () => {
        if (mine !== seq.current) return;
        setFailed(true);
        setRunning(0);
      }
    );
  };
  useEffect(() => {
    if (initial === undefined) start();
  }, [fetch]);
  const busy = running !== 0 || (!fetch && value === undefined);
  useEffect(() => {
    if (!busy) return;
    const timer = setTimeout(() => {
      setSlow(true);
    }, SLOW_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [busy, running]);
  return { value: value, failed: failed, busy: busy, slow: busy && slow, reload: start };
}
