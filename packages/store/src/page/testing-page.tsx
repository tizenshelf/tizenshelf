// SPDX-License-Identifier: GPL-3.0-only
// An app's page in Testing, round the large tile: what can be done with it, how it stands, and under
// that what the check found, a picture and the code for the pull request on the phone; or, for an
// app from a computer, its log. The words over it and the heading are the screen's own
// (testing-parts.tsx): they stay in sight while the page opens.
//
// It is drawn in two steps, the buttons with the key and the lower half a frame later, and comes in
// by fields of the ground that leave it or by parts that fade alone.

import { h, type ComponentChildren, type VNode } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import {
  JobLine,
  Stages,
  jobOf,
  jobShare,
  stepWords,
  useJobControl,
  useLanded,
  usePace
} from "./app-progress";
import { worksOn } from "./app-parts";
import { shotLabel } from "./app-shots";
import { addCss, tall } from "./css";
import { dayText, hostGroups, sizeText } from "./entry-info";
import { focus } from "./focus";
import { Focusable } from "./focusable";
import { LINES, Status, type StatusPart } from "./home-hero";
import { t } from "./i18n";
import { Icon } from "./icons";
import { failText, notInstalled, refusedBy } from "./install-problem";
import { At, Button, Spoken } from "./kit";
import { pictureUrl, whenDecoded } from "./picture";
import { accessFor, type Access } from "./privileges";
import { ScrollArea, showFocused } from "./scroll";
import { Qr, useQr } from "./search-qr";
import type { StoreView } from "./state";
import type { AppView, LogLine, Refusal, TestingState } from "./state-types";
import { findingsOf, unnamedHosts, type TestApp } from "./testing-model";
import { AT, Verdict } from "./testing-parts";
import {
  buildText,
  findingText,
  nextText,
  refusalText,
  triedText,
  verdictOf,
  whenText
} from "./testing-words";
import { Moves } from "./row-moves";
import { ev, FRAME, move } from "./tokens";

export const PULLS = "https://github.com/tizenshelf/tizenshelf-catalog/pull/";
/** The lower half's height, down to the edge of the safe area. */
const ROOM = ev.safe.bottom - AT.lower;
/** From the longest column of the details to what is under it, and from there to the line of facts. */
const FACTS_GAP = 48;

/** How many lines fit: one less after each look, while the box ends under `room` (large text, a
 *  long language). The box stands in an <At>, from whose top the room is counted. */
function useFitting(
  box: { current: HTMLElement | null },
  room: number,
  most: number,
  least: number
): number {
  const [fit, setFit] = useState({ room: room, lines: most });
  const lines = fit.room === room ? fit.lines : most;
  useLayoutEffect(() => {
    const el = box.current;
    if (el && lines > least && el.offsetTop + el.offsetHeight > room)
      setFit({ room: room, lines: lines - 1 });
  });
  return lines;
}

const comes = (name: string, ms: number, wait: number, ease: string): string =>
  name + " " + String(ms) + "ms " + ease + " " + String(wait) + "ms both";

