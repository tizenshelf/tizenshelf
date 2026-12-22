// SPDX-License-Identifier: GPL-3.0-only
// First run: one question with three answers, and OK on one answers it and goes on. The TV's
// Developer Mode follows only while the TV refuses the store's own connection: that step ends by
// itself, once the TV takes it (state.ts asks). The store opens on that step at any later start with
// such a TV, and it is a screen of its own ("tv") for the ways that lead to it. A scene of its own,
// with the store's mark large where Home has its first app's picture (start-frame.tsx keeps it
// there), and no top bar.

import { h, type ComponentChildren, type VNode } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { addCss } from "../css";
import { extras } from "../components/settings-extras";
import { PaneHead } from "../components/settings-parts";
import { Focusable } from "../focusable";
import { failHelp } from "../help-link";
import { addStrings, t } from "../i18n";
import { Icon } from "../icons";
import { At, Button } from "../kit";
import { RunLine } from "../loading";
import { registerScreen, router } from "../router";
import { Qr } from "../search-qr";
import { invites, sharedStore, useStore } from "../state";
import { FRAME, TOP, ev, move, type as typeScale } from "../tokens";
import type { Policy } from "../api";
import { ScrollArea } from "../scroll";
import { refusal, TvSteps } from "../install-problem";

addStrings({
  "firstrun.updatesTitle": "When may apps update?",
  "firstrun.askLead": "An update waits in My apps until you say yes.",
  "firstrun.auto": "At night",
  "firstrun.autoLead": "By themselves, between {from} and {until}.",
  "firstrun.manual": "Never by themselves",
  "firstrun.manualLead": "You update each app on its page.",
  "firstrun.later": "You can change this in Settings.",
  "firstrun.phone": "These steps on your phone",
  "firstrun.waits": "TizenShelf checks by itself and goes on.",
  "firstrun.ready": "The TV allows installs"
});

/** The tick on the answer is seen for this long, then the words go, then the next screen comes. */
const SEEN_MS = 320;
const OUT_MS = 120;
/** How long the step that has ended says so. */
const READY_MS = 1200;
/** The large square at the end side: an app's picture on the screens that follow. */
const TILE = 400;

/**
 * The words of a step; `gone`: they fade out. Words too long for the room under `y` (a long language
 * at a large text size) are set tighter, so that the step is seen whole with its button.
 */
function Words(props: { y: number; gone?: boolean; children: ComponentChildren }): VNode {
  const room = FRAME.h - FRAME.safeY - props.y;
  const words = useRef<HTMLDivElement>(null);
  const [tight, setTight] = useState(false);
  useLayoutEffect(() => {
    if (words.current && words.current.offsetHeight > room) setTight(true);
  }, []);
  return (
    <At x={ev.safe.x} y={props.y} w={1240} class={"fr-w" + (props.gone ? " go" : "")}>
      <ScrollArea max={room} bleed={40}>
        <div ref={words} class={tight ? "fr-tight" : undefined}>
          {props.children}
        </div>
      </ScrollArea>
    </At>
  );
}

function Tile(props: { class: string; children: ComponentChildren }): VNode {
  return (
    <At x={1920 - ev.safe.x - TILE} y={TOP} w={TILE} h={TILE} class={"fr-t " + props.class}>
      {props.children}
    </At>
  );
}

/** Setup is done: the service stops showing first run. */
function finish(): void {
  if (sharedStore().view().state?.settings.firstRunDone) return;
  if (extras.finishFirstRun) void extras.finishFirstRun();
}
const goHome = (): void => {
  router.go(invites(sharedStore().view().state) ? "invite" : "home");
};

