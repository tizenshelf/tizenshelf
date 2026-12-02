// First run: Welcome, Your modules (from TizenBrew's config), Certificate (only when there is none
// and TizenBrew Installer left one), Updates, Done. Round 4's metro-line steps.
// Written for TizenShelf (GPL-3.0).

import { h, type VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { addCss } from "../css";
import { ModuleRow, Steps } from "../components/firstrun-parts";
import { extras, type TizenbrewFound, type TizenbrewModule } from "../components/settings-extras";
import { Note, Segmented, Stepper, useAction } from "../components/settings-parts";
import { addStrings, t } from "../i18n";
import { At, Button } from "../kit";
import { registerScreen, router } from "../router";
import { useStore } from "../state";
import { FRAME, colors, colX, radius, spanW } from "../tokens";
import type { Policy } from "../api";
import { shiftTime } from "./settings/updates";
import { ScrollArea } from "../scroll";
import { Bone, Loading } from "../loading";

/** A step's room, from y 200 to the safe area's bottom; a longer step scrolls. */
const STEP_ROOM = FRAME.h - FRAME.safeY - 200;

addStrings({
  "firstrun.welcome": "Welcome",
  "firstrun.modules": "Your modules",
  "firstrun.cert": "Certificate",
  "firstrun.updates": "Updates",
  "firstrun.done": "Done",
  "firstrun.welcomeTitle": "Welcome to TizenShelf",
  "firstrun.welcomeLead":
    "A store for apps on your TV. Every app is checked before you see it, and every update can be undone.",
  "firstrun.welcomeTb": "TizenShelf can bring the modules you already use in TizenBrew.",
  "firstrun.continue": "Continue",
  "firstrun.modulesTitle": "Bring your TizenBrew modules",
  "firstrun.modulesLead":
    "TizenShelf found {n} in TizenBrew. Each one becomes an app of its own on the home screen, and TizenShelf keeps it up to date. TizenBrew stays installed until you remove it.",
  "firstrun.modulesCount": "{n} modules",
  "firstrun.pack": "Pack {n} as apps",
  "firstrun.skip": "Skip for now",
  "firstrun.modulesNote": "Modules that are not reviewed start unticked.",
  "firstrun.certTitle": "Use the certificate you already have",
  "firstrun.certLead":
    "TizenBrew Installer made a certificate for this TV. TizenShelf can sign its installs with it, so you do not need to make another one.",
  "firstrun.certUse": "Use it",
  "firstrun.certNot": "Not now",
  "firstrun.updatesTitle": "When may apps update?",
  "firstrun.updatesLead":
    "Automatic updates run only inside quiet hours, so nothing changes while you watch. You can change this in Settings.",
  "firstrun.from": "From",
  "firstrun.until": "Until",
  "firstrun.policy": "For new apps",
  "firstrun.doneTitle": "You are all set",
  "firstrun.doneLead":
    "These apps are in the install queue. The status strip on Home shows how far they are.",
  "firstrun.doneNone": "Pick your first app on Home.",
  "firstrun.home": "Go to Home",
  "firstrun.queued": "Queued",
  "firstrun.installing": "Installing"
});

type StepId = "welcome" | "modules" | "cert" | "updates" | "done";

/** Steps and the welcome step as bones, while TizenBrew's config is read (it decides the steps). */
const BONES = (
  <div>
    <At x={colX(0)} y={70} w={spanW(8)}>
      <Bone w="100%" h={6} class="os-fr-bt" />
    </At>
    <At x={colX(0)} y={200} w={spanW(8)}>
      <Bone w="62%" h={64} />
      <Bone w="96%" h={28} class="os-fr-bl" />
      <Bone w="58%" h={28} class="os-fr-bl" />
      <Bone w={240} h={76} class="os-fr-bb" />
    </At>
  </div>
);

/** The step, faded in over the bones when they showed. */
function shown(content: VNode): VNode {
  return (
    <Loading busy={false} skeleton={BONES}>
      {content}
    </Loading>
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
  const adopt = !state.certificate.present && !!found && found.installerCertificate;
  const ids: StepId[] = ["welcome"];
  if (mods.length > 0) ids.push("modules");
  if (adopt) ids.push("cert");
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
  const names = ids.map((x) => t("firstrun." + x));
  return shown(
    <div>
      <At x={colX(0)} y={70} grid>
        <Steps labels={names} current={step} />
      </At>
      {id === "welcome" ? (
        <At x={colX(0)} y={200} w={spanW(8)} grid>
          <ScrollArea max={STEP_ROOM} bleed={40}>
            <h1 class="os-fr-h">{t("firstrun.welcomeTitle")}</h1>
            <p class="os-fr-lead">
              {t("firstrun.welcomeLead")}
              {mods.length > 0 ? " " + t("firstrun.welcomeTb") : ""}
            </p>
            <div class="os-sacts" style={{ marginTop: 56 }}>
              <Button id="fr-next" initial label={t("firstrun.continue")} onSelect={next} />
            </div>
          </ScrollArea>
        </At>
      ) : null}
      {id === "modules" ? (
        <At x={colX(0)} y={200} w={spanW(12)} grid>
          <ScrollArea max={STEP_ROOM} bleed={40}>
            <h1 class="os-fr-h">{t("firstrun.modulesTitle")}</h1>
            <p class="os-fr-lead" style={{ maxWidth: spanW(8) }}>
              {t("firstrun.modulesLead", { n: t("firstrun.modulesCount", { n: mods.length }) })}
            </p>
            <div style={{ marginTop: 40 }}>
              {mods.map((m, i) => (
                <ModuleRow
                  key={m.id}
                  module={m}
                  initial={i === 0}
                  ticked={ticked[m.id]}
                  onToggle={() => {
                    const n = { ...ticked };
                    n[m.id] = !n[m.id];
                    setTicked(n);
                  }}
                />
              ))}
            </div>
            <div class="os-sacts" style={{ marginTop: 36 }}>
              {/* with nothing ticked, packing is the same as skipping: only Skip is offered */}
              {chosen.length > 0 ? (
                <Button
                  id="fr-pack"
                  label={t("firstrun.pack", { n: chosen.length })}
                  onSelect={() => {
                    const pick = chosen.map((m) => m.id);
                    setPacked(chosen);
                    void run(
                      extras.importModules
                        ? () =>
                            (extras.importModules as (i: string[]) => Promise<void>)(pick).then(
                              next
                            )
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
              <span class="os-note" style={{ margin: "0 0 0 12px" }}>
                {t("firstrun.modulesNote")}
              </span>
            </div>
            <Note text={message} />
          </ScrollArea>
        </At>
      ) : null}
      {id === "cert" ? (
        <At x={colX(0)} y={200} w={spanW(8)} grid>
          <ScrollArea max={STEP_ROOM} bleed={40}>
            <h1 class="os-fr-h">{t("firstrun.certTitle")}</h1>
            <p class="os-fr-lead">{t("firstrun.certLead")}</p>
            <div class="os-sacts" style={{ marginTop: 56 }}>
              <Button
                id="fr-cert-use"
                initial
                icon="shieldok"
                label={t("firstrun.certUse")}
                onSelect={() => {
                  void run(
                    extras.adoptCertificate
                      ? () => (extras.adoptCertificate as () => Promise<void>)().then(next)
                      : undefined
                  );
                }}
              />
              <Button
                id="fr-cert-not"
                kind="secondary"
                label={t("firstrun.certNot")}
                onSelect={next}
              />
            </div>
            <Note text={message} />
          </ScrollArea>
        </At>
      ) : null}
      {id === "updates" ? (
        <At x={colX(0)} y={200} w={spanW(8)} grid>
          <ScrollArea max={STEP_ROOM} bleed={40}>
            <h1 class="os-fr-h">{t("firstrun.updatesTitle")}</h1>
            <p class="os-fr-lead">{t("firstrun.updatesLead")}</p>
            <div class="os-gap">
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
            <div class="os-gap">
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
            <div class="os-sacts" style={{ marginTop: 56 }}>
              <Button id="fr-next" initial label={t("firstrun.continue")} onSelect={next} />
            </div>
          </ScrollArea>
        </At>
      ) : null}
      {id === "done" ? (
        <At x={colX(0)} y={200} w={spanW(8)} grid>
          <ScrollArea max={STEP_ROOM} bleed={40}>
            <h1 class="os-fr-h">{t("firstrun.doneTitle")}</h1>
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
                      {job
                        ? job.state === "running"
                          ? t("firstrun.installing") +
                            (job.percent !== undefined ? " " + String(job.percent) + "%" : "")
                          : t("firstrun.queued")
                        : t("firstrun.queued")}
                    </span>
                  </div>
                );
              })}
            </div>
            <div class="os-sacts" style={{ marginTop: 56 }}>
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
          </ScrollArea>
        </At>
      ) : null}
    </div>
  );
}

registerScreen({
  name: "first-run",
  parent: "home",
  render: function () {
    return <FirstRun />;
  }
});

const c = colors;
addCss(
  [
    ".os-fr-bt{margin-top:12px}",
    ".os-fr-bl{margin-top:20px}",
    ".os-fr-bb{margin-top:56px;border-radius:" + String(radius.m) + "px}",
    ".os-fr-h{margin:0;font-size:72px;font-weight:900;letter-spacing:-.03em;line-height:1}",
    ".os-fr-lead{margin:28px 0 0;font-size:30px;line-height:1.4;color:" +
      c.text2 +
      ";max-width:" +
      String(spanW(8)) +
      "px}",
    ".os-fr-q{margin-top:40px}",
    ".os-fr-q>div{display:flex;align-items:baseline;padding:14px 0;border-top:2px solid " +
      c.overlay +
      "}",
    ".os-fr-q b{width:420px;font-size:32px}",
    ".os-fr-q span{font-size:26px;color:" + c.muted + "}"
  ].join("\n") + "\n"
);
