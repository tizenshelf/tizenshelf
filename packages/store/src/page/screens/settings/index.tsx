// SPDX-License-Identifier: GPL-3.0-only
// Settings: the list on the left, the pane of the highlighted entry on the right.
// The list is words only: no glyph per row. A row's value (the language, "2 to fix") sits under
// its label, and a label longer than the column takes a second line: each reads in full at rest.
// The pane follows focus, so moving down the list shows each pane; Right enters it.

import { h, type VNode } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Api, StoreState } from "../../api";
import { SELF_ID, two } from "../../board-model";
import { extras } from "../../components/settings-extras";
import {
  Facts,
  Note,
  PaneHead,
  Segmented,
  shiftTime,
  StateLine,
  Stepper,
  Toggle,
  useAction,
  Warning
} from "../../components/settings-parts";
import { addCss } from "../../css";
import { dayText, timeText } from "../../entry-info";
import { focus } from "../../focus";
import { Focusable, registerDrawn } from "../../focusable";
import { addStrings, applyLanguage, language, pickLanguage, t } from "../../i18n";
import { Icon } from "../../icons";
import { At, Button, Label } from "../../kit";
import { LANGUAGES } from "../../lang";
import { Bone, Loading, RunLine, useLoad, useShown } from "../../loading";
import { ScrollArea } from "../../scroll";
import { Qr } from "../../search-qr";
import { Address, addressOf, phoneOf } from "../../search-view";
import { registerScreen, router } from "../../router";
import { useStore } from "../../state";
import { FRAME, TOP, colors, colX, ev, spanW, type as typeScale } from "../../tokens";
import { hostWindow } from "../../updater-host";

addStrings({
  "settings.title": "Settings",
  "settings.updates": "Updates and quiet hours",
  "settings.cert": "Certificate",
  "settings.health": "Health check",
  "settings.language": "Language",
  "settings.unreviewed": "Unreviewed apps",
  "settings.language.tv": "TV language",
  "settings.hidden": "Hidden",
  "settings.shown": "Shown",
  "settings.health.toFix": "{n} to fix",
  "settings.dev": "For developers",
  "settings.about": "About TizenShelf",
  // (also on the app page, Home and first run)
  "settings.health.again": "Check again",
  "settings.about.report": "Report a problem"
});

const PANES = ["updates", "cert", "health", "language", "unreviewed", "dev", "about"] as const;
type PaneId = (typeof PANES)[number];

export interface PaneProps {
  state: StoreState;
  api: Api | null;
}
export type Panes = Record<PaneId, (props: PaneProps) => VNode>;

/**
 * What page.js lends settings.js (panes.tsx): each name the panes import from outside their
 * folder, under its module's path. build-page.mjs fails when a pane imports one that is not here.
 */
export const SHARED = {
  preact: { h },
  "preact/hooks": { useEffect, useLayoutEffect, useMemo, useState },
  "board-model": { SELF_ID, two },
  "components/settings-extras": { extras },
  "components/settings-parts": {
    Facts,
    Note,
    PaneHead,
    Segmented,
    shiftTime,
    StateLine,
    Stepper,
    Toggle,
    useAction,
    Warning
  },
  css: { addCss },
  "entry-info": { dayText, timeText },
  focus: { focus },
  focusable: { Focusable, registerDrawn },
  i18n: { addStrings, applyLanguage, language, pickLanguage, t },
  icons: { Icon },
  kit: { Button, Label },
  lang: { LANGUAGES },
  loading: { Bone, Loading, RunLine, useLoad, useShown },
  "search-qr": { Qr },
  "search-view": { Address, addressOf, phoneOf },
  tokens: { ev, type: typeScale },
  "updater-host": { hostWindow }
};

declare const TIZENSHELF_PAGE: boolean | undefined;
/** The panes: at once where the page is not one bundle (the tests), else once settings.js ran. */
let panes: Panes | undefined;
if (typeof TIZENSHELF_PAGE === "undefined" || !TIZENSHELF_PAGE) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  panes = (require("./panes") as typeof import("./panes")).PANES;
}

/** Runs settings.js (by boot.js's loader, as updater.js) and gives its panes. */
function loadPanes(): Promise<Panes> {
  return new Promise((resolve, reject) => {
    const host = hostWindow().__osHost;
    if (!host) {
      reject(new Error("no boot.js"));
      return;
    }
    host.shared = SHARED;
    host.load(
      "settings.js",
      () => {
        panes = host.panes;
        if (panes) resolve(panes);
        else reject(new Error("settings.js has no panes"));
      },
      () => {
        reject(new Error("settings.js did not load"));
      }
    );
  });
}

