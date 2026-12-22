// SPDX-License-Identifier: GPL-3.0-only
// The app page body (Evening). The first screen: icon, name, who made it and the summary; the
// buttons; the fact ribbon; the screenshots. The title of the next section peeks at the bottom,
// the one sign that there is more. The second screen is sections, each a stop for Down: what a
// person needs, what is new, the app's own words, what it can reach beside how it was checked,
// and its addresses for a phone. Everything scrolls under the top bar, over the app's art.

import { h, type VNode } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import type { AppView, PhoneLink, StoreState } from "./api";
import {
  CommunityConfirm,
  PhoneView,
  RemoveConfirm,
  ReplaceConfirm,
  ReportView,
  linksOf
} from "./app-extra";
import { Trust } from "./app-trust";
import { About, ChecksList, Effects, Needs, NewIn, ReachList, Ribbon, Row } from "./app-parts";
import { pictureOk, setBackdrop, sizeIcon, useFailedPictures } from "./art";
import { FullShot, Screenshots } from "./app-shots";
import "./community";
import {
  actionFor,
  asksFirst,
  installedApp,
  isPreview,
  refusedForKey,
  textsOf,
  versionOf,
  type Action
} from "./entry-info";
import { addCss } from "./css";
import { flipArrive, flipLeave } from "./flip";
import { focus } from "./focus";
import { Focusable, focusComing, registerDrawn } from "./focusable";
import { addStrings, t } from "./i18n";
import { Icon } from "./icons";
import { AppIcon, At, Button, Label, Spoken, iconState } from "./kit";
import { setBarHidden } from "./rail";
import { router } from "./router";
import { SELF_ID } from "./board-model";
import { ScrollArea, scrolled } from "./scroll";
import type { Failure, LiveJob, StoreView } from "./state";
import { JobBar, Stages, jobOf, stepLabel, stepWords } from "./app-progress";
import {
  TvSteps,
  failText,
  failTitle,
  notInstalled,
  refusedBy,
  tvFromRows,
  withdrawnAdvice
} from "./install-problem";
import { FailureReport } from "./report-failure";
import { failHelp, HelpCode } from "./help-link";
import { FRAME, ev, type as typeScale } from "./tokens";
import { liveRegions } from "./tv-settings";

addStrings({
  "app.kind.tizenbrew-mods": "Changes a website",
  "app.madeBy": "Made by {name}",
  "app.listedBy": "Listed by TizenShelf"
});

/** The page scrolls inside the safe area: it starts there, the header 156 px down the frame. */
const PAGE_TOP = FRAME.safeY;
const ICON = 160;