addCss(
  [
    "@keyframes tg-in{from{opacity:0}to{opacity:1}}",
    "@keyframes tg-out{from{opacity:1}to{opacity:0}}",
    "@keyframes tg-up{from{transform:translateY(32px)}to{transform:none}}",
    ".tg-pri{min-width:440px}",
    // the buttons have layers of their own: a field of the ground leaves them
    ".tg-f{position:absolute;left:72px;top:450px;width:1330px;height:112px;background:" +
      ev.ground +
      ";opacity:0;will-change:opacity;animation:" +
      comes("tg-out", 120, 0, ev.fadeEase) +
      "}",
    ".tg-pg .hm-st,.tg-pg .ap-stages{animation:" + comes("tg-in", 160, 0, ev.fadeEase) + "}",
    ".tg-r{will-change:opacity,transform;animation:" +
      comes("tg-in", 160, 0, ev.fadeEase) +
      "," +
      comes("tg-up", 260, 0, ev.ease) +
      "}",
    ".tg-l>span{display:block;margin-top:10px;font-size:24px;line-height:1.35;color:rgba(245,245,247,.92);word-wrap:break-word}",
    ".tg-l>span.m,.tg-l>small{color:" + ev.muted + "}",
    ".tg-l>small{display:block;margin-top:14px;font-size:24px;line-height:1.35;word-wrap:break-word}",
    ".tg-l>b{display:block;font-weight:600;line-height:1.35}",
    ".tg-l>b.w{color:" + ev.attention + "}",
    // the way to the details: a row's plate round its words
    ".os-row.tg-d{display:inline-flex;align-items:center;margin-top:16px;margin-left:-20px;padding:4px 20px;border-radius:" +
      String(ev.radius.button) +
      "px;font-size:24px;line-height:40px;color:" +
      ev.muted +
      "}.os-row.tg-d.f{color:" +
      ev.text +
      "}.tg-d svg{margin-right:9px}",
    ".tg-sh{position:absolute;left:0;top:0;width:640px;height:360px;border-radius:20px;object-fit:cover;opacity:0;transition:opacity 200ms " +
      ev.fadeEase +
      "}.tg-sh.on{opacity:1}",
    ".tg-sb{position:relative;width:640px;height:360px;border-radius:20px;background:#1a1817;transition:" +
      move("transform", ev.ms.focus) +
      "}.tg-sb:after{content:'';position:absolute;left:0;top:0;right:0;bottom:0;border-radius:20px;box-shadow:" +
      ev.ring +
      ";opacity:0}.tg-sb.f{transform:scale(" +
      String(ev.lift.row) +
      ")}.tg-sb.f:after{opacity:1}",
    // the details open in place: the buttons leave, and what the check found moves up to the name
    ".tg-up{transition:" + move("opacity", 120, ev.fadeEase) + "}.tg-pg.more .tg-up{opacity:0}",
    ".tg-mv{position:absolute;left:0;top:0;width:1920px;height:0;will-change:transform;transition:" +
      move("transform", 340) +
      "}.tg-pg.more .tg-mv{transform:translateY(" +
      String(AT.details - AT.lower) +
      "px)}",
    ".tg-sm{max-width:1240px;line-height:1.35;text-align:left;word-wrap:break-word;color:" +
      ev.text2 +
      "}",
    // (its parts have their places on the screen: the area starts at the safe edge, and 1 px in)
    ".tg-pt{position:relative;margin-top:-" + String(FRAME.safeY + 1) + "px}",
    ".tg-pg.more .tg-l{max-width:560px}",
    ".tg-pg.more .tg-d svg{transform:rotate(180deg)}",
    ".tg-may{display:flex}.tg-may svg{flex:none;margin-top:.12em;margin-right:14px;color:" +
      ev.muted +
      "}",
    // (its line grows upwards into the room that the column leaves for it)
    ".tg-vd{position:absolute;left:0;top:0}",
    ".tg-ft .hm-st{flex-wrap:wrap}.tg-ft .hm-st>.x{flex:none;max-width:100%;white-space:normal;word-wrap:break-word}",
    ".tg-qr{font-size:24px;line-height:1.3;color:" + ev.muted + "}",
    ".tg-qr>b{display:block;margin-top:14px;font-weight:600;color:" + ev.mutedLit + "}",
    ".tg-qr>svg+span{display:block;margin-top:18px}",
    ".tg-y h3{margin:0;font-size:44px;font-weight:700;letter-spacing:-.02em;line-height:1.2}",
    ".tg-y p{margin:14px 0 0;max-width:1100px;line-height:1.35;color:" + ev.text2 + "}",
    // the log: a computer's words, left to right in every language
    ".tg-g{direction:ltr;text-align:start;margin-top:12px;font-size:24px;line-height:1.5;color:rgba(245,245,247,.8)}",
    ".tg-g>span{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
    ".tg-g em{display:inline-block;width:5.5em;font-style:normal;color:" + ev.muted + "}",
    ".tg-g .w,.tg-g .w em{color:" +
      ev.attention +
      "}.tg-g .w{font-weight:600}.tg-g .w em{font-weight:400}",
    ".tg-dt{font-size:24px;line-height:1.3;color:" + ev.mutedLit + "}",
    ".tg-dt b{display:block;margin:0 0 6px;font-size:32px;font-weight:600;color:" + ev.text + "}",
    ".tg-dt b+span+b{margin:8px 0}.tg-dt small{display:block;font-size:24px;color:" +
      ev.muted +
      "}",
    ".tg-dv h2{margin:0;" +
      tall() +
      ";font-size:68px;font-weight:700;letter-spacing:-.03em;line-height:1.1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
    "@media (prefers-reduced-motion:reduce){.tg-r{animation:" +
      comes("tg-in", 160, 0, ev.fadeEase) +
      "}}"
  ].join("\n")
);

/** What stands behind a waiting app's page: the pinned entry, once the service has opened it. */
export const pinned = (view: StoreView, id: string): CatalogEntry | null =>
  view.state?.previews?.find((e) => e.id === id) ?? null;

