// SPDX-License-Identifier: GPL-3.0-only
// An install or update while it runs, on Home and on the app's page alike. Where the wide button
// was, a plain line says the step, with the download's percent and a thin bar; the button beside it
// is the same one, still with the focus: Cancel while the file downloads, which asks first, then
// the way to My apps. The large picture (room.tsx) fills with the same share at the same pace.

import { h, type VNode } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { addCss } from "./css";
import { addStrings, t } from "./i18n";
import { Icon } from "./icons";
import { Label } from "./kit";
import { RunLine } from "./loading";
import type { RoomState } from "./room";
import { router } from "./router";
import type { LiveJob, StoreView } from "./state";
import { Moves } from "./row-moves";
import { ev } from "./tokens";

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
  "app.step.remove": "Removing",
  "app.stage.signed": "Signed",
  "app.canLeave": "You can leave this page.",
  "app.stopAsk": "Stop the download?",
  "app.keepOn": "Keep installing",
  "app.stop": "Stop"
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

/** How far the download is, 0 to 1; null while nobody knows how long the step takes. */
export function jobShare(job: LiveJob | undefined): number | null {
  if (job && ["queued", "ready"].includes(job.step)) return 0;
  return job?.step === "download" && job.percent !== undefined ? job.percent / 100 : null;
}

/** The time between two reports, at most: the fill takes as long, so it never stands and jumps. */
const PACE = { least: 100, most: 400 };
/** How long the fill takes to the share now told: as long as the last report was in coming. */
export function usePace(share: number | null): number {
  const last = useRef({ share: share, at: 0, ms: PACE.least });
  if (last.current.share !== share) {
    const now = Date.now();
    const ms = Math.max(PACE.least, Math.min(PACE.most, now - last.current.at));
    last.current = { share: share, at: now, ms: ms };
  }
  return last.current.ms;
}

/** For so long the line says "Installed" before the button takes its place. */
const LANDED = 420;
/**
 * A job of `id` put the app on the TV a moment ago: it ended, and the TV has another copy than
 * before it (`counter`, which each install raises). Not after one that was refused or stopped.
 */
export function useLanded(id: string, busy: boolean, app: { counter: number } | null): boolean {
  const counter = app?.counter;
  const last = useRef({ id: id, busy: busy, before: counter, until: 0 });
  const [, again] = useState(0);
  const now = Date.now();
  const was = last.current.id === id ? last.current : null;
  const ended = was?.busy === true && !busy && counter !== undefined && counter !== was.before;
  last.current = {
    id: id,
    busy: busy,
    before: busy && was ? was.before : counter,
    until: ended ? now + LANDED : was && !busy ? was.until : 0
  };
  const landed = now < last.current.until;
  useEffect(() => {
    if (!landed) return;
    const timer = setTimeout(() => {
      again(Date.now());
    }, LANDED);
    return () => {
      clearTimeout(timer);
    };
  }, [landed]);
  return landed;
}

/**
 * The large picture and its light while `job` runs: dark, filling from the bottom with the
 * download, whole once the file is there, and in full light when the app is. After a failed
 * install (`failed`) it is dark again.
 */
export function jobRoom(job: LiveJob | undefined, failed: boolean, ms: number): Partial<RoomState> {
  if (failed) return { light: 0.1, cover: 0, ms: 320 };
  if (!job || job.kind === "remove") return { light: 1 };
  if (!["queued", "ready", "download"].includes(job.step)) return { light: 0.62, ms: 400 };
  const share = jobShare(job) ?? 0;
  return { light: 0.22 + 0.4 * share, cover: share, ms: share > 0 ? ms : 240 };
}

/** jobRoom for the app a screen shows; as its job ends well, the light comes up slowly. */
export function useJobRoom(
  id: string,
  job: LiveJob | undefined,
  failed: boolean,
  ms: number
): Partial<RoomState> {
  const had = useRef("");
  useEffect(() => {
    had.current = job ? id : "";
  });
  const room = jobRoom(job, failed, ms);
  return !job && !failed && had.current === id ? { ...room, ms: 700 } : room;
}