addCss(
  // The page, its rows of buttons and the strip are layers of their own from the start. Left to
  // the browser, a thing became a layer only while it moved (a button's fill and shadow at each
  // step of the focus, the icon as it arrives), and for that moment everything drawn after it
  // was split into layers too and merged again when the move ended: the page was drawn anew
  // both times, over a hundred tiles for one step of the focus and three times over while the
  // page opened. Now a move inside a row of buttons draws that row again and nothing else.
  ".ap,.ap-acts{will-change:transform}" +
    ".ap{padding:" +
    String(156 - PAGE_TOP) +
    "px " +
    String(ev.safe.x) +
    "px 24px}" +
    ".ap-hd{display:flex;align-items:flex-start}" +
    ".ap-hd>.os-appicon{flex:none;margin:6px 32px 0 0}" +
    "html[dir=rtl] .ap-hd>.os-appicon{margin:6px 0 0 32px}" +
    ".ap-tx{flex:1 1 auto;min-width:0;max-width:1100px}" +
    // two lines at most, by the stylesheet alone: no measuring while the page opens
    ".ap-tx h2{margin:0;font-size:" +
    String(typeScale.title) +
    "px;letter-spacing:-.03em;line-height:1.1;-webkit-line-clamp:2;word-wrap:break-word}" +
    // who made it, who listed it and what kind of app: each part whole, a part that does not fit
    // starts a line of its own. The hairline before each part lies outside the box for the first
    // part of a line
    ".ap-tx .dev{overflow:hidden;margin:8px 0 0;font-weight:500;color:" +
    ev.muted +
    "}" +
    ".ap-tx .dev>div{display:flex;flex-wrap:wrap;margin-left:-48px}" +
    ".ap-tx .dev .it{position:relative;display:flex;align-items:center;max-width:calc(100% - 48px);margin-left:24px;padding-left:24px;white-space:nowrap}" +
    ".ap-tx .dev .it:before{content:'';position:absolute;left:0;top:50%;width:1px;height:20px;margin-top:-10px;background:" +
    ev.sep +
    "}" +
    ".ap-tx .dev bdi{min-width:0;overflow:hidden;text-overflow:ellipsis}" +
    ".ap-tx .dev svg{flex:none;margin-right:8px;color:" +
    ev.passed +
    "}" +
    ".ap-tx .tag{max-width:900px;margin:12px 0 0;line-height:1.35;-webkit-line-clamp:2;color:" +
    ev.text2 +
    "}" +
    // the buttons, 16 px apart, under the header
    ".ap-acts{display:flex;margin-top:32px}" +
    // room for a lifted button's plate: 12 px clear of its neighbour (navigation rule)
    ".ap-acts>.os-btn+.os-btn{margin-left:32px}" +
    // the primary keeps one width while its words change through the steps
    ".ap-acts>.ap-pri{min-width:440px}" +
    // a problem or a withdrawn version: a row of its own, an amber glyph, never a box
    ".ap-warn{max-width:1300px;margin-top:24px}" +
    ".ap-warn .ap-r{border-top:0;padding-bottom:0}" +
    ".ap-warn ol{margin:12px 0 0;padding:0;list-style:none;counter-reset:s}" +
    ".ap-warn li{position:relative;margin-top:8px;padding-left:48px;font-size:" +
    String(typeScale.secondary) +
    "px;line-height:36px;color:" +
    ev.text2 +
    "}" +
    ".ap-warn li:before{counter-increment:s;content:counter(s);position:absolute;left:0;top:0;width:36px;text-align:center;font-weight:700}" +
    ".ap-end{margin-top:72px}" +
    // the help code at the end of a failure: the row's words keep their measure beside it
    ".ap-fail{display:flex;align-items:flex-start;max-width:1728px}" +
    ".ap-fail>.ap-r{flex:1 1 auto;max-width:1100px}" +
    ".ap-fail>.ap-help{margin-top:18px}"
);

/** Who made it: a confirmed author by name with a tick, else whom the catalog says and who listed it. */
function Maker(props: { entry: CatalogEntry }): VNode {
  const e = props.entry;
  const kind = e.kind === "tizenbrew-mods" ? t("app.kind.tizenbrew-mods") : null;
  return (
    <div class="dev">
      <div>
        <span class="it" data-trunc="1">
          {e.author.confirmed ? <Icon name="check" size={30} /> : null}
          <bdi>{e.author.confirmed ? e.author.name : t("app.madeBy", { name: e.author.name })}</bdi>
        </span>
        {e.author.confirmed || isPreview(e) ? null : <span class="it">{t("app.listedBy")}</span>}
        {kind ? <span class="it">{kind}</span> : null}
      </div>
    </div>
  );
}

/** A reason from the catalog, ended as a sentence. */
function sentence(text: string): string {
  return /[.!?]$/.test(text) ? text : text + ".";
}

type View = "main" | "confirm" | "replace" | "report" | "failure" | "phone" | "remove" | "shot";

/**
 * The page's views: a view opened from an item gives focus back to that item when it closes, and
 * the page is where it was scrolled to: both as it is drawn, so no other button lights up on the
 * way.
 */