/** The code that opens the pull request on the phone: its plate and its words come with it. */
function PullCode(props: { pull: number; says: boolean }): VNode | null {
  const text = PULLS + String(props.pull);
  if (!useQr(text)) return null;
  return (
    <At x={1424} y={AT.lower + 4} w={400} class="tg-r tg-qr">
      <Qr text={text} size={248} />
      {props.says ? <b>{t("testing.phone")}</b> : null}
      <span>{t("testing.pull", { n: props.pull })}</span>
    </At>
  );
}

/** The app at work, fading in once it is decoded; OK shows it on the whole screen. */
function Shot(props: { sha: string; count: number; onOpen: () => void }): VNode {
  const ref = useRef<HTMLImageElement>(null);
  useLayoutEffect(() => {
    const img = ref.current;
    if (img)
      whenDecoded(img, () => {
        img.className = "tg-sh on";
      });
  }, [props.sha]);
  return (
    <At x={712} y={AT.lower + 4} w={640} h={360} class="tg-r">
      <Focusable
        id="tg-shot"
        group="tg-low"
        row
        class="tg-sb"
        label={shotLabel(0, props.count)}
        onSelect={props.onOpen}
      >
        <img ref={ref} class="tg-sh" alt="" src={pictureUrl(props.sha)} />
      </Focusable>
    </At>
  );
}

const Why = (props: { words: [string, string] }): VNode => (
  <At x={ev.safe.x} y={AT.lower + 20} w={1240} class="tg-r tg-y">
    <h3>{props.words[0]}</h3>
    <p>{props.words[1]}</p>
  </At>
);

function scanners(app: TestApp): string {
  // (only those that said something)
  return ["ClamAV", "OSV", "YARA"].concat(app.row?.card?.virustotal ? "VirusTotal" : []).join(", ");
}

/**
 * What the check found, under its heading (the screen's own line, testing-parts.tsx, until the
 * details are open: then its own, which scrolls with it). `since`: what is new comes before it.
 */
function Found(props: {
  app: TestApp;
  row: NonNullable<TestApp["row"]>;
  since: string[] | null;
  /** The details are open: all that was found, with the check's own words. */
  details: boolean;
  onDetails: () => void;
}): VNode {
  const { app, row, since, details } = props;
  const box = useRef<HTMLDivElement>(null);
  const most = useFitting(box, details ? Infinity : ROOM, 6, 3);
  const all = row.card ? findingsOf(row.card) : [];
  const reasons = details && row.card ? row.card.reasons : [];
  const verdict = verdictOf(row);
  // (the line that counts the rest takes the last one's place)
  const cut = details || all.length <= most ? all.length : most - 1;
  const found = all.length ? all.slice(0, cut).map(findingText) : [scanners(app)];
  const lines = !since ? found : since.concat(verdict.text, details && all.length ? found : []);
  return (
    <At
      x={ev.safe.x}
      y={AT.lower}
      w={584}
      class="tg-r"
      style={since ? undefined : { paddingTop: "1.44em" }}
    >
      {details && !since ? <Verdict part={verdict} class="tg-vd" /> : null}
      <div ref={box} class="tg-l">
        {since ? <b>{t("testing.since")}</b> : null}
        {lines.map((line, i) => (
          <span key={i} class={i === since?.length ? "m" : undefined}>
            {line}
          </span>
        ))}
        {(!since || details) && all.length > cut ? (
          <span class="m">{t("testing.more", { n: all.length - cut })}</span>
        ) : null}
        {/* (as the check wrote them, in English) */}
        {reasons.map((reason, i) => (
          <small key={"r" + String(i)} dir="ltr">
            {reason}
          </small>
        ))}
        <Focusable
          id="tg-details"
          group="tg-low"
          row
          class="os-row tg-d"
          open={details}
          onSelect={props.onDetails}
        >
          <Icon name="more" size={24} />
          {t("testing.details")}
        </Focusable>
      </div>
    </At>
  );
}

const clean = (host: string): string => "\u202a" + host + "\u202c";

/** The addresses its entry names, then those that only the test saw. */
function connectsTo(entry: CatalogEntry, unnamed: string[]): string[] {
  const seen = unnamed.concat(entry.observedHosts ?? []);
  const named = entry.hosts.includes("*")
    ? [t("testing.anyHost")]
    : hostGroups(entry).length > 0
      ? entry.hosts.map(clean)
      : [t("testing.noHosts")];
  return seen.length === 0
    ? named
    : named.concat(
        t("testing.inTest"),
        seen.filter((host, i) => seen.indexOf(host) === i).map(clean)
      );
}

