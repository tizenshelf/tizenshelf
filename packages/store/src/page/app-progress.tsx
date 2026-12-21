// SPDX-License-Identifier: GPL-3.0-only
// An install or update while it runs. The page is never left: the primary button shows the step in
// words with the download's real percent ("Downloading 40 %") and a bar along its bottom edge; the
// three stages sit under the buttons. Once the app is in place the button turns into Open.

import { h, type VNode } from "preact";
import { addCss } from "./css";
import { addStrings, t } from "./i18n";
import { Icon } from "./icons";
import type { LiveJob, StoreView } from "./state";
import { ev, move, type as typeScale } from "./tokens";

addStrings({
  "app.step.queued": "Waiting in line",
  "app.step.ready": "Getting ready",
  "app.step.download": "Downloading",
  "app.step.downloadPct": "Downloading {n} %",
  "app.stage.got": "Downloaded and checked",
  "app.step.verify": "Checking the file",
  "app.step.pack": "Packing for this TV",
  "app.step.sign": "Signing for this TV",
  "app.step.install": "Installing",
  "app.step.remove": "Removing"
});

/** The app's job: the live step from the event stream, else what the last /state said. */
export function jobOf(view: StoreView, id: string): LiveJob | undefined {
  const live = view.jobs[id] as LiveJob | undefined;
  const queued = view.state?.queue.find((j) => j.entryId === id);
  // (its turn came, and it has told no step of its own yet)
  if (live?.step === "queued" && queued?.state === "running") return { ...live, step: "ready" };
  if (live) return live;
  if (!queued) {
    // the TV took it, and the service that sent it has started anew since
    const app = view.state?.apps.find((a) => a.entryId === id);
    return app?.status === "installing"
      ? { kind: app.version ? "update" : "install", step: "install" }
      : undefined;
  }
  const step = queued.state === "queued" ? "queued" : (queued.step ?? "ready");
  return { kind: queued.kind, step: step, percent: queued.percent, asked: queued.asked };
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

/** The step in words without its percent: what Voice Guide hears, once a step (kit Spoken). */
export function stepWords(job: LiveJob | undefined): string {
  return stepLabel(job?.step === "download" ? { ...job, percent: undefined } : job);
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
  if (!job || job.step === "queued" || job.step === "ready") return 0;
  if (job.step === "download") return ((job.percent ?? 0) / 100) * 0.6;
  return job.step === "install" ? 0.9 : ["sign", "pack", "remove"].includes(job.step) ? 0.75 : 0.6;
}

/**
 * The three stages under the buttons: getting the file, signing it for this TV, installing. A stage
 * done has a tick, the current one is white, the next ones wait at 62 %.
 */
export function Stages(props: { job: LiveJob | undefined }): VNode {
  const step = props.job?.step ?? "queued";
  // before the first step none of them has begun
  const now =
    step === "ready"
      ? -1
      : step === "install" || step === "remove"
        ? 2
        : step === "sign" || step === "pack"
          ? 1
          : 0;
  const first =
    now > 0
      ? t("app.stage.got")
      : step === "queued"
        ? t("app.step.queued")
        : t("app.step." + (step === "verify" ? "verify" : "download"));
  return (
    <div class="ap-stages">
      {[
        first,
        t("app.step.sign"),
        t(step === "remove" ? "app.step.remove" : "app.step.install")
      ].map((label, i) => (
        <span key={String(i)} class={i < now ? "d" : i === now ? "n" : ""}>
          {i < now ? <Icon name="check" size={26} /> : null}
          {label}
        </span>
      ))}
    </div>
  );
}

addCss(
  [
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
    ".os-btn.f .ap-bar>i{background:" + ev.ink + "}"
  ].join("\n")
);
