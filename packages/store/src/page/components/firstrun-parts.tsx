// First-run building blocks: the progress bars and a module row with a tick box.
// Written for TizenShelf (GPL-3.0).

import { h, type VNode } from "preact";
// the row look (ma-row) and the install line ("Installing, n %") are My apps' own
import "../board-row";
import { addCss } from "../css";
import { Focusable } from "../focusable";
import { addStrings, t } from "../i18n";
import { Icon } from "../icons";
import { AppIcon } from "../kit";
import { ev, spanW, type as typeScale } from "../tokens";
import type { TizenbrewModule } from "./settings-extras";

addStrings({
  "firstrun.kind.site": "Site mod, packed as an app",
  "firstrun.kind.app": "App module, packed as an app",
  "firstrun.kind.service": "Service module",
  "firstrun.devtools": "Starts with DevTools open on your network",
  "firstrun.unreviewed": "Not in the catalog, so not reviewed",
  "firstrun.autolaunch": "opens on start"
});

/** How far setup is: one short bar per step, the current one white, the ones done dimmer. They
 * sit on the step's title, which names the step, so the bars carry no words. */
export function Progress(props: { count: number; current: number }): VNode {
  const bars: VNode[] = [];
  for (let i = 0; i < props.count; i += 1)
    bars.push(
      <i key={i} class={i < props.current ? "d" : i === props.current ? "n" : undefined} />
    );
  return <div class="os-prog">{bars}</div>;
}

/** The tick box: a ring when off, a white plate with a dark tick when on. */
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
      class="ma-row os-mr"
    >
      <CheckBox on={props.ticked} />
      <AppIcon id={m.id} name={m.name} size={80} />
      {/* a long name or source ends in an ellipsis; the source is a package path, not prose */}
      <div class="nm" data-trunc="1">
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
        {!m.reviewed ? <em>{t("firstrun.unreviewed")}</em> : null}
      </div>
    </Focusable>
  );
}

addCss(
  [
    ".os-prog{display:flex;flex:none}",
    ".os-prog i{display:block;width:40px;height:6px;border-radius:3px;background:" + ev.hair + "}",
    ".os-prog i+i{margin-left:10px}",
    "html[dir=rtl] .os-prog i+i{margin-left:0;margin-right:10px}",
    ".os-prog i.d{background:" + ev.muted + "}",
    ".os-prog i.n{background:" + ev.text + "}",
    ".os-box{display:flex;flex:none;width:40px;height:40px;border-radius:12px;box-shadow:inset 0 0 0 3px " +
      ev.muted +
      ";align-items:center;justify-content:center}",
    ".os-box.on{background:" + ev.text + ";box-shadow:none;color:" + ev.ink + "}",
    // on the focused row's white plate the box turns dark
    ".ma-row.f .os-box{box-shadow:inset 0 0 0 3px rgba(0,0,0,.5)}",
    ".ma-row.f .os-box.on{background:" + ev.ink + ";box-shadow:none;color:" + ev.text + "}",
    ".ma-row.f .be em.warn{color:#a35a00}",
    // a row as in My apps (ma-row: the light fill and the lift on focus); here the box, the icon,
    // the name and its source, then what it becomes
    ".os-mr{display:flex;align-items:center}",
    ".os-mr>*+*{margin-left:28px}",
    "html[dir=rtl] .os-mr>*+*{margin-left:0;margin-right:28px}",
    ".os-mr .nm{flex:1;min-width:0}",
    ".os-mr .nm b{display:block;font-size:" +
      String(typeScale.head) +
      "px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
    ".os-mr .nm span{display:block;margin-top:4px;font-size:" +
      String(typeScale.secondary) +
      "px;color:" +
      ev.muted +
      ";white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
    ".os-mr .be{width:" +
      String(spanW(4)) +
      "px;flex:none;font-size:" +
      String(typeScale.secondary) +
      "px;color:" +
      ev.text2 +
      ";line-height:1.35}",
    ".os-mr .be em{display:flex;align-items:center;font-style:normal;color:" + ev.muted + "}",
    ".os-mr .be em svg{margin-right:8px;flex:none}",
    "html[dir=rtl] .os-mr .be em svg{margin-right:0;margin-left:8px}",
    ".os-mr .be em.warn{color:" + ev.attention + "}"
  ].join("\n") + "\n"
);