function useViews(first: View): {
  view: View;
  open: (next: View) => void;
  back: (to?: string) => void;
  /** Where the page was scrolled to when a view opened. */
  off: { current: number };
} {
  const [view, setView] = useState<View>(first);
  const from = useRef<string | null>(null);
  const off = useRef(0);
  const open = (next: View): void => {
    from.current = focus.current();
    off.current = scrolled();
    // the page under it may have scrolled the top bar away; the view starts at the top
    setBarHidden(false);
    setView(next);
  };
  /** `to`: the item that gets the focus instead of the one the view was opened from. */
  const back = (to?: string): void => {
    if (to) from.current = to;
    focusComing(from.current);
    setView("main");
  };
  useLayoutEffect(() => {
    if (view !== "main" || from.current === null) return;
    registerDrawn();
    focus.set(from.current);
    focusComing(null);
    from.current = null;
  }, [view]);
  // (as it is drawn, with its items: a Back pressed at once closes the view, not the page)
  useLayoutEffect(() => {
    if (view === "main" || view === "shot") return;
    return router.pushBack(() => (back(), true));
  }, [view]);
  return { view: view, open: open, back: back, off: off };
}

/** The question the app's Install or Update asks before it runs; the page itself without one. */
function questionFor(state: StoreState, e: CatalogEntry): View {
  const action = actionFor(state, e.id);
  if (action === "update" && installedApp(state, e.id)?.otherKey) return "replace";
  return action === "install" && asksFirst(e) ? "confirm" : "main";
}

/** What the primary button acts on. */
interface Primary {
  entry: CatalogEntry;
  props: { state: StoreState; store: StoreView };
  action: Action;
  problem: string | undefined;
  failed: Failure | undefined;
  open: (next: View) => void;
  setExplain: (on: boolean) => void;
}

/** The app is there and up to date: a failed repair, or an update that is not offered any more. */
const cannotRetry = (action: Action, failed: Failure | undefined): boolean =>
  action === "open" && notInstalled(failed);

/** Runs the app's job again: after a failure, the job that failed; else install or update. */
function runJob(p: Primary): void {
  const api = p.props.store.api;
  const id = p.entry.id;
  if (!api) return;
  if (p.failed?.kind === "remove") void api.remove(id);
  else if (p.failed?.kind === "undo") void api.undo(id);
  else {
    const question = questionFor(p.props.state, p.entry);
    if (question !== "main") p.open(question);
    else if (p.action === "update") void api.update(id);
    else void api.install(id);
  }
}

function pressPrimary(p: Primary): void {
  const api = p.props.store.api;
  const dismiss = (): void => {
    if (p.failed) p.props.store.dismiss(p.entry.id);
  };
  if (api && cannotRetry(p.action, p.failed)) {
    void api.open(p.entry.id);
    return;
  }
  if (p.problem && refusedBy(p.problem)) {
    // checked again: once the TV takes the store's connection, the install runs
    if (!api) return;
    api.health().then(
      (rows) => {
        if (!tvFromRows(rows)) return;
        dismiss();
        p.setExplain(false);
        runJob(p);
      },
      () => undefined
    );
    return;
  }
  if (p.problem) {
    dismiss();
    runJob(p);
    return;
  }
  // the TV refuses the store's connection: the first Install says why instead of failing
  if ((p.action === "install" || p.action === "update") && p.props.state.health?.tv === false) {
    p.setExplain(true);
    return;
  }
  // The service opens it (a debugger-start mod through its own service, in one launch).
  if (api && p.action === "open") void api.open(p.entry.id);
  else if (p.action === "busy") {
    // (a second press of the same Install opens nothing)
    if (!jobOf(p.props.store, p.entry.id)?.asked) router.push("my-apps");
  } else runJob(p);
}

