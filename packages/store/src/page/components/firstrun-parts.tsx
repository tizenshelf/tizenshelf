// First-run building blocks: the metro-line step bar and a module row with a tick box.
// Kit candidates: Steps (also useful for the app page's checks line), CheckBox.
// Written for TizenShelf (GPL-3.0).

import { h, type VNode } from "preact";
import { addCss } from "../css";
import { Focusable } from "../focusable";
import { addStrings, t } from "../i18n";
import { Icon } from "../icons";
import { AppIcon } from "../kit";
import { colors, radius, spanW } from "../tokens";
import type { TizenbrewModule } from "./settings-extras";

addStrings({
  "firstrun.kind.site": "Site mod, packed as an app",
  "firstrun.kind.app": "App module, packed as an app",
  "firstrun.kind.service": "Service module",
  "firstrun.devtools": "Starts with DevTools open on your network",
  "firstrun.unreviewed": "Not in the catalog, so not reviewed",
  "firstrun.autolaunch": "opens on start"
});

/** A metro line: done stops green, the current stop yellow, the rest on the overlay colour. */
export function Steps(props: { labels: string[]; current: number }): VNode {
  const n = props.labels.length;
  return (
    <div class="os-steps" style={{ width: spanW(8) }}>
      <div class="os-steps-t" />
      <div class="os-steps-d" style={{ width: String((props.current * 100) / n) + "%" }} />
      {props.labels.map((label, i) => (
        <div
          key={label}
          class={"os-st1" + (i < props.current ? " done" : i === props.current ? " now" : "")}
        >
          <i />
          <b>{label}</b>
        </div>
      ))}
    </div>
  );
}

/** The tick box: a white plate with a navy tick, never yellow (yellow is only focus). */
export function CheckBox(props: { on: boolean }): VNode {
  return (
    <span class={"os-box" + (props.on ? " on" : "")}>
      {props.on ? <Icon name="check" size={30} /> : null}
    </span>
  );
}

export function ModuleRow(props: {
  module: TizenbrewModule;
  ticked: boolean;
  initial?: boolean;
  onToggle: () => void;
}): VNode {
  const m = props.module;
  return (
    <Focusable
      id={"fr-mod-" + m.id}
      group="fr-mods"
      initial={props.initial}
      onSelect={props.onToggle}
      class="os-row os-mr"
    >
      <CheckBox on={props.ticked} />
      <AppIcon id={m.id} name={m.name} size={72} />
      <div class="nm">
        <b>{m.name}</b>
        <span>{m.source + (m.autolaunch ? ", " + t("firstrun.autolaunch") : "")}</span>
      </div>
      <div class="be">
        {t("firstrun.kind." + m.kind)}
        {m.devtools ? (
          <em class="warn">
            <Icon name="warn" size={22} />
            {t("firstrun.devtools")}
          </em>
        ) : null}
        {!m.reviewed ? <em class="mu">{t("firstrun.unreviewed")}</em> : null}
      </div>
    </Focusable>
  );
}

const c = colors;
addCss(
  [
    ".os-steps{position:relative;display:flex}",
    ".os-steps-t{position:absolute;left:14px;right:14px;top:12px;height:6px;border-radius:3px;background:" +
      c.overlay +
      "}",
    ".os-steps-d{position:absolute;left:14px;top:12px;height:6px;border-radius:3px;background:" +
      c.ok +
      "}",
    ".os-st1{flex:1;position:relative}",
    ".os-st1 i{display:block;width:30px;height:30px;border-radius:50%;background:" +
      c.ground +
      ";border:6px solid " +
      c.overlay +
      ";position:relative}",
    ".os-st1.done i{border-color:" + c.ok + "}",
    ".os-st1.now i{border-color:" + c.focus + ";background:" + c.focus + "}",
    ".os-st1 b{display:block;font-size:22px;margin-top:10px;color:" + c.muted + "}",
    ".os-st1.now b{color:" + c.text + "}",
    ".os-box{display:flex;flex:none;width:44px;height:44px;border-radius:12px;border:4px solid " +
      c.muted +
      ";align-items:center;justify-content:center}",
    ".os-box.on{background:" + c.text + ";border-color:" + c.text + ";color:" + c.onPlate + "}",
    ".os-mr{display:flex;align-items:center;min-height:104px;padding:0 28px;margin:0 -28px;border-radius:" +
      String(radius.m) +
      "px}",
    ".os-mr>*+*{margin-left:24px}",
    ".os-mr .nm{flex:1;min-width:0}",
    ".os-mr .nm b{display:block;font-size:31px;font-weight:800}",
    ".os-mr .nm span{display:block;font-size:22px;color:" + c.muted + "}",
    ".os-mr .be{width:560px;flex:none;font-size:24px;color:" + c.text2 + ";line-height:1.35}",
    ".os-mr .be em{display:flex;align-items:center;font-style:normal;font-size:22px}",
    ".os-mr .be em svg{margin-right:8px;flex:none}",
    ".os-mr .be em.warn{color:" + c.warn + "}",
    ".os-mr .be em.mu{color:" + c.muted + "}"
  ].join("\n") + "\n"
);