/** What to do on a TV that refuses the store's connection; `onEnd` once that is over, or not now. */
function TvStep(props: { onEnd: () => void }): VNode {
  const state = useStore().state;
  const now = refusal(state);
  // (while the answer is not known, what was true last stays)
  const last = useRef(now);
  last.current = now ?? last.current;
  const done = state?.tv?.takes === true;
  const end = useRef(props.onEnd);
  end.current = props.onEnd;
  useEffect(() => {
    if (!done) return undefined;
    finish();
    const timer = setTimeout(() => {
      end.current();
    }, READY_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [done]);
  if (done)
    return (
      <div>
        <Words key="done" y={196}>
          <h1 class="fr-ok">
            <Icon name="check" size={64} />
            <span>{t("firstrun.ready")}</span>
          </h1>
        </Words>
      </div>
    );
  const restart = last.current?.restart === true;
  return (
    <div>
      <Words key="tv" y={196}>
        <PaneHead title={t("tv.title")} lead={restart ? t("health.needs-restart") : undefined} />
        <div class="fr-steps">
          <TvSteps restart={restart} />
        </div>
        <RunLine width={440} />
        <p class="fr-s">{t("firstrun.waits")}</p>
        <div class="os-sacts">
          <Button
            id="fr-later"
            initial
            label={t("replace.no")}
            onSelect={() => {
              finish();
              props.onEnd();
            }}
          />
        </div>
      </Words>
      <Tile class="fr-qr">
        <Qr text={failHelp("SDB_UNREACHABLE")} size={224} />
        <b>{t("firstrun.phone")}</b>
      </Tile>
    </div>
  );
}

/** `tv`: only the TV's step is left. */
export function FirstRun(props: { tv?: boolean }): VNode | null {
  const store = useStore();
  const [tvStep, setTvStep] = useState(props.tv === true);
  const [picked, setPicked] = useState<Policy | null>(null);
  const [gone, setGone] = useState(false);
  // (the answer as the TV was when it was given: a check that ends meanwhile changes nothing)
  const next = useRef(goHome);
  useEffect(() => {
    if (picked === null) return undefined;
    const out = setTimeout(() => {
      setGone(true);
    }, SEEN_MS);
    const on = setTimeout(() => {
      next.current();
    }, SEEN_MS + OUT_MS);
    return () => {
      clearTimeout(out);
      clearTimeout(on);
    };
  }, [picked]);
  const state = store.state;
  if (!state) return null;
  if (tvStep) return <TvStep onEnd={goHome} />;
  const s = state.settings;
  const answers: [Policy, string, string][] = [
    ["ask", t("myApps.policy.ask"), t("firstrun.askLead")],
    ["auto", t("firstrun.auto"), t("firstrun.autoLead", { from: s.quietStart, until: s.quietEnd })],
    ["manual", t("firstrun.manual"), t("firstrun.manualLead")]
  ];
  return (
    <div>
      <Words key="ask" y={236} gone={gone}>
        <PaneHead title={t("firstrun.updatesTitle")} />
        <div class="fr-as">
          {answers.map(([policy, title, lead]) => (
            <Focusable
              key={policy}
              id={"fr-" + policy}
              group="fr"
              initial={policy === ((s.defaultPolicy as Policy | undefined) ?? "ask")}
              class={"os-row os-li fr-a" + (picked === policy ? " done" : "")}
              onSelect={() => {
                if (picked !== null) return;
                if (refusal(state))
                  next.current = () => {
                    setTvStep(true);
                  };
                else finish();
                if (extras.setDefaultPolicy) void extras.setDefaultPolicy(policy);
                setPicked(policy);
              }}
            >
              <div>
                <b>{title}</b>
                <span>{lead}</span>
              </div>
              <Icon name="check" size={40} />
            </Focusable>
          ))}
        </div>
        <p class="fr-s">{t("firstrun.later")}</p>
      </Words>
    </div>
  );
}

registerScreen({
  name: "first-run",
  parent: "home",
  bare: true,
  still: true,
  render: function (params) {
    return <FirstRun key={params.tv} tv={params.tv === "1"} />;
  }
});

registerScreen({
  name: "tv",
  parent: "home",
  bare: true,
  still: true,
  render: function () {
    return (
      <TvStep
        onEnd={() => {
          router.back();
        }}
      />
    );
  }
});

const small = "font-size:" + String(typeScale.secondary) + "px";
addCss(
  [
    // the words come up into their place as the screen opens; the tile is in its place already
    "@keyframes fr-up{from{transform:translateY(24px)}to{transform:none}}",
    "@keyframes fr-in{from{opacity:0}to{opacity:1}}",
    ".fr-w{will-change:transform,opacity;transition:" +
      move("opacity", OUT_MS, ev.fadeEase) +
      ";animation:fr-up 300ms " +
      ev.ease +
      " 100ms both,fr-in 200ms " +
      ev.fadeEase +
      " 100ms backwards}",
    ".fr-w.go{opacity:0}",
    "@media (prefers-reduced-motion:reduce){.ev .fr-w{animation:fr-in 160ms " +
      ev.fadeEase +
      " backwards;transition-duration:" +
      String(OUT_MS) +
      "ms!important}}",
    ".fr-t{border-radius:35px;box-shadow:0 30px 50px rgba(0,0,0,.5)}",
    ".fr-qr{display:flex;flex-direction:column;align-items:center;padding:44px 24px 0;text-align:center;background:#1a1817;box-shadow:inset 0 0 0 1px rgba(255,255,255,.08)}",
    ".fr-qr b{margin-top:32px;" + small + ";font-weight:600;line-height:1.35}",
    ".fr-as{width:900px;margin-top:41px}",
    ".os-li.fr-a{display:flex;align-items:center;min-height:112px;margin:0 -28px 12px;padding:14px 28px;color:" +
      ev.text +
      "}",
    ".os-li.fr-a:after{will-change:opacity}",
    ".fr-a>div{flex:1;min-width:0}",
    ".fr-a b{display:block;font-weight:600}",
    ".fr-a span{display:block;margin-top:4px;" +
      small +
      ";font-weight:400;line-height:1.3;color:" +
      ev.mutedLit +
      "}",
    ".fr-a>svg{margin-left:24px;opacity:0;will-change:opacity;transition:" +
      move("opacity", 120, ev.fadeEase) +
      "}",
    ".fr-a.done>svg{opacity:1}",
    ".fr-s{margin:18px 0 0;" + small + ";line-height:1.35;color:" + ev.muted + "}",
    ".fr-as+.fr-s{margin-top:34px}",
    ".os-run+.fr-s{color:" + ev.mutedLit + "}",
    ".fr-s+.os-sacts{margin-top:30px}",
    ".fr-ok{display:flex;margin:0;font-size:" +
      String(typeScale.title) +
      "px;font-weight:700;letter-spacing:-.03em;line-height:1.1}",
    ".fr-ok svg{flex:none;margin-right:9px}",
    // the TV's acts, numbered without a plate
    ".fr-steps{max-width:1180px;margin:28px 0 37px;line-height:1.35}",
    ".fr-steps ol{margin:0;padding:0;list-style:none;counter-reset:s}",
    ".fr-steps li{position:relative;padding:13px 0;padding-left:56px}",
    ".fr-steps li:before{counter-increment:s;content:counter(s);position:absolute;left:0;top:13px;font-weight:700;color:" +
      ev.muted +
      "}",
    ".fr-tight .fr-steps{margin:16px 0 28px;" + small + "}",
    ".fr-tight .os-ph{font-size:" + String(typeScale.head) + "px}",
    // (the code beside them has the steps that only repeat the address)
    ".fr-tight .again,.fr-tight .again+ol{display:none}",
    ".fr-tight .fr-steps li{padding-top:7px;padding-bottom:7px}",
    ".fr-tight .fr-steps li:before{top:7px}",
    ".fr-steps p{margin:0}.fr-steps .first{font-weight:700}.fr-steps .again{margin-top:28px;color:" +
      ev.text2 +
      "}"
  ].join("\n") + "\n"
);
