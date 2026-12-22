// SPDX-License-Identifier: GPL-3.0-only
// Building blocks of the Settings panes and first run that the shared kit does not have yet
// (kit candidates: Toggle, Segmented, Stepper, Facts).

import { h, type VNode } from "preact";
import { useState } from "preact/hooks";
import { Focusable } from "../focusable";
import { addCss } from "../css";
import { addStrings } from "../i18n";
import { Icon } from "../icons";
import { Label } from "../kit";
import { ev, type as typeScale } from "../tokens";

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

/**
 * Three-way (or n-way) choice, drawn as the nav's tabs: the chosen one has the selected fill and
 * full white text, the others muted text; focus is the white plate.
 */
export function Segmented(props: {
  idPrefix: string;
  options: { value: string; label: string }[];
  value: string;
  onPick: (value: string) => void;
}): VNode {
  return (
    <div class="os-nav os-seg">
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
  return (
    <div class="os-step">
      <span class="os-label">{props.label}</span>
      <Focusable
        id={props.id + "-m"}
        group="set-pane"
        class="os-btn os-sq"
        label={props.less}
        onSelect={props.onMinus}
      >
        <span>{"−"}</span>
      </Focusable>
      <b>{props.value}</b>
      <Focusable
        id={props.id + "-p"}
        group="set-pane"
        class="os-btn os-sq"
        label={props.more}
        onSelect={props.onPlus}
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
    ".os-sw i{position:absolute;left:8px;top:8px;width:32px;height:32px;border-radius:50%;background:" +
      muted +
      "}",
    ".os-sw.on{background:" + ev.text + "}",
    ".os-sw.on i{left:48px;background:" + ev.ink + "}",
    ".os-seg .os-tab{min-width:0}",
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
