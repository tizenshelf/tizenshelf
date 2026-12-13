// SPDX-License-Identifier: GPL-3.0-only
// An install or update while it runs, and the moment it is done. The page is never left: the
// primary button shows the step in words with the download's real percent ("Downloading 40 %")
// and a bar along its bottom edge; the three stages sit under the buttons. Once the app is in
// place a note in the top right corner says so for six seconds (then fades by its own
// animation) while the button turns into Open.

import { h, type VNode } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import { addCss } from "./css";
import { addStrings, t } from "./i18n";
import { Icon } from "./icons";
import { AppIcon, At } from "./kit";
import type { LiveJob, StoreView } from "./state";
import { ev, move, type as typeScale } from "./tokens";

addStrings({
  "app.step.queued": "Waiting in line",
  "app.step.download": "Downloading",
  "app.step.downloadPct": "Downloading {n} %",
  "app.stage.got": "Downloaded and checked",
  "app.step.verify": "Checking the file",
  "app.step.pack": "Packing for this TV",
  "app.step.sign": "Signing for this TV",
  "app.step.install": "Installing",
  "app.step.remove": "Removing",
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
  if (job.kind === "remove") return t("app.step.remove");
  if (job.step === "download" && job.percent !== undefined)
    return t("app.step.downloadPct", { n: String(Math.round(job.percent)) });
  const key = "app.step." + job.step;
  return t(key) === key ? t("app.step.install") : t(key);
}

/** The bar along the bottom edge of a primary button while its app's job runs. */
export function JobBar(props: { job: LiveJob | undefined }): VNode {
  return (
    <span class="ap-bar">
      <i
        style={{
          transform: "scaleX(" + String(jobShare(props.job)) + ")",
          // the download's percents come as fast as the bytes: each is drawn as it is, not chased
          transition: props.job?.step === "download" ? "none" : undefined
        }}
      />
    </span>
  );
}

/** How far the job is, 0 to 1, for the bar on the button: the download's percent, then the steps. */
export function jobShare(job: LiveJob | undefined): number {
  if (!job || job.step === "queued") return 0;
  if (job.step === "download") return ((job.percent ?? 0) / 100) * 0.6;
  return job.step === "install" ? 0.9 : job.step === "sign" || job.step === "pack" ? 0.75 : 0.6;
}

/**
 * The three stages under the buttons: getting the file, signing it for this TV, installing. A stage
 * done has a tick, the current one is white, the next ones wait at 62 %.
 */
export function Stages(props: { job: LiveJob | undefined }): VNode {
  const step = props.job?.step ?? "queued";
  const now = step === "install" ? 2 : step === "sign" || step === "pack" ? 1 : 0;
  const first =
    now > 0
      ? t("app.stage.got")
      : step === "queued"
        ? t("app.step.queued")
        : t("app.step." + (step === "verify" ? "verify" : "download"));
  return (
    <div class="ap-stages">
      {[first, t("app.step.sign"), t("app.step.install")].map((label, i) => (
        <span key={String(i)} class={i < now ? "d" : i === now ? "n" : ""}>
          {i < now ? <Icon name="check" size={26} /> : null}
          {label}
        </span>
      ))}
    </div>
  );
}

/** True once `busy` turned false with the app `installed` (the job just finished); the note it
 * shows then leaves by itself (its own animation), so nothing here keeps time. A removal is never
 * "done" so: the store's own ends with the store still listed. */
export function useJustDone(job: LiveJob | undefined, busy: boolean, installed: boolean): boolean {
  const installing = busy && job?.kind !== "remove";
  const was = useRef(installing);
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (was.current && !installing && installed) setDone(true);
    was.current = installing;
  }, [installing, installed]);
  return done;
}

/** The note in the top right corner once the app is in place. */
export function DoneNote(props: { entry: CatalogEntry }): VNode {
  return (
    <At x={1824 - 620} y={64} w={620} class="ap-note" layer>
      <div class="ap-in">
        <AppIcon id={props.entry.id} name={props.entry.name} size={88} />
        <div>
          <b>
            <bdi>{t("app.ready", { name: props.entry.name })}</bdi>
          </b>
          <span>{t("app.readyBody")}</span>
        </div>
      </div>
    </At>
  );
}

addCss(
  [
    // the note: its own small layer that only fades and rises. One animation per element (the
    // panel comes in, its holder goes out): two on one element are not run by the compositor.
    ".ap-in{display:flex;align-items:center;padding:26px 30px;border-radius:" +
      String(ev.radius.panel) +
      "px;background:rgba(38,35,33,.94);box-shadow:0 30px 70px rgba(0,0,0,.55),inset 0 0 0 1px rgba(255,255,255,.07);animation:ap-i " +
      String(ev.ms.card) +
      "ms " +
      ev.ease +
      " both}",
    // above the top bar, which comes later in the page: an overlay, the pill's end under it
    ".ap-note{z-index:1;animation:ap-o " +
      String(ev.ms.card) +
      "ms " +
      ev.ease +
      " " +
      String(NOTE_MS) +
      "ms forwards}",
    "@keyframes ap-o{0%{opacity:1}100%{opacity:0;transform:translateY(-16px)}}",
    ".ap-in>div{min-width:0;margin-left:24px}",
    ".ap-note b{display:block;font-size:" +
      String(typeScale.body) +
      "px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
    ".ap-note span{display:block;margin-top:4px;font-size:" +
      String(typeScale.secondary) +
      "px;color:" +
      ev.muted +
      "}",
    ".ap-stages{display:flex;flex-wrap:wrap;margin-top:20px;font-size:" +
      String(typeScale.secondary) +
      "px;font-weight:500;color:" +
      ev.muted +
      "}",
    ".ap-stages>span{display:inline-flex;align-items:center;margin-right:32px}",
    ".ap-stages>span>svg{margin-right:8px}",
    ".ap-stages .d,.ap-stages .n{color:" + ev.text + "}",
    // the bar along the primary button's bottom edge: it only scales, on a layer of its own for the
    // whole install, or each step's move would make and drop the layers around it
    ".ap-bar{position:absolute;left:20px;right:20px;bottom:8px;height:4px;border-radius:2px;background:rgba(255,255,255,.25)}",
    ".ap-bar>i{position:absolute;left:0;top:0;width:100%;height:100%;border-radius:2px;background:" +
      ev.text +
      ";transform-origin:0 0;will-change:transform;transition:" +
      move("transform", ev.ms.card) +
      "}",
    "html[dir=rtl] .ap-bar>i{transform-origin:100% 0}",
    ".os-btn.f .ap-bar{background:rgba(21,20,19,.18)}",
    ".os-btn.f .ap-bar>i{background:" + ev.ink + "}",
    "@keyframes ap-i{0%{opacity:0;transform:translateY(-16px)}100%{opacity:1;transform:none}}",
    "@media (prefers-reduced-motion:reduce){.ap-in{animation:none}.ap-note{animation:ap-o 1ms linear " +
      String(NOTE_MS) +
      "ms forwards}}"
  ].join("\n")
);