export interface JobControl {
  /** The words of the button beside the line, and what it does. */
  label: string;
  press: () => void;
  /** The person is asked whether to stop: the second button. */
  stop: (() => void) | null;
}

/** The button beside a running job. */
export function useJobControl(
  id: string,
  job: LiveJob | undefined,
  cancel: ((id: string) => Promise<void>) | undefined
): JobControl {
  // (signing and the TV's own install are not stopped halfway)
  const can = job?.step === "download" && job.kind !== "remove" && cancel !== undefined;
  const [asks, setAsks] = useState(false);
  useEffect(() => {
    setAsks(false);
  }, [can, id]);
  if (can && asks)
    return {
      label: t("app.keepOn"),
      press: () => {
        setAsks(false);
      },
      stop: () => {
        setAsks(false);
        void cancel(id);
      }
    };
  const starts = job?.step === "ready" && job.kind !== "remove";
  return {
    label: t(can || starts ? "community.cancel" : "rail.myApps"),
    press: () => {
      if (can) setAsks(true);
      // (a second press of the same Install opens nothing)
      else if (!starts && !job?.asked) router.push("my-apps");
    },
    stop: null
  };
}

/**
 * The dark over a small icon while its app is on the way: it leaves upwards with the download, as
 * the large picture's does (room.tsx). A box slides up while the dark in it slides down as much, so
 * the chip cuts a plain rectangle.
 */
export function Cover(props: { share: number; size: number; radius: number; ms: number }): VNode {
  const { share, size } = props;
  const at = (px: number): Record<string, string> => ({
    transform: "translateY(" + String(px) + "px)",
    transitionDuration: String(props.ms) + "ms"
  });
  return (
    <span class={"job-c" + (share > 0 ? " go" : "")}>
      <i style={at(-share * size)}>
        <b style={{ ...at(share * size), borderRadius: String(props.radius) + "px" }} />
        {share > 0.02 ? <em /> : null}
      </i>
    </span>
  );
}

/** The thin bar; it runs while nobody knows how long the step takes (`share` null). */
export function Bar(props: { share: number | null; ms: number; width: number }): VNode {
  const { share, width } = props;
  // (one line for all steps: the fill and the light that runs fade into each other on it)
  const ran = useRef({ now: false, times: 0 });
  const last = useRef(0);
  const runs = share === null;
  if (runs && !ran.current.now) ran.current.times += 1;
  ran.current.now = runs;
  if (!runs) last.current = share;
  const at = last.current;
  return (
    <span class="job-b" style={{ width: width }}>
      {/* (a layer of its own from the first percent on, not from the key that asked) */}
      <i
        class={(at > 0 && at < 1 ? "go" : "") + (runs ? " no" : "")}
        style={{
          transform: "scaleX(" + String(at) + ")",
          transitionDuration: String(props.ms) + "ms,240ms"
        }}
      />
      {ran.current.times > 0 ? (
        <b key={String(ran.current.times)} class={runs ? "" : "no"}>
          <RunLine width={width} />
        </b>
      ) : null}
    </span>
  );
}

/** The step in words, the download's percent and the thin bar; `asks`: the question instead. */
export function JobLine(props: {
  job: LiveJob | undefined;
  asks?: boolean;
  ms: number;
  /** It is over, and the app is there. */
  landed?: boolean;
}): VNode {
  const share = props.landed ? 1 : jobShare(props.job);
  const words = props.landed ? t("common.installed") : stepWords(props.job);
  const counts = share !== null && props.job?.step === "download" && !props.asks;
  return (
    <div class="ap-line" data-own="1">
      <Moves class="w" drawn={[props.asks ? "ask" : words, String(counts)].join("|")}>
        <Label text={props.asks ? t("app.stopAsk") : words} />
        {counts ? <b data-k="percent">{String(Math.round(share * 100)) + " %"}</b> : null}
      </Moves>
      <Bar share={share} ms={props.ms} width={LINE} />
    </div>
  );
}
const LINE = 440;

/**
 * The three stages under the line: getting the file, signing it for this TV, installing. A stage
 * done has a tick, the current one is white, the next ones wait.
 */
