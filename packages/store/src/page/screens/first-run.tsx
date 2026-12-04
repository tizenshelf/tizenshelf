// First run: Welcome, the TV's Developer Mode (only while the TV refuses the store's own connection,
// which is likeliest on the very first open), Your modules (from TizenBrew's config, when it has any),
// Updates, Done. It
// is a scene of its own, as a TV's setup is: only the mark in the top bar, a warm light, and each
// step one centred block (the progress bars, the title, the lead, the step's content, then one
// primary action in focus), standing in the middle of the frame. Welcome, and Done with nothing
// packed, have the store's first apps on a lit shelf above the block as their focal point.
// Written for TizenShelf (GPL-3.0).

import { h, type ComponentChildren, type VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { addCss } from "../css";
import { ModuleRow, Progress } from "../components/firstrun-parts";
import { extras, type TizenbrewFound, type TizenbrewModule } from "../components/settings-extras";
import { Note, Segmented, Stepper, useAction } from "../components/settings-parts";
import { addStrings, t } from "../i18n";
import { AppIcon, At, Button } from "../kit";
import { entries } from "../entry-info";
import { registerScreen, router } from "../router";
import { useStore } from "../state";
import { FRAME, TOP, ev, spanW, type as typeScale } from "../tokens";
import type { Policy, StoreState } from "../api";
import { shiftTime } from "./settings/updates";
import { ScrollArea } from "../scroll";
import { Bone, Loading } from "../loading";
import { TvSteps, useTvRefuses } from "../install-problem";

/** A step's room: from under the mark to the safe area's bottom; the block is centred in it, and a
 * longer step scrolls. */
const STEP_ROOM = FRAME.h - FRAME.safeY - TOP;
/** The block's width: eight columns, centred on the frame. */
const BLOCK = spanW(8);
/** The shelf: icons as large as the All apps row's. */
const SHELF = 8;
const SHELF_ICON = 120;

addStrings({
  "firstrun.welcomeTitle": "Welcome to TizenShelf",
  "firstrun.welcomeLead":
    "A store for apps on your TV. Every app is checked before you see it, and every update can be undone.",
  "firstrun.continue": "Continue",
  "firstrun.modulesTitle": "Bring your TizenBrew modules",
  "firstrun.modulesLead":
    "TizenShelf found {n} in TizenBrew. Each one becomes an app of its own on the home screen, and TizenShelf keeps it up to date. TizenBrew stays installed until you remove it.",
  "firstrun.modulesCount": "{n} modules",
  "firstrun.pack": "Pack {n} as apps",
  "firstrun.skip": "Skip for now",
  "firstrun.updatesTitle": "When may apps update?",
  "firstrun.updatesLead":
    "Automatic updates run only inside quiet hours, so nothing changes while you watch. You can change this in Settings.",
  "firstrun.from": "From",
  "firstrun.until": "Until",
  "firstrun.policy": "For new apps",
  "firstrun.doneTitle": "You are all set",
  "firstrun.doneLead": "These apps are installing. My apps shows how far they are.",
  "firstrun.shelf": "In the store now",
  "firstrun.doneNone": "Pick your first app on Home.",
  "firstrun.home": "Go to Home",
  "firstrun.queued": "Queued",
  "firstrun.installing": "Installing",
  "firstrun.notInstalled": "Did not install"
});

type StepId = "welcome" | "tv" | "modules" | "updates" | "done";

/** A step: the centred block in the scene's room (it scrolls when longer). */
function Step(props: { children: ComponentChildren }): VNode {
  return (
    <div>
      <div class="os-fr-light" />
      <At x={0} y={TOP} w={FRAME.w}>
        <ScrollArea max={STEP_ROOM} bleed={40}>
          <div class="os-fr-in" style={{ minHeight: STEP_ROOM - 2 }}>
            <div class="os-fr-b">{props.children}</div>
          </div>
        </ScrollArea>
      </At>
    </div>
  );
}

/** The welcome step as bones, while TizenBrew's config is read (it decides the steps). */
const BONES = (
  <Step>
    <Bone w="56%" h={68} class="os-fr-bc" />
    <Bone w="78%" h={28} class="os-fr-bl" />
    <Bone w="52%" h={28} class="os-fr-bl" />
    <Bone w={240} h={78} class="os-fr-bb" />
  </Step>
);

/** The step, faded in over the bones when they showed. */
function shown(content: VNode): VNode {
  return (
    <Loading busy={false} skeleton={BONES}>
      {content}
    </Loading>
  );
}

/** What the store holds: its first apps on a lit shelf, named as such. Welcome shows what is
 * coming; Done, with nothing packed, where to start. */
function Shelf(props: { state: StoreState }): VNode | null {
  const shown = entries(props.state).slice(0, SHELF);
  if (shown.length === 0) return null;
  return (
    <div class="os-fr-shelf">
      <div class="os-fr-icons">
        {shown.map((e) => (
          <AppIcon key={e.id} id={e.id} name={e.name} size={SHELF_ICON} />
        ))}
      </div>
      <span>{t("firstrun.shelf")}</span>
    </div>
  );
}

export function FirstRun(): VNode | null {
  const store = useStore();
  const [found, setFound] = useState<TizenbrewFound | null | undefined>(undefined);
  const [step, setStep] = useState(0);
  const [ticked, setTicked] = useState<Record<string, boolean>>({});
  const [packed, setPacked] = useState<TizenbrewModule[]>([]);
  const [policy, setPolicy] = useState<Policy>("ask");
  const [message, run] = useAction();
  const [tvRefuses, checkTv] = useTvRefuses(store.state, () =>
    store.api ? store.api.health() : Promise.reject(new Error("not ready"))
  );
  useEffect(() => {
    const read = extras.tizenbrew ? extras.tizenbrew() : Promise.resolve(null);
    void read.then(
      (f) => {
        setFound(f);
        if (f) {
          const t0: Record<string, boolean> = {};
          f.modules.forEach((m) => {
            t0[m.id] = m.reviewed;
          });
          setTicked(t0);
        }
      },
      () => {
        setFound(null);
      }
    );
  }, []);
  const state = store.state;
  if (!state) return null;
  if (found === undefined) return <Loading busy skeleton={BONES} />;
  const mods = found ? found.modules : [];
  const ids: StepId[] = ["welcome"];
  // ponytail: the step appears when the service's first health check lands, even mid-way
  if (tvRefuses) ids.push("tv");
  if (mods.length > 0) ids.push("modules");
  ids.push("updates", "done");
  const id = ids[step];
  const next = (): void => {
    setStep(Math.min(step + 1, ids.length - 1));
  };
  const s = state.settings;
  const set = (patch: Record<string, unknown>): void => {
    if (store.api) void store.api.setSettings(patch);
  };
  const chosen = mods.filter((m) => ticked[m.id]);
  const head = (title: string): VNode => (
    <div>
      <Progress count={ids.length} current={step} />
      <h1 class="os-fr-h">{title}</h1>
    </div>
  );
  return shown(
    <div>
      {id === "welcome" ? (
        <Step>
          <Shelf state={state} />
          {head(t("firstrun.welcomeTitle"))}
          <p class="os-fr-lead">{t("firstrun.welcomeLead")}</p>
          <div class="os-sacts">
            <Button id="fr-next" initial label={t("firstrun.continue")} onSelect={next} />
          </div>
        </Step>
      ) : null}
      {id === "tv" ? (
        <Step>
          {head(t("tv.title"))}
          <p class="os-fr-lead">{t("tv.body")}</p>
          <div class="os-prob">
            <TvSteps />
          </div>
          <div class="os-sacts">
            <Button
              id="fr-tv-check"
              initial
              icon="refresh"
              label={t("settings.health.again")}
              onSelect={checkTv}
            />
            <Button id="fr-next" kind="secondary" label={t("firstrun.continue")} onSelect={next} />
          </div>
        </Step>
      ) : null}
      {id === "modules" ? (
        <Step>
          {head(t("firstrun.modulesTitle"))}
          <p class="os-fr-lead">
            {t("firstrun.modulesLead", { n: t("firstrun.modulesCount", { n: mods.length }) })}
          </p>
          <div class="os-fr-mods">
            {mods.map((m, i) => (
              <ModuleRow
                key={m.id}
                module={m}
                initial={i === 0 && chosen.length === 0}
                ticked={ticked[m.id]}
                onToggle={() => {
                  const n = { ...ticked };
                  n[m.id] = !n[m.id];
                  setTicked(n);
                }}
              />
            ))}
          </div>
          <div class="os-sacts">
            {/* with nothing ticked, packing is the same as skipping: only Skip is offered */}
            {chosen.length > 0 ? (
              <Button
                id="fr-pack"
                initial
                label={t("firstrun.pack", { n: chosen.length })}
                onSelect={() => {
                  const pick = chosen.map((m) => m.id);
                  setPacked(chosen);
                  void run(
                    extras.importModules
                      ? () =>
                          (extras.importModules as (i: string[]) => Promise<void>)(pick).then(next)
                      : undefined
                  );
                }}
              />
            ) : null}
            <Button
              id="fr-skip"
              kind="secondary"
              label={t("firstrun.skip")}
              onSelect={() => {
                setPacked([]);
                next();
              }}
            />
          </div>
          <Note text={message} />
        </Step>
      ) : null}
      {id === "updates" ? (
        <Step>
          {head(t("firstrun.updatesTitle"))}
          <p class="os-fr-lead">{t("firstrun.updatesLead")}</p>
          <div class="os-fr-qh">
            <Stepper
              id="fr-qs"
              label={t("firstrun.from")}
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
              value={policy}
              options={(["auto", "ask", "manual"] as Policy[]).map((p) => ({
                value: p,
                label: t("myApps.policy." + p)
              }))}
              onPick={(p) => {
                setPolicy(p as Policy);
                if (extras.setDefaultPolicy) void extras.setDefaultPolicy(p as Policy);
              }}
            />
          </div>
          <div class="os-sacts">
            <Button id="fr-next" initial label={t("firstrun.continue")} onSelect={next} />
          </div>
        </Step>
      ) : null}
      {id === "done" ? (
        <Step>
          {packed.length === 0 ? <Shelf state={state} /> : null}
          {head(t("firstrun.doneTitle"))}
          <p class="os-fr-lead">
            {packed.length > 0 ? t("firstrun.doneLead") : t("firstrun.doneNone")}
          </p>
          <div class="os-fr-q">
            {packed.map((mod) => {
              const job = state.queue.find((j) => j.entryId === mod.id);
              return (
                <div key={mod.id}>
                  <b>{mod.name}</b>
                  <span>
                    {store.failed?.[mod.id]
                      ? t("firstrun.notInstalled")
                      : job
                        ? job.state === "running"
                          ? job.percent !== undefined
                            ? t("myApps.line.installingPct", { n: String(Math.round(job.percent)) })
                            : t("firstrun.installing")
                          : t("firstrun.queued")
                        : t("firstrun.queued")}
                  </span>
                </div>
              );
            })}
          </div>
          <div class="os-sacts">
            <Button
              id="fr-home"
              initial
              label={t("firstrun.home")}
              onSelect={() => {
                if (extras.finishFirstRun) void extras.finishFirstRun();
                router.go("home");
              }}
            />
          </div>
        </Step>
      ) : null}
    </div>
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
    ".os-fr-in{position:relative;display:flex;flex-direction:column;justify-content:center;align-items:center;text-align:center}",
    // the scene's light: warm, from behind the block, drawn once (no motion)
    ".os-fr-light{position:absolute;left:0;top:0;width:" +
      String(FRAME.w) +
      "px;height:" +
      String(FRAME.h) +
      "px;background:radial-gradient(ellipse 1100px 640px at 50% 40%,rgba(255,138,76,.13),rgba(255,138,76,.04) 55%,rgba(255,138,76,0))}",
    ".os-fr-b{position:relative;width:" + String(BLOCK) + "px}",
    ".os-fr-bc,.os-fr-bl{margin-left:auto;margin-right:auto}",
    ".os-fr-bl{margin-top:20px}",
    ".os-fr-bb{margin:48px auto 0;border-radius:" + String(ev.radius.button) + "px}",
    // the progress bars sit on the title, centred
    ".os-fr-b .os-prog{justify-content:center;margin:0 0 28px}",
    ".os-fr-h{margin:0;font-size:" +
      String(typeScale.title) +
      "px;font-weight:700;letter-spacing:-.03em;line-height:1.1}",
    ".os-fr-lead{margin:20px auto 0;max-width:" +
      String(spanW(6)) +
      "px;font-size:" +
      String(typeScale.body) +
      "px;line-height:1.45;color:" +
      ev.text2 +
      "}",
    ".os-fr-b .os-sacts{justify-content:center;margin-top:48px}",
    // the shelf: the focal point, icons on a hairline with their name for the row under it
    ".os-fr-shelf{margin:0 -" +
      String((SHELF * SHELF_ICON + (SHELF - 1) * 36 - BLOCK) / 2) +
      "px 72px}",
    ".os-fr-icons{display:flex;justify-content:center;padding-bottom:28px;border-bottom:1px solid " +
      ev.hair +
      "}",
    ".os-fr-icons>*+*{margin-left:36px}",
    "html[dir=rtl] .os-fr-icons>*+*{margin-left:0;margin-right:36px}",
    ".os-fr-shelf>span{display:block;margin-top:18px;font-size:" +
      String(typeScale.secondary) +
      "px;font-weight:500;color:" +
      ev.muted +
      "}",
    // a list stays a list: rows read from the start edge
    // wider than the block (ten columns): a module's name and source need the room
    ".os-fr-mods{margin:40px -" + String((spanW(10) - BLOCK) / 2) + "px 0;text-align:left}",
    "html[dir=rtl] .os-fr-mods{text-align:right}",
    ".os-fr-qh{display:flex;justify-content:center;margin-top:44px}",
    ".os-fr-qh>*+*{margin-left:72px}",
    "html[dir=rtl] .os-fr-qh>*+*{margin-left:0;margin-right:72px}",
    ".os-fr-pol{margin-top:36px}",
    ".os-fr-pol .os-label{display:block;margin-bottom:14px}",
    ".os-fr-q{margin:40px auto 0;max-width:" + String(spanW(6)) + "px;text-align:left}",
    "html[dir=rtl] .os-fr-q{text-align:right}",
    ".os-fr-q>div{display:flex;align-items:baseline;padding:18px 0;border-top:1px solid " +
      ev.hair +
      "}",
    ".os-fr-q b{flex:1;min-width:0;font-size:" + String(typeScale.body) + "px;font-weight:600}",
    ".os-fr-q span{flex:none;margin-left:24px;font-size:" +
      String(typeScale.secondary) +
      "px;color:" +
      ev.muted +
      "}",
    "html[dir=rtl] .os-fr-q span{margin-left:0;margin-right:24px}"
  ].join("\n") + "\n"
);