/** A view that takes the page until it closes; null for the page itself. */
function otherView(
  views: ReturnType<typeof useViews>,
  e: CatalogEntry,
  store: StoreView,
  installed: AppView | null,
  shots: { list: string[]; at: number },
  failed: Failure | undefined
): VNode | null {
  const api = store.api;
  const back = views.back;
  switch (views.view) {
    case "confirm":
      return (
        <CommunityConfirm
          entry={e}
          onCancel={back}
          onInstall={() => {
            back();
            if (api) void api.install(e.id);
          }}
        />
      );
    case "replace":
      return (
        <ReplaceConfirm
          entry={e}
          onCancel={back}
          onReplace={() => {
            back("app-primary");
            if (api) void api.update(e.id, true);
          }}
        />
      );
    case "report":
      return (
        <ReportView
          entry={e}
          version={installed ? installed.version : versionOf(e)}
          onClose={back}
        />
      );
    case "failure":
      return failed && store.state ? (
        <FailureReport
          entry={e}
          state={store.state}
          failed={failed}
          version={installed ? installed.version : versionOf(e)}
          onClose={back}
        />
      ) : null;
    case "phone":
      return <PhoneView entry={e} phone={phoneFor(store.state, e)} onClose={back} />;
    case "remove":
      return (
        <RemoveConfirm
          entry={e}
          onCancel={back}
          onRemove={() => {
            // Remove goes while the app is removed: the main button shows it, then is Install
            back("app-primary");
            if (api) void api.remove(e.id);
          }}
        />
      );
    case "shot":
      return <FullShot entry={e} shas={shots.list} index={shots.at} onClose={back} />;
    default:
      return null;
  }
}

function primaryLabel(
  busy: boolean,
  job: LiveJob | undefined,
  problem: string | undefined,
  action: Action,
  gone: boolean,
  failed: Failure | undefined
): string {
  if (busy) return stepLabel(job);
  if (gone) return t("common.install");
  if (cannotRetry(action, failed)) return t("common.open");
  if (problem) return t(refusedBy(problem) ? "settings.health.again" : "start.retry");
  return t("common." + action);
}

function appHeader(e: CatalogEntry): VNode {
  return (
    <div class="ap-hd">
      <AppIcon id={e.id} name={e.name} size={ICON} />
      <div class="ap-tx">
        <h2 class="os-clamp" data-trunc="1">
          <bdi>{e.name}</bdi>
        </h2>
        <Maker entry={e} />
        <div class="tag os-clamp" data-trunc="1">
          <bdi>{textsOf(e).summary}</bdi>
        </div>
        <Trust entry={e} />
      </div>
    </div>
  );
}

/** The update removed the app first, and the new version did not install. */
const isGone = (failed: Failure | undefined, installed: AppView | null): boolean =>
  failed?.kind === "update" && !installed;

/** A problem with the last job, or a version the catalog withdrew: a row under the buttons. */
function appWarning(
  name: string,
  problem: string | undefined,
  failed: Failure | undefined,
  installed: AppView | null,
  action: Action
): VNode | null {
  if (problem) {
    return (
      <div class="ap-warn ap-fail" role={liveRegions ? "alert" : undefined}>
        {refusedBy(problem) ? (
          <Row icon="warn" tone="w" title={t("tv.title")} detail={t("tv.body")}>
            <TvSteps />
          </Row>
        ) : (
          <Row
            icon="warn"
            tone="w"
            title={isGone(failed, installed) ? t("fail.gone", { name: name }) : failTitle(failed)}
            detail={failText(problem)}
          />
        )}
        <HelpCode url={failHelp(problem)} />
      </div>
    );
  }
  if (!installed?.withdrawn) return null;
  return (
    <div class="ap-warn" role={liveRegions ? "alert" : undefined}>
      <Row
        icon="warn"
        tone="w"
        title={t("withdrawn.title")}
        detail={
          <bdi>{sentence(installed.withdrawn) + " " + withdrawnAdvice(action === "update")}</bdi>
        }
      />
    </div>
  );
}

/** The phone page, where it can open this app: a preview is not in the phone's list. */
function phoneFor(state: StoreState | null, e: CatalogEntry): PhoneLink | null {
  return isPreview(e) ? null : (state?.phone ?? null);
}

