// SPDX-License-Identifier: GPL-3.0-only
// Settings: the list on the left, the pane of the highlighted entry on the right (round 4).
// The list is words only: no glyph per row.
// The pane follows focus, so moving down the list shows each pane; Right enters it.

import { h, type VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import type { StoreState } from "../../api";
import { addCss } from "../../css";
import { focus } from "../../focus";
import { Focusable } from "../../focusable";
import { addStrings, t } from "../../i18n";
import { Icon } from "../../icons";
import { At, Label, Panel } from "../../kit";
import { ScrollArea } from "../../scroll";
import { registerScreen } from "../../router";
import { useStore } from "../../state";
import { FRAME, TOP, colors, colX, ev, spanW, type as typeScale } from "../../tokens";
import { AboutPane } from "./about";
import { CertificatePane } from "./certificate";
import { DeveloperPane } from "./developer";
import { HealthPane } from "./health";
import { LanguagePane, languageName } from "./language";
import { UnreviewedPane } from "./unreviewed";
import { UpdatesPane } from "./updates";

addStrings({
  "settings.title": "Settings",
  "settings.hidden": "Hidden",
  "settings.shown": "Shown",
  "settings.health.toFix": "{n} to fix",
  "settings.dev": "For developers",
  "settings.about": "About TizenShelf"
});

const PANES = ["updates", "cert", "health", "language", "unreviewed", "dev", "about"] as const;
type PaneId = (typeof PANES)[number];
const TITLES: Record<PaneId, string> = {
  updates: "settings.updates",
  cert: "settings.cert",
  health: "settings.health",
  language: "settings.language",
  unreviewed: "settings.unreviewed",
  dev: "settings.dev",
  about: "settings.about"
};

function Value(props: { id: PaneId; state: StoreState }): VNode | null {
  const s = props.state;
  if (props.id === "health" && s.health && s.health.problems > 0) {
    return (
      <em class="warn">
        <Icon name="warn" size={24} />
        <Label text={t("settings.health.toFix", { n: s.health.problems })} />
      </em>
    );
  }
  if (props.id === "language") {
    return (
      <em>
        <Label text={languageName(s.settings.language)} />
      </em>
    );
  }
  if (props.id === "unreviewed") {
    return (
      <em>
        <Label text={t(s.settings.unreviewed ? "settings.shown" : "settings.hidden")} />
      </em>
    );
  }
  return null;
}

export function SettingsScreen(props: { pane?: PaneId }): VNode | null {
  const store = useStore();
  const [pane, setPane] = useState<PaneId>(props.pane ?? "updates");
  useEffect(
    () =>
      focus.onChange((id) => {
        if (id?.startsWith("set-li-") === true) setPane(id.slice(7) as PaneId);
      }),
    []
  );
  const state = store.state;
  if (!state) return null;
  return (
    <div>
      <At x={colX(0)} y={TOP} grid>
        <h1 class="os-st">{t("settings.title")}</h1>
      </At>
      <Panel
        x={colX(0) - 24}
        y={BODY}
        w={spanW(3) + 48}
        style={{ padding: "12px 0", borderRadius: ev.radius.panel }}
      >
        {PANES.map((id) => (
          <Focusable
            key={id}
            id={"set-li-" + id}
            group="set-list"
            initial={id === (props.pane ?? "updates")}
            class={"os-row os-li" + (pane === id ? " on" : "")}
            onSelect={() => {
              focus.restore("set-pane");
            }}
          >
            <div class="os-li-t">
              <Label text={t(TITLES[id])} />
              <Value id={id} state={state} />
            </div>
          </Focusable>
        ))}
      </Panel>
      <At x={colX(4)} y={BODY} w={spanW(8)} grid>
        <ScrollArea key={pane} max={FRAME.h - FRAME.safeY - BODY} bleed={40}>
          <div class="os-pane">
            {pane === "updates" ? <UpdatesPane state={state} api={store.api} /> : null}
            {pane === "cert" ? <CertificatePane state={state} /> : null}
            {pane === "health" ? <HealthPane api={store.api} /> : null}
            {pane === "language" ? <LanguagePane state={state} api={store.api} /> : null}
            {pane === "unreviewed" ? <UnreviewedPane state={state} api={store.api} /> : null}
            {pane === "dev" ? <DeveloperPane state={state} api={store.api} /> : null}
            {pane === "about" ? <AboutPane state={state} /> : null}
          </div>
        </ScrollArea>
      </At>
    </div>
  );
}

/** Where the list and the pane start, under the title. */
const BODY = TOP + 104;

registerScreen({
  name: "settings",
  parent: "home",
  rail: "settings",
  render: function (params) {
    return <SettingsScreen pane={params.pane as PaneId | undefined} />;
  }
});

const muted = ev.muted;
addCss(
  [
    // the screen title's one recipe (My apps and Search set theirs the same way)
    ".os-st{margin:0;font-size:" +
      String(typeScale.title) +
      "px;font-weight:700;letter-spacing:-.03em;line-height:1.1;white-space:nowrap}",
    // a row is one line: the label, then the value at the end; the label gives way first
    ".os-li{display:flex;align-items:center;height:80px;padding:0 24px;border-radius:" +
      String(ev.radius.row) +
      "px;font-size:" +
      String(typeScale.body) +
      "px;font-weight:600;color:" +
      muted +
      "}",
    ".os-li-t{flex:1;min-width:0;display:flex;align-items:center}",
    ".os-li-t>.os-mq{flex:1;min-width:0}",
    ".os-li.on{color:" + ev.text + ";background:" + ev.sel + "}",
    // focus outranks the selected pane's fill: the white plate, as everywhere
    ".os-li.f{color:" + ev.ink + ";background:" + ev.text + "}",
    ".os-li em{display:flex;flex:none;align-items:center;max-width:50%;padding-left:20px;font-style:normal;font-size:" +
      String(typeScale.secondary) +
      "px;font-weight:600;color:" +
      muted +
      "}",
    ".os-li em>.os-mq{min-width:0}",
    ".os-li em svg{flex:none;margin-right:8px}",
    ".os-li em.warn{color:" + ev.attention + "}",
    ".os-pane .os-label{font-size:" + String(typeScale.secondary) + "px;color:" + muted + "}",
    ".os-gap{margin-top:40px}",
    // a pane with nothing to press is focused as a whole (About): the row's light fill, inset
    ".os-pane-f{margin:-16px -28px 0;padding:16px 28px 24px;border-radius:" +
      String(ev.radius.panel) +
      "px}",
    ".os-pane-f.f{background:" + ev.panel + "}",
    ".os-gap>.os-label{display:block;margin-bottom:16px}",
    ".os-gap .os-step+.os-step{margin-top:16px}",
    // four languages a row, two grid columns each: 268 px and the 24 px gutter (the row's last
    // gutter hangs past the pane's edge)
    ".os-langs{display:flex;flex-wrap:wrap;margin:32px -24px 0 0}",
    ".os-btn.os-lang{width:" +
      String(spanW(2)) +
      "px;min-width:0;height:auto;min-height:78px;margin:0 24px 24px 0;padding:8px 24px;font-size:26px}",
    // a long name (Português (Brasil), Automàtic at a large text size) takes two lines rather than
    // an ellipsis, and the button grows to hold them
    ".os-lang .os-mq{white-space:normal;line-height:1.1;text-align:center}",
    ".os-lang>svg{flex:none}",
    // "Automatic (TV language)" is longer than a language's own name: it takes two cells
    ".os-btn.os-lang.auto{width:" + String(spanW(4)) + "px}",
    ".os-sum{margin-top:12px;font-size:" + String(typeScale.secondary) + "px;color:" + muted + "}",
    // the summary line while a check runs (the run line, then "Checking…") or after it failed
    ".os-sum.run,.os-sum.err{display:flex;align-items:center;min-height:34px}",
    ".os-sum>*+*{margin-left:18px}",
    ".os-sum.err{color:" + colors.err + "}",
    // the checks: icon, the name over its detail, the fix at the row's end; ruled, no plates
    ".os-hc{margin-top:24px}",
    ".os-hr{display:flex;align-items:center;min-height:84px;padding:14px 0;border-top:2px solid " +
      ev.hair +
      "}",
    ".os-hr:first-child{border-top:0}",
    ".os-hr>.tx{flex:1;min-width:0;margin:0 24px}",
    ".os-hr b{display:block;font-size:" + String(typeScale.body) + "px;font-weight:600}",
    // the detail is the service's sentence: two lines at most (the Certificate pane explains more)
    ".os-hr .d{display:block;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;margin-top:4px;font-size:" +
      String(typeScale.secondary) +
      "px;line-height:1.35;color:" +
      ev.text2 +
      "}",
    ".os-hr>.os-btn{flex:none}",
    ".os-hr .ok{color:" + ev.passed + ";display:flex;flex:none}",
    ".os-hr .warn{color:" + ev.attention + ";display:flex;flex:none}",
    ".os-hr.w b{color:" + ev.attention + "}",
    // a command to type on a computer: its own line, never wrapped
    ".os-cmd{display:block;margin-top:12px;font-size:" +
      String(typeScale.body) +
      "px;font-weight:600;white-space:nowrap}",
    ".os-gap-s{margin-top:16px}",
    ".os-gap-s>.os-label{display:block}",
    ".os-kv{display:flex;align-items:center;margin-top:24px}",
    ".os-kv b{margin-left:24px;font-size:" + String(typeScale.body) + "px;font-weight:600}",
    ".os-dev{margin-top:16px;font-size:" + String(typeScale.body) + "px;font-weight:600}",
    ".os-dev+.os-acts{margin-top:24px}",
    ".os-h3{margin:48px 0 0;font-size:" + String(typeScale.body) + "px;font-weight:700}",
    ".os-credits{margin-top:12px}",
    ".os-credits>div{display:flex;align-items:baseline;padding:14px 0;border-top:2px solid " +
      ev.hair +
      "}",
    ".os-credits b{width:330px;font-size:" + String(typeScale.body) + "px;font-weight:600}",
    ".os-credits span{width:230px;font-size:" +
      String(typeScale.secondary) +
      "px;color:" +
      muted +
      "}",
    ".os-credits em{font-style:normal;font-size:" +
      String(typeScale.secondary) +
      "px;color:" +
      ev.text2 +
      "}"
  ].join("\n") + "\n"
);
