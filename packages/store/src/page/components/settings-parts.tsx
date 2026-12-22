// SPDX-License-Identifier: GPL-3.0-only
// Building blocks of the Settings panes and first run that the shared kit does not have yet
// (kit candidates: Toggle, Segmented, Stepper, Facts).

import { h, type VNode } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Focusable } from "../focusable";
import { addCss } from "../css";
import { focus } from "../focus";
import { addStrings } from "../i18n";
import { Icon } from "../icons";
import { Label } from "../kit";
import { ev, move, type as typeScale } from "../tokens";

/** Runs an action (none before the service answers); `message` shows its failure or its answer. */
export function useAction(): [string, (fn: (() => Promise<unknown>) | undefined) => Promise<void>] {
  const [message, setMessage] = useState("");
  const run = (fn: (() => Promise<unknown>) | undefined): Promise<void> => {
    if (!fn) return Promise.resolve();
    setMessage("");
    return fn().then(
      (done) => {
        if (typeof done === "string") setMessage(done);
      },
      (e: unknown) => {
        setMessage(e instanceof Error && e.message ? e.message : String(e));
      }
    );
  };
  return [message, run];
}

/** A full-width focusable row with a label, an optional line below it and a switch. */
export function Toggle(props: {
  id: string;
  label: string;
  hint?: string;
  on: boolean;
  initial?: boolean;
  onSelect: () => void;
}): VNode {
  return (
    <Focusable
      id={props.id}
      group="set-pane"
      initial={props.initial}
      onSelect={props.onSelect}
      class="os-row os-tog"
    >
      <div class="os-tog-t">
        <b>{props.label}</b>
        {props.hint ? <span>{props.hint}</span> : null}
      </div>
      <i class={"os-sw" + (props.on ? " on" : "")}>
        <i />
      </i>
    </Focusable>
  );
}

/** Both ends of a plate are round pieces of this radius. */
const ROUND = 24;

/**
 * The plates of a choice, which glide from option to option: the soft one under the chosen option,
 * the white one under the focus. A plate is two pieces as wide as the narrowest option, one at each
 * end, so that a new width is a move too and nothing is drawn again.
 */
function usePlates(prefix: string, value: string, labels: string) {
  const box = useRef<HTMLDivElement>(null);
  const at = useRef<(kind: "s" | "f", option: string | null) => void>(() => undefined);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const tabs = Array.from(el.querySelectorAll<HTMLElement>(".os-tab"));
    tabs.forEach((tab) => {
      tab.style.minWidth = "";
    });
    // (the two pieces of the widest one must meet)
    const least = Math.ceil((Math.max(...tabs.map((tab) => tab.offsetWidth)) + 2 * ROUND) / 2);
    tabs.forEach((tab) => {
      tab.style.minWidth = String(least) + "px";
    });
    const places = tabs.map((tab) => [tab.offsetLeft, tab.offsetWidth]);
    const piece = Math.min(...places.map((place) => place[1]));
    const shown = { s: false, f: false };
    at.current = (kind, option) => {
      const i = tabs.findIndex((tab) => tab.id === "f-" + prefix + String(option));
      const glides = shown[kind] && i >= 0;
      shown[kind] = i >= 0;
      if (kind === "f") el.className = "os-nav os-seg" + (glides ? " gl" : "");
      Array.from(el.querySelectorAll<HTMLElement>(".sg-" + kind)).forEach((plate, end) => {
        plate.style.opacity = i >= 0 ? "1" : "0";
        if (i < 0) return;
        const x = places[i][0] + (end === 1 ? places[i][1] - piece : 0);
        plate.style.width = String(piece) + "px";
        // (its place is counted from the left in every language)
        plate.style.left = "0";
        plate.style.right = "auto";
        // (it comes in its place; only between two options does it glide)
        plate.style.transition = glides ? "" : "none";
        plate.style.transform = "translateX(" + String(x) + "px)";
      });
    };
    const follow = (id: string | null): void => {
      at.current("f", id?.startsWith(prefix) ? id.slice(prefix.length) : null);
    };
    at.current("s", value);
    follow(focus.current());
    return focus.onChange(follow);
  }, [labels]);
  useLayoutEffect(() => {
    at.current("s", value);
  }, [value]);
  return box;
}

/**
 * Three-way (or n-way) choice in the nav's track: the chosen one has the soft plate and full white
 * text, the others muted text; focus is the white plate.
 */
