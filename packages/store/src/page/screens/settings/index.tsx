// Settings: the list on the left, the pane of the highlighted entry on the right (round 4).
// The pane follows focus, so moving down the list shows each pane; Right enters it.
// Written for TizenShelf (GPL-3.0).

import { h, type VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import type { StoreState } from "../../api";
import { addCss } from "../../css";
import { Glyph } from "../../components/settings-parts";
import { focus } from "../../focus";
import { Focusable } from "../../focusable";
import { addStrings, t } from "../../i18n";
import { Icon } from "../../icons";
import { At, Label, Panel } from "../../kit";
import { ScrollArea } from "../../scroll";
import { registerScreen } from "../../router";
import { useStore } from "../../state";
import { FRAME, colors, colX, radius, shadows, spanW, type as typeScale } from "../../tokens";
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

function Glyphs(props: { id: PaneId }): VNode {
  switch (props.id) {
    case "updates":
      return <Icon name="moon" size={30} />;
    case "cert":
      return <Icon name="shield" size={30} />;
    case "health":
      return <Icon name="check" size={30} />;
    case "language":
      return <Icon name="globe" size={30} />;
    case "unreviewed":
      return <Glyph name="eye" />;
    case "dev":
      return <Glyph name="code" />;
    default:
      return <Icon name="info" size={30} />;
  }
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
      <At x={colX(0)} y={84} grid>
        <h1 class="os-st">{t("settings.title")}</h1>
      </At>
      <Panel x={colX(0) - 24} y={200} w={spanW(3) + 48} corner="l" style={{ padding: "12px 0" }}>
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
            <Glyphs id={id} />
            <div class="os-li-t">
              <Label text={t(TITLES[id])} />
              <Value id={id} state={state} />
            </div>
          </Focusable>
        ))}
      </Panel>
      <At x={colX(4)} y={200} w={spanW(8)} grid>
        <ScrollArea key={pane} max={FRAME.h - FRAME.safeY - 200} bleed={40}>
          {pane === "updates" ? <UpdatesPane state={state} api={store.api} /> : null}
          {pane === "cert" ? <CertificatePane state={state} /> : null}
          {pane === "health" ? <HealthPane api={store.api} /> : null}
          {pane === "language" ? <LanguagePane state={state} api={store.api} /> : null}
          {pane === "unreviewed" ? <UnreviewedPane state={state} api={store.api} /> : null}
          {pane === "dev" ? <DeveloperPane state={state} api={store.api} /> : null}
          {pane === "about" ? <AboutPane /> : null}
        </ScrollArea>
      </At>
    </div>
  );
}

registerScreen({
  name: "settings",
  parent: "home",
  rail: "settings",
  render: function (params) {
    return <SettingsScreen pane={params.pane as PaneId | undefined} />;
  }
});

const c = colors;
addCss(
  [
    ".os-st{margin:0;font-size:" +
      String(typeScale.title) +
      "px;font-weight:900;letter-spacing:-.03em}",
    // a row is one line (label left, value right) and grows to two when both do not fit: the value
    // then wraps under the label, still on the right; each ends in an ellipsis if it is longer still
    ".os-li{display:flex;align-items:center;min-height:80px;padding:12px 24px;border-radius:" +
      String(radius.m) +
      "px;font-size:29px;font-weight:700;color:" +
      c.muted +
      "}",
    ".os-li>*+*{margin-left:20px}",
    ".os-li-t{flex:1;min-width:0;display:flex;flex-wrap:wrap;align-items:center}",
    ".os-li-t>.os-mq{flex:0 1 auto;max-width:100%}",
    ".os-li.on{color:" + c.text + ";background:" + c.overlay + "}",
    ".os-li em{display:flex;align-items:center;min-width:0;max-width:100%;margin-left:auto;padding-left:20px;font-style:normal;font-size:22px;font-weight:700;color:" +
      c.muted +
      "}",
    ".os-li em svg{margin-right:8px}",
    ".os-li em.warn{color:" + c.warn + "}",
    ".os-gap{margin-top:40px}",
    // a pane with nothing to press is focused as a whole (About): the row ring, inset
    ".os-pane-f{margin:-16px -28px 0;padding:16px 28px 24px;border-radius:" +
      String(radius.l) +
      "px}",
    ".os-pane-f.f{box-shadow:" + shadows.focusRingInset + "}",
    ".os-gap>.os-label{display:block;margin-bottom:14px}",
    ".os-gap .os-step+.os-step{margin-top:16px}",
    ".os-langs{display:flex;flex-wrap:wrap;margin-top:30px}",
    ".os-lang{width:250px;margin:0 17px 14px 0;height:64px;padding:0 24px;justify-content:space-between;font-size:26px}",
    // "Automatic (TV language)" is longer than a language's own name: it takes two cells
    ".os-lang.auto{width:517px}",
    ".os-sum{margin-top:12px;font-size:26px;color:" + c.muted + "}",
    // the summary line while a check runs (the run line, then "Checking…") or after it failed
    ".os-sum.run,.os-sum.err{display:flex;align-items:center;min-height:34px}",
    ".os-sum>*+*{margin-left:18px}",
    ".os-sum.err{color:" + c.err + "}",
    ".os-hc{margin:30px -28px 0}",
    ".os-hr{display:flex;align-items:center;min-height:84px;padding:0 28px;border-top:2px solid " +
      c.overlay +
      "}",
    ".os-hr:first-child{border-top:0}",
    // one column template for every row, wide enough for the longest check name; a word longer
    // still breaks rather than run into the detail
    ".os-hr>b{flex:none;width:380px;margin-left:20px;font-size:28px;word-wrap:break-word}",
    ".os-hr .d{flex:1;font-size:25px;color:" + c.text2 + "}",
    ".os-hr .ok{color:" + c.ok + ";display:flex}",
    ".os-hr .warn{color:" + c.warn + ";display:flex}",
    ".os-hr.w{background:" +
      c.warnPlate +
      ";border-radius:" +
      String(radius.m) +
      "px;border-top-color:transparent;min-height:104px}",
    ".os-hr.w+.os-hr{border-top-color:transparent}",
    ".os-kv{display:flex;align-items:center;margin-top:34px}",
    ".os-kv b{margin-left:24px;font-size:30px}",
    ".os-h3{margin:44px 0 0;font-size:34px;font-weight:800}",
    ".os-credits{margin-top:10px}",
    ".os-credits>div{display:flex;align-items:baseline;padding:14px 0;border-top:2px solid " +
      c.overlay +
      "}",
    ".os-credits b{width:330px;font-size:28px}",
    ".os-credits span{width:230px;font-size:24px;color:" + c.muted + "}",
    ".os-credits em{font-style:normal;font-size:24px;color:" + c.text2 + "}"
  ].join("\n") + "\n"
);