/** The language's own name for the list row's value; "auto" is the TV's language (one short line). */
export function languageName(code: string): string {
  if (!code || code === "auto") return t("settings.language.tv");
  // pickLanguage only gives codes of LANGUAGES
  const picked = pickLanguage(code);
  let name = picked;
  for (const l of LANGUAGES) if (l.code === picked) name = l.name;
  return name;
}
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
  const paneRef = useRef(pane);
  paneRef.current = pane;
  // (listening before the focus lands on the list, as Back puts it)
  useLayoutEffect(
    () =>
      focus.onChange((id) => {
        if (id?.startsWith("set-li-") === true) setPane(id.slice(7) as PaneId);
      }),
    []
  );
  // Back inside a pane goes up one level, to the pane's row in the list (not to Home)
  useLayoutEffect(
    () =>
      router.pushBack(() => {
        const id = focus.current();
        if (id === null || id.startsWith("set-li-") || id.startsWith("rail-")) return false;
        return focus.set("set-li-" + paneRef.current);
      }),
    []
  );
  const load = useLoad(panes ? null : loadPanes, panes);
  const state = store.state;
  if (!state) return null;
  const Pane = load.value?.[pane];
  return (
    <div>
      <At x={colX(0)} y={TOP} grid>
        <h1 class="os-st">{t("settings.title")}</h1>
      </At>
      {/* rows on the ground, no panel: their plates hang 24 px past the text */}
      <At x={colX(0) - 24} y={BODY + 12} w={spanW(3) + 48}>
        {/* at a large text size, with labels on two lines, the list scrolls like the pane */}
        <ScrollArea max={FRAME.h - FRAME.safeY - BODY - 12} bleed={16}>
          {PANES.map((id) => (
            <Focusable
              key={id}
              id={"set-li-" + id}
              group="set-list"
              initial={id === (props.pane ?? "updates")}
              class={"os-row os-li" + (pane === id ? " on" : "")}
              open={pane === id}
              remembered={pane === id}
              onSelect={() => {
                focus.restore("set-pane", true);
              }}
            >
              <div class="os-li-t" data-whole>
                <Label text={t(TITLES[id])} />
                <Value id={id} state={state} />
              </div>
            </Focusable>
          ))}
        </ScrollArea>
      </At>
      <At x={colX(4)} y={BODY} w={spanW(8)} grid>
        <ScrollArea key={pane} max={FRAME.h - FRAME.safeY - BODY} bleed={40}>
          <div class="os-pane">
            {Pane ? <Pane state={state} api={store.api} /> : null}
            {load.failed ? (
              <Warning tone="err" title={t("notice.failed")} body="">
                <Button
                  id="set-panes-again"
                  group="set-pane"
                  label={t("start.retry")}
                  onSelect={load.reload}
                />
              </Warning>
            ) : null}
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
      "px;letter-spacing:-.03em;line-height:1.1;white-space:nowrap}",
    // a row is the label, with its value (if any) on a line under it
    ".os-li{display:flex;align-items:center;min-height:80px;padding:12px 24px;box-sizing:border-box;border-radius:" +
      String(ev.radius.row) +
      "px;font-weight:600;color:" +
      muted +
      "}",
    ".os-li-t{flex:1;min-width:0}",
    // a long label wraps instead of running as a marquee
    ".os-li-t>.os-mq{white-space:normal}",
    // the open pane's row, while focus is in the pane: full white words and a short bar at its
    // start, no plate (the plate is focus)
    ".os-li{position:relative}",
    ".os-li.on{color:" + ev.text + "}",
    ".os-li.on:not(.f):before{content:'';position:absolute;left:0;top:50%;width:4px;height:32px;margin-top:-16px;border-radius:2px;background:" +
      ev.text +
      "}",
    ".os-li em{display:flex;align-items:center;margin-top:2px;font-style:normal;font-size:" +
      String(typeScale.secondary) +
      "px;color:" +
      muted +
      "}",
    ".os-li em>.os-mq{min-width:0}",
    ".os-li em svg{flex:none;margin-right:8px}",
    ".os-li em.warn{color:" + ev.attention + "}",
    ".os-pane .os-label{color:" + muted + "}",
    ".os-gap{margin-top:40px}",
    // a pane with nothing to press is focused as a whole (About): the row's light fill, inset
    ".os-pane-f{margin:-16px -28px 0;padding:16px 28px 24px;border-radius:" +
      String(ev.radius.panel) +
      "px}",
    ".os-pane-f.f{background:" + ev.panel + "}",
    ".os-gap>.os-label{display:block;margin-bottom:16px}",
    ".os-gap .os-step+.os-step{margin-top:16px}",
    // three columns of plain rows; a row's plate hangs 24 px past its text, so the columns sit
    // 24 px apart at rest and their plates meet; Automatic takes a line of its own
    ".os-langs{display:flex;flex-wrap:wrap;margin:24px -24px 0}",
    ".os-row.os-lang{display:flex;align-items:center;width:" +
      String(Math.floor((spanW(8) + 48) / 3)) +
      "px;height:56px;padding:0 24px;border-radius:" +
      String(ev.radius.button) +
      "px;font-weight:500}",
    ".os-lang>.os-mq{flex:1;min-width:0}",
    ".os-lang>svg{flex:none;margin-left:12px}",
    ".os-row.os-lang.auto{width:" + String(spanW(8) + 48) + "px;margin-bottom:8px}",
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
    ".os-hr b{display:block;font-weight:600}",
    // the row's words: two lines at most (the Certificate pane explains more)
    ".os-hr .d{white-space:pre-line;-webkit-line-clamp:2;margin-top:4px;font-size:" +
      String(typeScale.secondary) +
      "px;line-height:1.35;color:" +
      ev.text2 +
      "}",
    ".os-hr>.os-btn{flex:none}",
    ".os-hr .ok{display:flex;flex:none}",
    ".os-hr .warn{color:" + ev.attention + ";display:flex;flex:none}",
    ".os-hr.w b{color:" + ev.attention + "}",
    // a command to type on a computer: its own line, never wrapped
    ".os-cmd{display:block;margin-top:12px;font-weight:600;white-space:nowrap}",
    ".os-gap-s{margin-top:16px}",
    ".os-gap-s>.os-label{display:block}",
    ".os-dev{margin-top:16px;font-weight:600}",
    ".os-dev+.os-acts{margin-top:24px}",
    ".os-h3{margin:48px 0 0;font-size:" + String(typeScale.body) + "px}",
    ".os-credits{margin-top:12px}",
    ".os-credits>div{display:flex;align-items:baseline;padding:14px 0;border-top:2px solid " +
      ev.hair +
      "}",
    ".os-credits b{width:330px;font-weight:600}",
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
