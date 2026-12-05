// SPDX-License-Identifier: GPL-3.0-only
// Building blocks of the Settings panes and first run that the shared kit does not have yet
// (kit candidates: Toggle, Segmented, Stepper, Warning, Facts, StateLine).

import { h, type ComponentChildren, type VNode } from "preact";
import { useState } from "preact/hooks";
import { Focusable } from "../focusable";
import { addCss } from "../css";
import { addStrings, t } from "../i18n";
import { Icon } from "../icons";
import { Label } from "../kit";
import { colors, ev, type as typeScale } from "../tokens";

addStrings({ "settings.unavailable": "This is not available in this version yet." });

/** Runs an optional action; `message` shows the failure or "not available". */
export function useAction(): [string, (fn: (() => Promise<unknown>) | undefined) => Promise<void>] {
  const [message, setMessage] = useState("");
  const run = (fn: (() => Promise<unknown>) | undefined): Promise<void> => {
    if (!fn) {
      setMessage(t("settings.unavailable"));
      return Promise.resolve();
    }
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

/** A value changed by two buttons (the remote has no keyboard): minus, the value, plus. */
export function Stepper(props: {
  id: string;
  label: string;
  value: string;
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
        onSelect={props.onMinus}
      >
        <span>{"−"}</span>
      </Focusable>
      <b>{props.value}</b>
      <Focusable id={props.id + "-p"} group="set-pane" class="os-btn os-sq" onSelect={props.onPlus}>
        <span>+</span>
      </Focusable>
    </div>
  );
}

/**
 * A problem as a row, not a box: the icon and the title in the attention (or error) colour, the
 * detail under the title, an optional button at the row's end.
 */
export function Warning(props: {
  tone: "warn" | "err";
  title: string;
  body: string;
  children?: ComponentChildren;
}): VNode {
  return (
    <div class={"os-warn " + props.tone}>
      <Icon name={props.tone === "err" ? "cross" : "warn"} size={36} />
      <div class="tx">
        <b>{props.title}</b>
        <span>{props.body}</span>
      </div>
      {props.children}
    </div>
  );
}

export function StateLine(props: { ok: boolean; text: string }): VNode {
  return (
    <div class={"os-stline " + (props.ok ? "ok" : "warn")}>
      <Icon name={props.ok ? "shieldok" : "warn"} size={48} />
      <span>{props.text}</span>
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

export function PaneHead(props: { title: string; lead?: string }): VNode {
  return (
    <div>
      <h2 class="os-ph">{props.title}</h2>
      {props.lead ? <p class="os-lead">{props.lead}</p> : null}
    </div>
  );
}

export function Note(props: { text: string }): VNode | null {
  return props.text ? <div class="os-note">{props.text}</div> : null;
}

// ev has no error colour yet: the one error tone is the legacy one
const muted = ev.muted;
addCss(
  [
    // a pane's own heading: the head step under the screen's title
    ".os-ph{margin:0;font-size:" +
      String(typeScale.head) +
      "px;font-weight:700;letter-spacing:-.01em;line-height:1.2}",
    ".os-lead{margin:12px 0 0;max-width:960px;font-size:" +
      String(typeScale.body) +
      "px;line-height:1.4;color:" +
      ev.text2 +
      "}",
    ".os-note{margin-top:20px;font-size:" + String(typeScale.secondary) + "px;color:" + muted + "}",
    // the plate reaches 28 px past the text on the sides and 16 px above and below; a toggle that
    // opens a group hangs its plate into the gap above, so its text sits where the gap ends
    ".os-tog{display:flex;align-items:center;padding:16px 28px;margin:0 -28px;border-radius:" +
      String(ev.radius.row) +
      "px}",
    ".os-gap>.os-tog:first-child{margin-top:-16px}",
    ".os-tog-t{flex:1;min-width:0}",
    ".os-tog-t b{display:block;font-size:" + String(typeScale.body) + "px;font-weight:600}",
    ".os-tog-t span{display:block;font-size:" +
      String(typeScale.secondary) +
      "px;color:" +
      muted +
      ";line-height:1.35;margin-top:4px}",
    ".os-sw{display:block;flex:none;margin-left:32px;width:88px;height:48px;border-radius:24px;background:" +
      ev.fill +
      ";position:relative}",
    ".os-sw i{position:absolute;left:8px;top:8px;width:32px;height:32px;border-radius:50%;background:" +
      muted +
      "}",
    ".os-sw.on{background:" + ev.text + "}",
    ".os-sw.on i{left:48px;background:" + ev.ink + "}",
    // on the focused plate the switch keeps its state readable: off a dark track, on the ink
    ".os-tog.f .os-sw{background:rgba(0,0,0,.12)}",
    ".os-tog.f .os-sw.on{background:" + ev.ink + "}",
    ".os-tog.f .os-sw.on i{background:" + ev.text + "}",
    ".os-seg .os-tab{min-width:0}",
    ".os-step{display:flex;align-items:center}",
    ".os-step .os-label{min-width:130px;padding-right:16px;white-space:nowrap}",
    ".os-step b{width:150px;text-align:center;font-size:40px;font-weight:700}",
    ".os-btn.os-sq{min-width:0;padding:0;width:78px;justify-content:center;font-size:40px}",
    ".os-warn{display:flex;align-items:center;margin-top:44px;color:" + ev.attention + "}",
    ".os-warn.err{color:" + colors.err + "}",
    ".os-warn>svg{flex:none;align-self:flex-start}",
    ".os-warn>.tx{flex:1;min-width:0;margin:0 24px}",
    ".os-warn>.tx b{display:block;font-size:" + String(typeScale.body) + "px;font-weight:600}",
    ".os-warn>.tx span{display:block;margin-top:4px;font-size:" +
      String(typeScale.secondary) +
      "px;color:" +
      ev.text2 +
      ";line-height:1.4}",
    ".os-warn>.os-btn{flex:none}",
    ".os-stline{display:flex;align-items:center;margin-top:40px;font-size:40px;font-weight:700}",
    ".os-stline>*+*{margin-left:18px}",
    ".os-stline.ok{color:" + ev.passed + "}",
    ".os-stline.warn{color:" + ev.attention + "}",
    ".os-sfacts{display:flex;margin-top:34px;border-top:2px solid " + ev.hair + "}",
    ".os-sfacts>div{flex:1;padding:16px 16px 0 0}",
    ".os-sfacts .os-label{display:block}",
    ".os-about-test{display:block;margin-top:4px;font-style:normal;font-weight:600;color:" +
      ev.attention +
      "}",
    ".os-sfacts b{display:block;font-size:" +
      String(typeScale.body) +
      "px;font-weight:600;margin-top:4px}",
    // a row of actions wraps when its labels are long (Greek, at a large text size) instead of
    // cutting them or running past the safe area; 24 px between buttons both ways
    ".os-sacts{display:flex;flex-wrap:wrap;align-items:center;margin:20px -12px 0}",
    ".os-sacts>*{flex:none;max-width:calc(100% - 24px);margin:24px 12px 0}"
  ].join("\n") + "\n"
);
