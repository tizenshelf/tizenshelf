// SPDX-License-Identifier: GPL-3.0-only
// An install or update while it runs, and the moment it is done. The page is never left: the
// primary button is the one place that shows progress, in words, with the download's real percent
// ("Downloading, 40 %"); once the app is in place a note in the top right corner says so for six
// seconds (then fades by its own animation) while the button turns into Open.

import { h, type VNode } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import { addCss } from "./css";
import { addStrings, t } from "./i18n";
import { AppIcon, At } from "./kit";
import type { LiveJob, StoreView } from "./state";
import { ev, type as typeScale } from "./tokens";

addStrings({
  "app.step.queued": "Waiting in line",
  "app.step.download": "Downloading",
  "app.step.downloadPct": "Downloading, {n} %",
  "app.step.verify": "Checking the file",
  "app.step.pack": "Packing for this TV",
  "app.step.sign": "Signing for this TV",
  "app.step.install": "Installing",
  "app.ready": "{name} is ready",
  "app.readyBody": "It is also in Apps on your TV, with its own tile."
});

/** How long the done note stays before it fades. */
const NOTE_MS = 6000;

/** The app's job: the live step from the event stream, else what the last /state said. */
export function jobOf(view: StoreView, id: string): LiveJob | undefined {
  const live = view.jobs[id] as LiveJob | undefined;
  if (live) return live;
  const queued = view.state?.queue.find((j) => j.entryId === id);
  if (!queued) return undefined;
  const step = queued.state === "queued" ? "queued" : (queued.step ?? "install");
  return { kind: queued.kind, step: step, percent: queued.percent };
}

/** The button's words for the step a job is on. */
export function stepLabel(job: LiveJob | undefined): string {
  if (!job) return t("app.step.queued");
  if (job.step === "download" && job.percent !== undefined)
    return t("app.step.downloadPct", { n: String(Math.round(job.percent)) });
  const key = "app.step." + job.step;
  return t(key) === key ? t("app.step.install") : t(key);
}

/** True once `busy` turned false with the app `installed` (the job just finished); the note it
 * shows then leaves by itself (its own animation), so nothing here keeps time. */
export function useJustDone(busy: boolean, installed: boolean): boolean {
  const was = useRef(busy);
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (was.current && !busy && installed) setDone(true);
    was.current = busy;
  }, [busy, installed]);
  return done;
}

/** The note in the top right corner once the app is in place. */
export function DoneNote(props: { entry: CatalogEntry }): VNode {
  return (
    <At x={1824 - 620} y={64} w={620} class="ap-note" layer>
      <AppIcon id={props.entry.id} name={props.entry.name} size={88} />
      <div>
        <b>
          <bdi>{t("app.ready", { name: props.entry.name })}</bdi>
        </b>
        <span>{t("app.readyBody")}</span>
      </div>
    </At>
  );
}

addCss(
  [
    // the note: its own small layer that only fades and rises
    ".ap-note{display:flex;align-items:center;padding:26px 30px;border-radius:" +
      String(ev.radius.panel) +
      "px;background:rgba(38,35,33,.94);box-shadow:0 30px 70px rgba(0,0,0,.55),inset 0 0 0 1px rgba(255,255,255,.07);animation:ap-note-in " +
      String(ev.ms.card) +
      "ms " +
      ev.ease +
      " both,ap-note-out " +
      String(ev.ms.card) +
      "ms " +
      ev.ease +
      " " +
      String(NOTE_MS) +
      "ms forwards}",
    "@keyframes ap-note-out{0%{opacity:1}100%{opacity:0;transform:translateY(-16px)}}",
    ".ap-note>div{min-width:0;margin-left:24px}",
    ".ap-note b{display:block;font-size:" +
      String(typeScale.body) +
      "px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
    ".ap-note span{display:block;margin-top:4px;font-size:" +
      String(typeScale.secondary) +
      "px;color:" +
      ev.muted +
      "}",
    "@keyframes ap-note-in{0%{opacity:0;transform:translateY(-16px)}100%{opacity:1;transform:none}}",
    "@media (prefers-reduced-motion:reduce){.ap-note{animation:ap-note-out 1ms linear " +
      String(NOTE_MS) +
      "ms forwards}}"
  ].join("\n")
);
