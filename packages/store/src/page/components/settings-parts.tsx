// Building blocks of the Settings panes and first run that the shared kit does not have yet
// (kit candidates: Toggle, Segmented, Stepper, Callout, FactRow, StateLine, Glyph).
// Written for TizenShelf (GPL-3.0).

import { h, type ComponentChildren, type VNode } from "preact";
import { useState } from "preact/hooks";
import { Focusable } from "../focusable";
import { addCss } from "../css";
import { addStrings, t } from "../i18n";
import { Icon } from "../icons";
import { Label } from "../kit";
import { colors, radius } from "../tokens";

addStrings({ "settings.unavailable": "This is not available in this version yet." });

/** Line icons the sprite lacks, drawn with the same stroke as the sprite. */
const GLYPHS: Record<string, string> = {
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
  code: '<path d="m8.5 7-5 5 5 5M15.5 7l5 5-5 5"/>'
};
export function Glyph(props: { name: "eye" | "code" }): VNode {
  return (
    <svg
      class="os-ic"
      width={30}
      height={30}
      viewBox="0 0 24 24"
      dangerouslySetInnerHTML={{ __html: GLYPHS[props.name] }}
    />
  );
}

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

/** Three-way (or n-way) choice as buttons; the chosen one is the white plate. */
export function Segmented(props: {
  idPrefix: string;
  options: { value: string; label: string }[];
  value: string;
  onPick: (value: string) => void;
}): VNode {
  return (
    <div class="os-seg">
      {props.options.map((o) => (
        <Focusable
          key={o.value}
          id={props.idPrefix + o.value}
          group="set-pane"
          class={"os-btn" + (o.value === props.value ? " pri" : "")}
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

/** A notice on a plate: icon, headline, body, optional button on the right. */
export function Callout(props: {
  tone: "warn" | "err" | "info";
  title: string;
  body: string;
  children?: ComponentChildren;
}): VNode {
  return (
    <div class={"os-callout " + props.tone}>
      <Icon
        name={props.tone === "info" ? "info" : props.tone === "err" ? "cross" : "warn"}
        size={36}
      />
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

const c = colors;
addCss(
  [
    ".os-ph{margin:0;font-size:48px;font-weight:800;letter-spacing:-.02em;line-height:1.1}",
    ".os-lead{margin:14px 0 0;max-width:900px;font-size:28px;line-height:1.4;color:" +
      c.text2 +
      "}",
    ".os-note{margin-top:20px;font-size:24px;color:" + c.muted + "}",
    ".os-tog{display:flex;align-items:center;min-height:104px;padding:12px 28px;margin:0 -28px;border-radius:" +
      String(radius.m) +
      "px}",
    ".os-tog-t{flex:1;min-width:0}",
    ".os-tog-t b{display:block;font-size:30px;font-weight:700}",
    ".os-tog-t span{display:block;font-size:24px;color:" +
      c.text2 +
      ";line-height:1.35;margin-top:4px}",
    ".os-sw{display:block;flex:none;margin-left:32px;width:88px;height:48px;border-radius:24px;background:" +
      c.overlay +
      ";box-shadow:inset 0 0 0 3px " +
      c.muted +
      ";position:relative}",
    ".os-sw i{position:absolute;left:8px;top:8px;width:32px;height:32px;border-radius:50%;background:" +
      c.muted +
      "}",
    ".os-sw.on{background:" + c.text + ";box-shadow:none}",
    ".os-sw.on i{left:48px;background:" + c.onPlate + "}",
    ".os-seg{display:flex}",
    ".os-seg>.os-btn{flex:0 1 auto}",
    ".os-seg>*+*{margin-left:18px}",
    ".os-step{display:flex;align-items:center;font-size:30px}",
    ".os-step .os-label{min-width:130px;padding-right:16px;font-size:26px;white-space:nowrap}",
    ".os-step b{width:150px;text-align:center;font-size:40px;font-weight:800}",
    ".os-btn.os-sq{padding:0;width:76px;justify-content:center;font-size:40px}",
    ".os-callout{display:flex;align-items:center;padding:24px 28px;margin:44px -28px 0;border-radius:" +
      String(radius.l) +
      "px;background:" +
      c.warnPlate +
      ";color:" +
      c.warn +
      "}",
    ".os-callout.err{background:" + c.errPlate + ";color:" + c.err + "}",
    // a fact, not a problem: the raised step with a muted icon
    ".os-callout.info{background:" + c.raised + ";color:" + c.muted + "}",
    ".os-callout>.tx{flex:1;min-width:0;margin:0 24px}",
    ".os-callout>.tx b{display:block;font-size:28px;color:" + c.text + "}",
    ".os-callout>.tx span{display:block;font-size:24px;color:" + c.text2 + ";line-height:1.4}",
    ".os-stline{display:flex;align-items:center;margin-top:40px;font-size:40px;font-weight:800}",
    ".os-stline>*+*{margin-left:18px}",
    ".os-stline.ok{color:" + c.ok + "}",
    ".os-stline.warn{color:" + c.warn + "}",
    ".os-sfacts{display:flex;margin-top:34px;border-top:2px solid " + c.overlay + "}",
    ".os-sfacts>div{flex:1;padding:16px 16px 0 0}",
    ".os-sfacts .os-label{display:block}",
    ".os-sfacts b{display:block;font-size:30px;font-weight:700;margin-top:2px}",
    ".os-sacts{display:flex;align-items:center;margin-top:44px}",
    ".os-sacts>*+*{margin-left:18px}"
  ].join("\n") + "\n"
);