/** The build in one line: version, size, licence, where it comes from, what scanned it. */
function factsOf(app: TestApp, entry: CatalogEntry | null, nothing: boolean): string[] {
  const build = app.row?.app;
  const source = entry?.source;
  return [
    build ? t("testing.version", { v: clean(build.version) }) : "",
    build ? sizeText(build.size) : "",
    entry?.license ?? "",
    source ? (source.type === "npm" ? source.package : "github.com/" + source.repo) : "",
    nothing && app.row?.card?.clamav === "clean" ? t("testing.clean", { names: scanners(app) }) : ""
  ].filter((fact) => fact !== "");
}

/** A permission: its sign as on the app's page, quiet, and the words in a column of their own. */
const may = (row: Access): VNode => (
  <span class="tg-may">
    <Icon name={row.icon} size={26} />
    <bdi>{row.title}</bdi>
  </span>
);

/** What the entry says, beside what the check found. A stranger's words stay plain text. */
function Beside(props: {
  app: TestApp;
  entry: CatalogEntry | null;
  /** The whole sentence about the app, when the page had it cut. */
  words: string;
  foot: Foot;
}): VNode {
  const { app, entry, words } = props;
  const { under, facts } = props.foot;
  const card = app.row?.card ?? null;
  const access = (entry?.privileges ?? []).map(accessFor);
  const connects = entry ? connectsTo(entry, card ? unnamedHosts(card) : []) : [];
  const column = (at: number, title: string, lines: ComponentChildren[]): VNode => (
    <At x={ev.safe.x + at * 584} y={AT.details} w={560} class="tg-r">
      <div class="tg-l">
        <b>{title}</b>
        {lines.map((line, i) => (
          <span key={i}>{line}</span>
        ))}
      </div>
    </At>
  );
  return (
    <div class="tg-dv">
      <At x={ev.safe.x} y={156} w={1728} class="tg-r">
        <h2 data-trunc="1">
          <bdi>{app.name}</bdi>
        </h2>
      </At>
      {/* (known once the service has opened it) */}
      {entry
        ? column(1, t("testing.may"), access.length ? access.map(may) : [t("testing.noAccess")])
        : null}
      {entry ? column(2, t("testing.connects"), connects) : null}
      {words ? (
        <At x={ev.safe.x} y={under} w={1728} class="tg-r">
          <div class="tg-sm" dir="auto">
            {words}
          </div>
        </At>
      ) : null}
      <At x={ev.safe.x} y={facts} w={1728} class="tg-r tg-ft">
        <Status
          parts={factsOf(app, entry, card !== null && findingsOf(card).length === 0).map(
            (text) => ({
              text: text
            })
          )}
        />
      </At>
    </div>
  );
}

// ---- the page ----

interface Act {
  label: string;
  press: () => void;
}

export interface PageProps {
  app: TestApp;
  view: StoreView;
  testing: TestingState | null;
  next: TestApp | null;
  /** The service could not open it: why. */
  refused: Refusal | null;
  onNext: () => void;
  onRemove: () => void;
  /** All that is known of it is open, in place. */
  details: boolean;
  onDetails: () => void;
  onShot: () => void;
  onBack: () => void;
  onAgain: () => void;
}

const warnPart = (text: string): StatusPart => ({ icon: "warn", tone: "w", text: text });
const onTv = (): StatusPart => ({ icon: "check", tone: "ok", text: t("app.onTv") });

/** Whether the page has the check's line as its heading (the screen draws it). */
export function headed(props: Pick<PageProps, "app" | "view" | "refused">): boolean {
  const { app, view } = props;
  const failed = !app.app && notInstalled(view.failed?.[app.id]);
  return (
    app.row?.card !== undefined &&
    app.row.card !== null &&
    !props.refused &&
    !(app.row.refused && !app.app) &&
    !failed &&
    !(app.app && app.update) &&
    !app.app?.trial?.answer &&
    app.adopted === undefined
  );
}

interface Now {
  acts: Act[];
  status: StatusPart[];
  why: [string, string] | null;
}

const nextAct = (p: PageProps): Act[] =>
  p.next ? [{ label: nextText(p.next), press: p.onNext }] : [];
const openAct = (p: PageProps, label: string): Act => ({
  label: label,
  press: () => {
    void p.view.api?.open(p.app.id);
  }
});
const removeAct = (p: PageProps): Act => ({
  label: t("common.remove"),
  press: p.onRemove
});
const installAct = (p: PageProps, label: string): Act => ({
  label: label,
  press: () => {
    void p.view.api?.install(p.app.id);
  }
});