/** The second screen: screenshots, needs, what is new, about, reach and checks, the end buttons. */
function appSections(
  e: CatalogEntry,
  phone: PhoneLink | null,
  installed: AppView | null,
  shots: string[],
  about: { open: boolean; show: () => void },
  open: (next: View) => void,
  openShot: (index: number) => void
): VNode[] {
  return [
    <Screenshots key="s" entry={e} shas={shots} onOpen={openShot} />,
    <Effects key="d" entry={e} />,
    <Needs key="n" entry={e} />,
    <NewIn key="w" entry={e} updateReady={installed?.updateVersion != null} now={Date.now()} />,
    <About key="a" entry={e} open={about.open} onOpen={about.show} />,
    <div key="l" class="ap-two">
      <ReachList entry={e} />
      <ChecksList entry={e} installedAt={installed?.installedAt} />
    </div>,
    <div key="e" class="ap-acts ap-end">
      {phone || linksOf(e).length > 0 ? (
        <Button
          id="app-phone"
          group="app-end"
          kind="secondary"
          label={t("app.phone")}
          onSelect={() => {
            open("phone");
          }}
        />
      ) : null}
      {isPreview(e) ? null : (
        <Button
          id="app-report-end"
          group="app-end"
          kind="secondary"
          label={t("settings.about.report")}
          onSelect={() => {
            open("report");
          }}
        />
      )}
    </div>
  ];
}

/**
 * The last job's failure, or the TV refusing the store's connection (`setExplain`): it stays, so
 * the failure can still be reported, until the job runs again; the primary button is its recovery.
 */
function useProblem(
  store: StoreView,
  id: string,
  busy: boolean
): { failed: Failure | undefined; problem: string | undefined; setExplain: (on: boolean) => void } {
  // the TV refuses the store's connection: the first Install says why instead of failing
  const [explain, setExplain] = useState(false);
  const failed = store.failed?.[id];
  const problem = busy ? undefined : (failed?.code ?? (explain ? "SDB_UNREACHABLE" : undefined));
  return { failed: failed, problem: problem, setExplain: setExplain };
}

/** The buttons under the header: the primary with its job's bar, Cancel or Remove, Report. */
function appActions(
  installed: AppView | null,
  busy: boolean,
  job: LiveJob | undefined,
  label: string,
  onPrimary: () => void,
  open: (next: View) => void,
  failed: Failure | undefined,
  preview: boolean,
  // only while it downloads: signing and the TV's install are not stopped halfway
  onCancel: (() => void) | null
): VNode {
  return (
    <div class="ap-acts">
      <Focusable
        id="app-primary"
        group="app-actions"
        initial
        class="os-btn pri ap-pri"
        onSelect={onPrimary}
      >
        <Label text={label} />
        {busy ? <JobBar job={job} /> : null}
      </Focusable>
      {onCancel ? (
        <Button
          id="app-cancel"
          group="app-actions"
          kind="secondary"
          label={t("community.cancel")}
          onSelect={onCancel}
        />
      ) : null}
      {installed && !busy ? (
        <Button
          id="app-remove"
          group="app-actions"
          kind="secondary"
          label={t("common.remove")}
          onSelect={() => {
            // the store's own removal has its own question, in Settings
            if (installed.entryId === SELF_ID)
              router.push("settings", { pane: "remove", ask: "1" });
            else open("remove");
          }}
        />
      ) : null}
      {preview ? null : (
        <Button
          id="app-report-btn"
          group="app-actions"
          kind="secondary"
          label={t(failed ? "report.title" : "settings.about.report")}
          onSelect={() => {
            open(failed ? "failure" : "report");
          }}
        />
      )}
    </div>
  );
}

/**
 * What Voice Guide hears of the app's job: each step once (not each percent), then how it ended.
 * Empty before the first job of the page.
 */
function useJobWords(
  name: string,
  busy: boolean,
  job: LiveJob | undefined,
  failed: boolean,
  // (a cancelled download ends with no failure, and nothing is installed)
  done: boolean
): string {
  const kind = useRef<string | null>(null);
  if (busy) {
    kind.current = job?.kind ?? "install";
    return stepWords(job);
  }
  if (kind.current === null) return "";
  if (failed)
    return t(
      kind.current === "remove"
        ? "box.notRemoved"
        : kind.current === "update"
          ? "box.notUpdated"
          : "box.notInstalled",
      { name: name }
    );
  return done && kind.current !== "undo" ? t("box.installed", { name: name }) : "";
}