export function Segmented(props: {
  idPrefix: string;
  options: { value: string; label: string }[];
  value: string;
  onPick: (value: string) => void;
}): VNode {
  const box = usePlates(props.idPrefix, props.value, props.options.map((o) => o.label).join("|"));
  return (
    <div ref={box} class="os-nav os-seg">
      <i class="sg-s" />
      <i class="sg-s" />
      <i class="sg-f" />
      <i class="sg-f" />
      {props.options.map((o) => (
        <Focusable
          key={o.value}
          id={props.idPrefix + o.value}
          group="set-pane"
          class={"os-tab" + (o.value === props.value ? " on" : "")}
          open={o.value === props.value}
          onSelect={() => {
            props.onPick(o.value);
          }}
        >
          <Label text={o.label} />
        </Focusable>
      ))}
    </div>
  );
}

addStrings({
  "quiet.earlierStart": "Earlier start",
  "quiet.laterStart": "Later start",
  "quiet.earlierEnd": "Earlier end",
  "quiet.laterEnd": "Later end"
});

/** A part of a value: a new one rolls in from the side it comes from, and the last one out. */
function Roll(props: { text: string; way: "u" | "d" }): VNode {
  const last = useRef({ text: props.text, before: "", n: 0 });
  const now = last.current;
  if (now.text !== props.text) last.current = { text: props.text, before: now.text, n: now.n + 1 };
  const { before, n } = last.current;
  return (
    <span class={"rl " + props.way}>
      <span key={n} class={n > 0 ? "in" : undefined}>
        {props.text}
      </span>
      {n > 0 ? (
        <em key={"o" + String(n)} class="out" aria-hidden="true">
          {before}
        </em>
      ) : null}
    </span>
  );
}

/**
 * A value changed by two buttons (the remote has no keyboard): minus, the value, plus. `less` and
 * `more` name the two buttons for Voice Guide.
 */
export function Stepper(props: {
  id: string;
  label: string;
  value: string;
  less: string;
  more: string;
  onMinus: () => void;
  onPlus: () => void;
}): VNode {
  const way = useRef<"u" | "d">("u");
  return (
    <div class="os-step">
      <span class="os-label">{props.label}</span>
      <Focusable
        id={props.id + "-m"}
        group="set-pane"
        class="os-btn os-sq"
        label={props.less}
        onSelect={() => {
          way.current = "d";
          props.onMinus();
        }}
      >
        <span>{"−"}</span>
      </Focusable>
      <b dir="ltr">
        {props.value
          .split(":")
          .map((part, i) => [i > 0 ? ":" : null, <Roll key={i} text={part} way={way.current} />])}
      </b>
      <Focusable
        id={props.id + "-p"}
        group="set-pane"
        class="os-btn os-sq"
        label={props.more}
        onSelect={() => {
          way.current = "u";
          props.onPlus();
        }}
      >
        <span>+</span>
      </Focusable>
    </div>
  );
}

export function Facts(props: { rows: { label: string; value: string }[] }): VNode {
  return (
    <div class="os-sfacts">
      {props.rows.map((r) => (
        <div key={r.label}>
          <span class="os-label">{r.label}</span>
          <b>{r.value}</b>
        </div>
      ))}
    </div>
  );
}

/** A page's first line, in the size of a title: its answer. `warn`: it needs the person. */
export function PaneHead(props: { title: string; lead?: string; warn?: boolean }): VNode {
  return (
    <div>
      <h2 class={"os-ph" + (props.warn ? " warn" : "")}>
        {props.warn ? <Icon name="warn" size={60} /> : null}
        <span>{props.title}</span>
      </h2>
      {props.lead ? <p class="os-lead">{props.lead}</p> : null}
    </div>
  );
}

export function Note(props: { text: string }): VNode | null {
  return props.text ? <div class="os-note">{props.text}</div> : null;
}