/** The catalog took it: it stays with its data, and is the store's app now, or soon. */
function approvedNow(p: PageProps): Now {
  const at = p.app.adopted;
  return {
    acts: [openAct(p, t("common.open"))].concat(nextAct(p), removeAct(p)),
    status: [onTv()].concat(at ? { text: t("testing.sinceDay", { day: whenText(at) }) } : []),
    why: [
      t(at === undefined ? "testing.approvedSoon" : "testing.approved"),
      t("testing.approvedText")
    ]
  };
}

/** The store has an app of its id that cannot take its place: this one gets no updates. */
function apartNow(p: PageProps, tried: StatusPart): Now {
  return {
    acts: [removeAct(p), openAct(p, t("common.open"))],
    status: [onTv(), tried],
    why:
      p.app.apart === "maker"
        ? [t("refuse.gone"), failText("TRIAL_OTHER_APP")]
        : [t("testing.approved"), ""]
  };
}

/** Its pull request was closed: it may stay, but nothing new comes. */
function closedNow(p: PageProps, tried: StatusPart, at: string): Now {
  const keep: Act = {
    label: t("testing.keep"),
    press: () => {
      void p.view.api?.testingKeep(p.app.id);
      p.onBack();
    }
  };
  return {
    acts: [removeAct(p), keep],
    status: [onTv(), tried],
    why: [t("testing.closed"), t("testing.closedText", { day: dayText(at) })]
  };
}

/** An app that is tried on this TV. */
function triedNow(p: PageProps, mine: AppView): Now {
  const { app, view } = p;
  const answer = mine.trial?.answer;
  const tried: StatusPart = { text: triedText(mine.installedAt) };
  if (answer?.what === "approved" && app.apart) return apartNow(p, tried);
  if (app.adopted !== undefined || answer?.what === "approved") return approvedNow(p);
  if (answer && !mine.trial?.kept) return closedNow(p, tried, answer.at);
  const status = [onTv(), tried, { text: t("testing.notYet") }];
  if (app.update) {
    const failure = view.failed?.[app.id];
    const failed = failure && notInstalled(failure);
    const update: Act = {
      label: t("testing.tryNew"),
      press: () => {
        void view.api?.update(app.id);
      }
    };
    return {
      acts: [update, openAct(p, t("common.open")), removeAct(p)],
      status: failed ? [warnPart(t("fail.title")), tried] : status,
      why: failed ? [t("fail.title"), failText(failure.code)] : null
    };
  }
  return {
    acts: [openAct(p, t("common.open"))].concat(nextAct(p), removeAct(p)),
    status: status,
    why: null
  };
}

/** The buttons and the state: what this app needs of the person now. */
function nowOf(p: PageProps): Now {
  const { app, view } = p;
  if (app.app) return triedNow(p, app.app);
  const row = app.row;
  const next = nextAct(p);
  const back: Act = { label: t("common.back"), press: p.onBack };
  const since: StatusPart[] = row?.opened
    ? [{ text: t("testing.waiting", { day: whenText(row.opened) }) }]
    : [];
  const refused = p.refused ?? row?.refused ?? null;
  if (refused) {
    const again: Act = { label: t("testing.checkAgain"), press: p.onAgain };
    // (waiting changes nothing for a TV that is too old)
    const acts = refused.code === "TRIAL_NEEDS_TIZEN" ? next : next.concat(again);
    return {
      acts: acts.length ? acts : [back],
      status: [warnPart(t("testing.cannot"))].concat(since),
      why: refusalText(refused, row?.blocked)
    };
  }
  const failure = view.failed?.[app.id];
  if (failure && notInstalled(failure))
    return {
      acts: [installAct(p, t("start.retry"))].concat(next),
      status: [warnPart(t("fail.title"))].concat(since),
      why: refusedBy(failure.code)
        ? [t("tv.title"), t("tv.body")]
        : [
            t("fail.title"),
            // (the same file fails the same way again)
            failure.code === "PACK_INVALID" ? t("refuse.failedText") : failText(failure.code)
          ]
    };
  const facts = row?.app ?? pinnedFacts(pinned(view, app.id));
  return {
    acts: row ? [installAct(p, t("testing.try"))].concat(next) : next.concat(back),
    status: [{ text: t("testing.notYet") } as StatusPart].concat(
      since,
      facts ? [{ text: sizeText(facts.size) }, { text: worksOn(facts.minTizen) }] : []
    ),
    why: null
  };
}
const pinnedFacts = (e: CatalogEntry | null): { size: number; minTizen: string } | null =>
  e && { size: e.artifact.size, minTizen: e.minTizen };