/** The TV refused the update for its key while the page is open: the page asks at once. */
function useRefusal(refused: boolean, views: ReturnType<typeof useViews>): void {
  const known = useRef(refused);
  useEffect(() => {
    if (refused && !known.current && views.view === "main") views.open("replace");
    known.current = refused;
  }, [refused]);
}

export function AppParts(props: {
  entry: CatalogEntry;
  state: StoreState;
  store: StoreView;
  /** Draw the header first and the rest a frame later: opening the page then fits in a frame. */
  staged?: boolean;
  /** Opened to install or update an app that asks first: its question shows at once. */
  ask?: boolean;
}): VNode {
  const e = props.entry;
  const [rest, setRest] = useState(props.staged !== true);
  // the icon comes from the tile it was opened from, and goes back to it
  useLayoutEffect(() => {
    flipArrive(e.id, document.querySelector(".ap-hd .os-appicon"));
    return () => {
      flipLeave(e.id);
    };
  }, [e.id]);
  useEffect(() => {
    setRest(true);
  }, []);
  const views = useViews(props.ask ? questionFor(props.state, e) : "main");
  const [shot, setShot] = useState(0);
  const [aboutOpen, setAboutOpen] = useState(false);
  const shots = props.state.screenshots?.[e.id] ?? [];
  // the art prepared for the store, softened so the page reads over it; else (none, or it would
  // not load) the plain ground
  useFailedPictures();
  const heroArt = [e.art?.hero?.sha256].find(pictureOk);
  useEffect(() => {
    setBackdrop(heroArt ? e : null, "soft", heroArt);
  }, [e.id, heroArt]);
  // (an app reached from a list of rows: its icon's sized copy is made on the first visit)
  useEffect(() => {
    sizeIcon(e);
  }, [e.id, iconState(e.id)]);
  const installed = installedApp(props.state, e.id);
  const action = actionFor(props.state, e.id);
  const job = jobOf(props.store, e.id);
  const busy = action === "busy";
  const { failed, problem, setExplain } = useProblem(props.store, e.id, busy);
  const refused = refusedForKey(props.state, e.id);
  useRefusal(refused, views);
  const words = useJobWords(e.name, busy, job, problem !== undefined || refused, action === "open");
  const other = otherView(views, e, props.store, installed, { list: shots, at: shot }, failed);
  if (other) return other;
  const open = views.open;
  const primary = { entry: e, props, action, problem, failed, open, setExplain };
  const about = {
    open: aboutOpen,
    show: () => {
      setAboutOpen(true);
    }
  };
  const openShot = (i: number): void => {
    setShot(i);
    open("shot");
  };
  return (
    <div>
      <At x={0} y={PAGE_TOP} w={1920}>
        <ScrollArea
          max={ev.safe.bottom - PAGE_TOP}
          page
          start={views.off.current}
          hint=".ap-sec h3"
        >
          <div class="ap">
            {appHeader(e)}
            {appActions(
              installed,
              busy,
              job,
              primaryLabel(busy, job, problem, action, isGone(failed, installed), failed),
              () => {
                pressPrimary(primary);
              },
              open,
              // the failure shows (not while the job runs again)
              problem ? failed : undefined,
              isPreview(e),
              busy && job?.step === "download" && !job.asked
                ? () => {
                    void props.store.api?.cancel(e.id);
                  }
                : null
            )}
            {busy ? <Stages job={job} /> : null}
            {appWarning(e.name, problem, failed, installed, action)}
            <Ribbon entry={e} version={installed?.version} />
            {rest
              ? appSections(e, phoneFor(props.state, e), installed, shots, about, open, openShot)
              : null}
          </div>
        </ScrollArea>
      </At>
      <Spoken text={words} end={!busy} />
    </div>
  );
}