export function Stages(props: { job: LiveJob | undefined }): VNode {
  const step = props.job?.step ?? "queued";
  if (step === "remove" || props.job?.kind === "remove")
    return <div class="ap-stages">{t("app.canLeave")}</div>;
  // before the first step none of them has begun
  const now = ["queued", "ready"].includes(step)
    ? -1
    : ["download", "verify"].includes(step)
      ? 0
      : ["sign", "pack"].includes(step)
        ? 1
        : 2;
  const words = [
    t(now > 0 ? "app.stage.got" : "app.step." + (step === "verify" ? "verify" : "download")),
    t(now > 1 ? "app.stage.signed" : "app.step.sign"),
    t("app.step.install")
  ];
  return (
    <Moves class="ap-stages" drawn={words.join("|") + String(now)}>
      {words.map((label, i) => (
        <span key={String(i)} data-k={"s" + String(i)} class={i < now ? "d" : i === now ? "n" : ""}>
          {i < now ? <Icon name="check" size={26} /> : null}
          <span>{label}</span>
        </span>
      ))}
      {now === 2 ? (
        <span data-k="leave" class="n">
          <span>{t("app.canLeave")}</span>
        </span>
      ) : null}
    </Moves>
  );
}

addCss(
  [
    ".ap-line{flex:none;width:" + String(LINE) + "px;height:78px;margin-right:32px}",
    ".os-acts>.ap-line{margin-right:0}",
    // (larger text grows upwards, and its lowest letters keep their room over the line)
    ".ap-line .w{display:flex;align-items:baseline;height:calc(10px + 1.5em);margin-top:calc(48px - 1.5em);padding-top:9px;box-sizing:border-box;font-weight:600;color:" +
      ev.text +
      "}",
    // (the label's room for tall letters goes over the line: its words stand on the percent's baseline)
    ".ap-line .w>.os-mq{flex:1 1 auto;min-width:0;top:0;margin-top:-.4em}",
    ".ap-line b{flex:none;min-width:88px;font-weight:600;text-align:right}",
    ".job-b{position:relative;display:block;height:4px;border-radius:2px;overflow:hidden;background:" +
      ev.sep +
      "}",
    ".job-b>i,.job-b>b{position:absolute;left:0;top:0;width:100%;height:100%}",
    ".job-b>i{background:" +
      ev.text +
      ";transform-origin:0 0;transition:transform 200ms linear,opacity 240ms " +
      ev.fadeEase +
      "}",
    ".job-b>b{animation:mv-in 240ms " +
      ev.fadeEase +
      ";transition:opacity 240ms " +
      ev.fadeEase +
      "}",
    ".job-b>.no{opacity:0}.job-b>.no i{animation-play-state:paused}.job-b .os-run{height:100%;border-radius:0;background:none}",
    ".job-b>i.go{will-change:transform}",
    "html[dir=rtl] .job-b>i{transform-origin:100% 0}",
    // (less motion: the fill still moves, it is what is told)
    "@media (prefers-reduced-motion:reduce){.ev .job-b>i{transition:transform 200ms linear!important}}",
    ".job-c,.job-c>i,.job-c b{position:absolute;left:0;top:0;width:100%;height:100%}",
    ".job-c>i{overflow:hidden}.job-c>i,.job-c b{transition:transform 200ms linear}",
    // (layers of their own from the first percent on, not from the key that asked)
    ".job-c.go>i,.job-c.go b{will-change:transform}",
    ".job-c b{background:rgba(13,12,11,.8)}",
    ".job-c em{position:absolute;left:0;right:0;bottom:0;height:2px;background:rgba(255,255,255,.5)}",
    "@media (prefers-reduced-motion:reduce){.ev .job-c>i,.ev .job-c b{transition:transform 200ms linear!important}}",
    ".ap-stages{display:flex;flex-wrap:wrap;min-height:32px;font-size:24px;font-weight:600;color:rgba(245,245,247,.62)}",
    ".ap-stages>span{display:inline-flex;align-items:center;margin-right:34px;white-space:nowrap}",
    ".ap-stages>span>svg{margin-right:9px}",
    ".ap-stages .d{color:rgba(245,245,247,.82)}.ap-stages .n{color:" + ev.text + "}"
  ].join("\n")
);