/** True from the frame after the first one: the lower half is drawn then. */
export function useSecond(key: string): boolean {
  const [drawn, setDrawn] = useState("");
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      setDrawn(key);
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [key]);
  return drawn === key;
}

/** Buttons in one row, the first one wide; their ids stay as their words change. */
export function Acts(props: {
  acts: Act[];
  wide?: boolean;
  lead?: VNode;
  from?: number;
  /** The app they are about: those of another app are there at once. */
  of?: string;
}): VNode {
  return (
    <At x={ev.safe.x} y={LINES.buttons} w={1300}>
      <Moves
        class="os-acts"
        drawn={[props.lead ? "job" : ""].concat(props.acts.map((a) => a.label)).join("|")}
        of={props.of}
      >
        {props.lead}
        {props.acts.map((a, i) => (
          <Button
            key={"b" + String(i)}
            id={"tg-b-" + String(i + 1)}
            group="tg-acts"
            kind={i === 0 ? "primary" : "secondary"}
            initial={i === (props.from ?? 0)}
            class={i === 0 && props.wide !== false && !props.lead ? " tg-pri" : ""}
            label={a.label}
            onSelect={a.press}
          />
        ))}
      </Moves>
    </At>
  );
}

/** The job's line in place of the first button; what to press beside it. `build`: a computer's. */
function useBusy(
  p: PageProps,
  build?: number
): { line: VNode; acts: Act[]; stages: VNode; words: string } | null {
  const { app, view } = p;
  const job = jobOf(view, app.id);
  const landed = useLanded(app.id, job !== undefined, app.app);
  const control = useJobControl(app.id, job, view.api?.cancel);
  const ms = usePace(jobShare(job));
  // the app opens by itself when nobody left its page: the TV shows it as the job ends
  const began = useRef("");
  if (job && job.kind !== "remove") began.current = app.id;
  useEffect(() => {
    if (job || landed || began.current === "") return;
    const mine =
      began.current === app.id && app.app !== null && !notInstalled(view.failed?.[app.id]);
    began.current = "";
    // (a computer's build is opened by the service)
    if (mine && view.api && app.row) void view.api.open(app.id);
  }, [job === undefined, landed, app.id]);
  if (!job && !landed) return null;
  const stops = job && ["queued", "ready", "download"].includes(job.step) && job.kind !== "remove";
  const acts: Act[] = control.stop
    ? [
        { label: control.label, press: control.press },
        { label: t("app.stop"), press: control.stop }
      ]
    : stops
      ? [{ label: t("community.cancel"), press: control.press }]
      : p.next
        ? [{ label: nextText(p.next), press: p.onNext }]
        : [{ label: t("common.back"), press: p.onBack }];
  return {
    line: <JobLine key="line" job={job} asks={control.stop !== null} ms={ms} landed={landed} />,
    acts: acts,
    stages:
      build && job?.kind !== "remove" ? (
        <Status parts={[{ text: t("pc.build", { n: String(build) }) }]} />
      ) : (
        <Stages job={landed ? { kind: "install", step: "install" } : job} />
      ),
    words: job ? stepWords(job) : ""
  };
}

/** What the new build has that the tried one had not. */
function sinceOf(app: TestApp): string[] | null {
  if (!app.app || !app.update) return null;
  const now = app.row?.app?.version ?? "";
  const old = app.app.version;
  return [
    t(old === now ? "testing.sameVersion" : "testing.versions", { v: clean(now), old: clean(old) })
  ];
}

interface Foot {
  /** Under the longest column: the whole sentence, if the page had it cut. */
  under: number;
  /** Under that: the line of facts. */
  facts: number;
  /** Where that line ends. */
  end: number;
}
/** What stands where with the details open. */
function useFoot(box: { current: HTMLElement | null }, details: boolean): Foot {
  const [foot, setFoot] = useState<Foot>({ under: 0, facts: 0, end: 0 });
  useLayoutEffect(() => {
    if (!details || !box.current) return;
    const words = box.current.querySelector<HTMLElement>(".tg-sm");
    const ends = Array.from(box.current.querySelectorAll<HTMLElement>(".tg-l")).map(
      (column) => AT.details + column.offsetTop + column.offsetHeight
    );
    const line = box.current.querySelector<HTMLElement>(".tg-ft");
    const under = Math.max(...ends) + FACTS_GAP;
    const facts = under + (words ? words.offsetHeight + FACTS_GAP : 0);
    const end = facts + (line?.offsetHeight ?? 0) + FACTS_GAP / 2;
    if (under !== foot.under || facts !== foot.facts || end !== foot.end)
      setFoot({ under, facts, end });
  });
  return foot;
}

