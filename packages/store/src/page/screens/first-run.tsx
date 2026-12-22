// SPDX-License-Identifier: GPL-3.0-only
// First run: one question per screen, read from the left edge. The first asks when apps may
// update; the TV's Developer Mode follows only while the TV refuses the store's own connection.
// Continue on the last one opens Home. It is a scene of its own, as a TV's setup is: only the mark
// in the top bar.

import { h, type ComponentChildren, type VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { addCss } from "../css";
import { two } from "../entry-info";
import { extras } from "../components/settings-extras";
import { Segmented, Stepper } from "../components/settings-parts";
import { addStrings, t } from "../i18n";
import { At, Button } from "../kit";
import { registerScreen, router } from "../router";
import { useStore } from "../state";
import { FRAME, TOP, colX, ev, spanW, type as typeScale } from "../tokens";
import type { Policy } from "../api";
import { ScrollArea } from "../scroll";
import { TvSteps, useTvRefuses } from "../install-problem";

/** A step's room: from under the mark to the safe area's bottom; a longer step scrolls. */
const STEP_ROOM = FRAME.h - FRAME.safeY - TOP;

addStrings({
  "firstrun.continue": "Continue",
  "firstrun.updatesTitle": "When may apps update?",
  "firstrun.updatesLead":
    "Automatic updates run only inside quiet hours, so nothing changes while you watch. You can change this in Settings.",
  "firstrun.from": "From",
  "firstrun.until": "Until",
  "firstrun.policy": "For new apps"
});

/** "HH:MM" moved by `delta` minutes, around midnight. */
function shiftTime(time: string, delta: number): string {
  const parts = time.split(":");
  const total = (Number(parts[0]) * 60 + Number(parts[1]) + delta + 1440) % 1440;
  const hh = Math.floor(total / 60);
  const mm = total % 60;
  return two(hh) + ":" + two(mm);
}

function Step(props: { title: string; lead: string; children: ComponentChildren }): VNode {
  return (
    <At x={colX(0)} y={TOP} w={spanW(8)}>
      <ScrollArea max={STEP_ROOM} bleed={40}>
        <h1 class="os-fr-h">{props.title}</h1>
        <p class="os-fr-lead">{props.lead}</p>
        {props.children}
      </ScrollArea>
    </At>
  );
}

/** Setup is done: the service stops showing first run, and Home opens. */
function finish(): void {
  if (extras.finishFirstRun) void extras.finishFirstRun();
  router.go("home");
}

export function FirstRun(): VNode | null {
  const store = useStore();
  const [tvStep, setTvStep] = useState(false);
  // what the person picked here; before that, the saved choice
  const [picked, setPicked] = useState<Policy | null>(null);
  const tv = useTvRefuses(
    store.state,
    () => (store.api ? store.api.health() : Promise.reject(new Error("not ready"))),
    tvStep
  );
  // the TV takes the store's connection again: nothing is left to ask
  const done = tvStep && !tv.refuses;
  useEffect(() => {
    if (done) finish();
  }, [done]);
  const state = store.state;
  if (!state || done) return null;
  if (tvStep)
    return (
      <Step title={t("tv.title")} lead={t(tv.restart ? "health.needs-restart" : "tv.body")}>
        <div class="os-prob">
          <TvSteps restart={tv.restart} />
        </div>
        <div class="os-sacts">
          <Button
            id="fr-tv-check"
            initial
            icon="refresh"
            label={t("settings.health.again")}
            onSelect={tv.check}
          />
          <Button id="fr-next" kind="secondary" label={t("firstrun.continue")} onSelect={finish} />
        </div>
      </Step>
    );
  const s = state.settings;
  const set = (patch: Record<string, unknown>): void => {
    if (store.api) void store.api.setSettings(patch);
  };
  return (
    <Step title={t("firstrun.updatesTitle")} lead={t("firstrun.updatesLead")}>
      <div class="os-fr-qh">
        <Stepper
          id="fr-qs"
          label={t("firstrun.from")}
          less={t("quiet.earlierStart")}
          more={t("quiet.laterStart")}
          value={s.quietStart}
          onMinus={() => {
            set({ quietStart: shiftTime(s.quietStart, -30) });
          }}
          onPlus={() => {
            set({ quietStart: shiftTime(s.quietStart, 30) });
          }}
        />
        <Stepper
          id="fr-qe"
          label={t("firstrun.until")}
          less={t("quiet.earlierEnd")}
          more={t("quiet.laterEnd")}
          value={s.quietEnd}
          onMinus={() => {
            set({ quietEnd: shiftTime(s.quietEnd, -30) });
          }}
          onPlus={() => {
            set({ quietEnd: shiftTime(s.quietEnd, 30) });
          }}
        />
      </div>
      <div class="os-fr-pol">
        <span class="os-label">{t("firstrun.policy")}</span>
        <Segmented
          idPrefix="fr-pol-"
          value={picked ?? s.defaultPolicy}
          options={(["auto", "ask", "manual"] as Policy[]).map((p) => ({
            value: p,
            label: t("myApps.policy." + p)
          }))}
          onPick={(p) => {
            setPicked(p as Policy);
            if (extras.setDefaultPolicy) void extras.setDefaultPolicy(p as Policy);
          }}
        />
      </div>
      <div class="os-sacts">
        <Button
          id="fr-next"
          initial
          label={t("firstrun.continue")}
          onSelect={() => {
            if (tv.refuses) setTvStep(true);
            else finish();
          }}
        />
      </div>
    </Step>
  );
}

registerScreen({
  name: "first-run",
  parent: "home",
  scene: true,
  render: function () {
    return <FirstRun />;
  }
});

addCss(
  [
    ".os-fr-h{margin:0;font-size:" +
      String(typeScale.title) +
      "px;letter-spacing:-.03em;line-height:1.1}",
    ".os-fr-lead{margin:20px 0 0;max-width:" +
      String(spanW(7)) +
      "px;line-height:1.45;color:" +
      ev.text2 +
      "}",
    ".os-fr-qh{display:flex;margin-top:48px}",
    ".os-fr-qh>*+*{margin-left:72px}",
    ".os-fr-pol{margin-top:40px}",
    ".os-fr-pol .os-label{display:block;margin-bottom:14px}"
  ].join("\n") + "\n"
);