const muted = ev.muted;
const small = "font-size:" + String(typeScale.secondary) + "px";
addCss(
  [
    ".os-ph{display:flex;margin:0;font-size:" +
      String(typeScale.title) +
      "px;font-weight:700;letter-spacing:-.03em;line-height:1.1}",
    ".os-ph.warn{color:" + ev.attention + "}",
    ".os-ph>svg{flex:none;margin-top:4px;margin-right:20px}",
    ".os-ph>span{min-width:0}",
    ".os-lead{margin:14px 0 0;max-width:1100px;line-height:1.4;color:" + ev.text2 + "}",
    ".os-note{margin-top:20px;" + small + ";color:" + muted + "}",
    // the plate reaches 28 px past the text on the sides and 16 px above and below
    ".os-tog{display:flex;align-items:center;padding:16px 28px;margin:24px -28px 0;border-radius:" +
      String(ev.radius.row) +
      "px}",
    ".os-tog-t{flex:1;min-width:0}",
    ".os-tog-t b{display:block;font-weight:600}",
    ".os-tog-t span{display:block;" + small + ";color:" + muted + ";line-height:1.35}",
    ".os-sw{flex:none;margin-left:32px;width:88px;height:48px;border-radius:24px;background:" +
      ev.fill +
      ";position:relative}",
    // on: the white fill comes over the soft one as the knob slides across and turns dark
    ".os-sw:before,.os-sw i:after{content:'';position:absolute;left:0;top:0;right:0;bottom:0;border-radius:24px;opacity:0;background:" +
      ev.text +
      ";transition:" +
      move("opacity", 200, ev.fadeEase) +
      "}",
    ".os-sw i{position:absolute;left:8px;top:8px;width:32px;height:32px;border-radius:50%;background:" +
      muted +
      ";transition:" +
      move("transform", ev.ms.focus) +
      "}",
    ".os-sw i:after{background:" + ev.ink + "}",
    ".os-sw.on i{transform:translateX(40px)}html[dir=rtl] .os-sw.on i{transform:translateX(-40px)}",
    ".os-sw.on:before,.os-sw.on i:after{opacity:1}",
    // the plates of a choice (usePlates) in place of the nav's marks
    ".os-seg .os-tab{justify-content:center}.os-seg .os-tab:before,.os-seg .os-tab:after{display:none}",
    ".os-seg>i{position:absolute;left:0;top:12px;height:48px;border-radius:" +
      String(ROUND) +
      "px;opacity:0;will-change:transform;transition:" +
      move("transform", 280) +
      "}",
    // (opaque: its two pieces lie over each other)
    ".sg-s{background:#444341}.sg-f{background:" + ev.text + "}",
    // the words change as the plate has come under them
    ".os-seg.gl .os-tab{transition:color 0s 60ms}",
    ".rl{position:relative;display:inline-block}.rl>span{display:inline-block}",
    ".rl>.out{position:absolute;left:0;top:0;font-style:normal;animation:rl-out 160ms " +
      ev.fadeEase +
      " both}",
    ".rl>.in{animation:rl-in 220ms " + ev.fadeEase + " both,rl-u 320ms " + ev.ease + " both}",
    ".rl.d>.in{animation-name:rl-in,rl-d}.rl.d>.out{animation-name:rl-out-d}",
    "@keyframes rl-in{from{opacity:0}to{opacity:1}}",
    "@keyframes rl-u{from{transform:translateY(34px)}to{transform:none}}",
    "@keyframes rl-d{from{transform:translateY(-34px)}to{transform:none}}",
    "@keyframes rl-out{from{opacity:1;transform:none}to{opacity:0;transform:translateY(-34px)}}",
    "@keyframes rl-out-d{from{opacity:1;transform:none}to{opacity:0;transform:translateY(34px)}}",
    "@media (prefers-reduced-motion:reduce){.os-sw *,.os-sw:before,.os-seg>i{transition-duration:0s}.rl>.in{animation:rl-in 160ms both}.rl>.out{display:none}}",
    // a value and its two buttons: the value is the large thing
    ".os-step{display:flex;align-items:center;padding-top:16px}",
    ".os-step .os-label{width:150px;padding-right:16px;font-weight:400}",
    ".os-step b{width:260px;text-align:center;font-size:" +
      String(typeScale.title) +
      "px;letter-spacing:-.03em;line-height:78px;padding-top:6px}",
    ".os-btn.os-sq{min-width:0;padding:0;width:78px;font-size:36px}",
    ".os-sfacts{display:flex;margin-top:32px;padding-top:18px;border-top:2px solid " +
      ev.hair +
      "}",
    ".os-sfacts>div{margin-right:72px}",
    ".os-sfacts .os-label{display:block;font-weight:400}",
    ".os-sfacts b{display:block;font-weight:600;margin-top:4px}",
    // a row of actions wraps when its labels are long (Greek, at a large text size) instead of
    // cutting them or running past the safe area; 24 px between buttons both ways
    ".os-sacts{display:flex;flex-wrap:wrap;align-items:center;margin:20px -12px 0}",
    ".os-sacts>*{flex:none;max-width:calc(100% - 24px);margin:24px 12px 0}"
  ].join("\n") + "\n"
);