/** The app's sentence, if the page over the buttons has no room for all of it. */
function useCutWords(details: boolean): string {
  const [words, setWords] = useState("");
  useLayoutEffect(() => {
    const line = document.querySelector<HTMLElement>(".tg-w p");
    const cut = line !== null && line.scrollHeight > line.clientHeight + 1;
    setWords(details && cut ? line.textContent : "");
  }, [details]);
  return words;
}

/** Under the buttons: why it cannot be tried or how it was answered, else what the check found. */
function Lower(props: { page: PageProps; why: [string, string] | null }): VNode {
  const { why } = props;
  const { app, view, details, onDetails, onShot } = props.page;
  const pull = app.row?.pull ?? app.app?.trial?.pull;
  const shots = view.state?.screenshots?.[app.id] ?? [];
  const answer = app.app?.trial?.answer;
  const code = pull !== undefined && app.adopted === undefined && answer?.what !== "approved";
  const box = useRef<HTMLDivElement>(null);
  const words = useCutWords(details);
  const foot = useFoot(box, details);
  // the button that opened the details glides under all that was found: a long list ends below the
  // screen, and the page goes on just as far as shows it
  useEffect(() => {
    const part = box.current;
    const glide = part?.querySelector(".tg-mv");
    if (!details || !part || !glide) return;
    const from = part.getBoundingClientRect();
    const at =
      (glide.getBoundingClientRect().top - from.top) / (from.width / part.offsetWidth || 1);
    showFocused(focus, AT.details - AT.lower - at);
  }, [details, words, foot.end]);
  const all = (
    <div ref={box} class="tg-pt" style={{ height: details ? foot.end : FRAME.h - 1 }}>
      {why ? (
        <Why words={why} />
      ) : app.row?.card ? (
        <div class="tg-mv">
          <Found
            app={app}
            row={app.row}
            since={sinceOf(app)}
            details={details}
            onDetails={onDetails}
          />
        </div>
      ) : null}
      {details ? <Beside app={app} entry={pinned(view, app.id)} words={words} foot={foot} /> : null}
      {!why && !details && shots.length > 0 ? (
        <Shot sha={shots[0]} count={shots.length} onOpen={onShot} />
      ) : null}
      {code && !details ? <PullCode pull={pull} says={answer === undefined} /> : null}
    </div>
  );
  // (closed, the page has the whole screen and does not scroll)
  return (
    <At x={0} y={FRAME.safeY} w={1920}>
      <ScrollArea max={(details ? ev.safe.bottom : FRAME.h) - FRAME.safeY} page idle={!details}>
        {all}
      </ScrollArea>
    </At>
  );
}

/** The buttons, and under them the state or, while a job runs, its steps. */
function Upper(props: {
  id: string;
  acts: Act[];
  status: StatusPart[];
  busy: ReturnType<typeof useBusy>;
}): VNode {
  const { id, busy } = props;
  return (
    <div class="tg-up">
      <Acts acts={busy ? busy.acts : props.acts} lead={busy?.line} of={id} />
      <i key={"f-" + id} class="tg-f" />
      <At key={busy ? "stages" : "st-" + id} x={ev.safe.x} y={LINES.status} w={1300}>
        {busy ? busy.stages : <Status parts={props.status} />}
      </At>
      <Spoken text={busy?.words ?? ""} />
    </div>
  );
}

/** The page of an app that waits, or that is tried. */
export function TrialPage(props: PageProps): VNode {
  const { app } = props;
  const busy = useBusy(props);
  const { acts, status, why } = nowOf(props);
  const lower = useSecond(app.id);
  return (
    <div class={"tg-pg" + (props.details ? " more" : "")}>
      <Upper id={app.id} acts={acts} status={status} busy={busy} />
      {lower ? <Lower key={app.id + (why ? "w" : "")} page={props} why={why} /> : null}
    </div>
  );
}

// ---- a computer's app ----

/** A line that a person should see: an error, or what the app itself called one. */
const bad = (line: LogLine): boolean => line.level === "error" || line.level === "warn";

function Log(props: { lines: LogLine[] }): VNode {
  const box = useRef<HTMLDivElement>(null);
  const most = useFitting(box, ROOM, 7, 4);
  return (
    <At x={ev.safe.x} y={AT.lower} w={1256} class="tg-r">
      <b style={{ fontWeight: 600 }}>{t("pc.log")}</b>
      <div ref={box} class="tg-g">
        {props.lines.slice(-most).map((line, i) => (
          <span key={i} class={bad(line) ? "w" : undefined} data-trunc="1">
            <em>{new Date(line.at).toTimeString().slice(0, 8)}</em>
            {line.text}
          </span>
        ))}
      </div>
      {props.lines.length ? null : <span class="tg-qr">{t("pc.noLog")}</span>}
    </At>
  );
}

function DevTools(props: { address: string; until: string }): VNode {
  const left = Math.max(1, Math.round((Date.parse(props.until) - Date.now()) / 60000));
  return (
    <At x={1424} y={AT.lower} w={400} class="tg-r tg-dt">
      <b>{t("pc.left", { n: String(left) })}</b>
      <span>{t("pc.inspect")}</span>
      <b>
        <bdi dir="ltr">{props.address}</bdi>
      </b>
      <small>{t("pc.risk")}</small>
    </At>
  );
}

/** What is wrong with the last build, in the words that help here. */
const wrongText = (code: string, n: number): string =>
  (code === "INSTALL_REFUSED_PLATFORM" ? t("pc.platform") : failText(code)) +
  (n > 0 ? " " + t("pc.stays", { n: String(n) }) : "");

/** Opens and closes the app's DevTools; `failed`: the code of why it did not open. */
function useDevTools(p: PageProps): {
  act: Act;
  failed: string;
  dev?: { port: number; until: string };
} {
  const { app, view } = p;
  const [failed, setFailed] = useState("");
  const dev = view.state?.devtools?.[app.id];
  // (the minutes left are read again twice a minute)
  const [, again] = useState(0);
  useEffect(() => {
    if (!dev) return;
    const timer = setInterval(() => {
      again((n) => n + 1);
    }, 30000);
    return () => {
      clearInterval(timer);
    };
  }, [dev?.port]);
  return {
    act: {
      label: t(dev ? "pc.devtoolsClose" : "pc.devtools"),
      press: () => {
        setFailed("");
        view.api?.devtools(app.id, !dev).then(undefined, (e: unknown) => {
          setFailed((e as { code?: string }).code ?? "DEVTOOLS_FAILED");
        });
      }
    },
    failed: failed,
    dev: dev
  };
}

function buildStatus(app: TestApp, connected: string, failed: boolean): StatusPart[] {
  const n = app.app?.counter ?? 0;
  if (failed)
    return [warnPart(t("pc.notIn", { n: String(n + 1) }))].concat(
      connected ? { text: t("pc.connected", { name: "\u2068" + connected + "\u2069" }) } : []
    );
  if (!app.app) return [{ text: t("pc.build", { n: "1" }) }];
  return [onTv(), { text: buildText(n, app.app.installedAt) }, { text: t("pc.save") }];
}

/** The page of an app that comes from a computer: a build arrives, opens, and says what it does. */
export function BuildPage(props: PageProps & { host: string; connected: string }): VNode {
  const { app, view, testing } = props;
  const n = app.app?.counter ?? 0;
  const busy = useBusy({ ...props, next: null }, n + 1);
  const lower = useSecond(app.id);
  const tools = useDevTools(props);
  const failure = view.failed?.[app.id];
  const failed = failure && notInstalled(failure) ? failure.code : "";
  const acts: Act[] = !app.app
    ? [{ label: t("common.back"), press: props.onBack }]
    : failed
      ? [openAct(props, t("pc.openBuild", { n: String(n) })), removeAct(props)]
      : [openAct(props, t("common.open")), tools.act, removeAct(props)];
  const status = tools.failed
    ? [warnPart(failText(tools.failed))]
    : buildStatus(app, props.connected, failed !== "");
  return (
    <div class="tg-pg">
      <Upper id="build" acts={acts} status={status} busy={busy} />
      {lower && failed ? <Why words={[t("pc.wrong"), wrongText(failed, n)]} /> : null}
      {lower && !failed && app.app ? (
        <Log lines={(testing?.log ?? []).filter((line) => line.app === app.id)} />
      ) : null}
      {lower && !failed && tools.dev ? (
        <DevTools address={props.host + ":" + String(tools.dev.port)} until={tools.dev.until} />
      ) : null}
    </div>
  );
}
