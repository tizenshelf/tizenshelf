// SPDX-License-Identifier: GPL-3.0-only
// The app page body. The first screen is Home's, formed around the same large picture (room.tsx):
// the name makes room for who made it, the buttons and the status keep their places, and the facts
// and the screenshots stand where Home has its shelf. The second screen is sections, each a stop
// for Down: what a person needs, what is new, the app's own words, what it can reach beside how it
// was checked, and its addresses for a phone. Everything scrolls under the top bar.

import { h, type VNode } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import type { AppView, PhoneLink, StoreState, TvRefusal } from "./api";
import {
  CommunityConfirm,
  PhoneView,
  RemoveConfirm,
  ReplaceConfirm,
  ReportView,
  linksOf
} from "./app-extra";
import { warningOf } from "./app-trust";
import { About, ChecksList, Effects, Needs, NewIn, ReachList, Ribbon } from "./app-parts";
import { sizeIcon, useFailedPictures } from "./art";
import { FullShot, Screenshots } from "./app-shots";
import "./community";
import {
  dayText,
  actionFor,
  asksFirst,
  canInstallAgain,
  installedApp,
  isPreview,
  refusedForKey,
  refusedText,
  versionOf,
  type Action
} from "./entry-info";
import { addCss, tall } from "./css";
import { focus } from "./focus";
import { phoneText } from "./search-qr";
import { Focusable, focusComing, registerDrawn } from "./focusable";
import { addStrings, t } from "./i18n";
import { At, Button, Label, Spoken, iconState } from "./kit";
import { checkedPart, LINES, Status, Words, type StatusPart } from "./home-hero";
import { setBarHidden } from "./rail";
import { scrollRoom, setRoom, type RoomState } from "./room";
import { router } from "./router";
import { SELF_ID } from "./board-model";
import { ScrollArea, scrolled, showFocused } from "./scroll";
import type { Failure, LiveJob, StoreView } from "./state";
import {
  JobLine,
  Stages,
  jobOf,
  useJobRoom,
  jobShare,
  stepWords,
  useJobControl,
  useLanded,
  usePace,
  type JobControl
} from "./app-progress";
import {
  StepList,
  failText,
  failTitle,
  notInstalled,
  refusal,
  refusedBy,
  withdrawnAdvice
} from "./install-problem";
import { FailureReport } from "./report-failure";
import { failHelp, HelpCode, tvHelp } from "./help-link";
import { FRAME, ev, move, type as typeScale } from "./tokens";
import { Moves } from "./row-moves";
import { liveRegions } from "./tv-settings";

addStrings({
  "app.kind.tizenbrew-mods": "Changes a website",
  "app.onTv": "On this TV",
  "trust.preview": "Not in the catalog: nobody has reviewed this entry.",
  "trust.pull": "Not in the catalog: pull request #{n}, not approved yet.",
  "app.madeBy": "Made by {name}",
  "app.listedBy": "Listed by TizenShelf",
  "phone.more": "More apps"
});

/** The page scrolls from here to the frame's foot. */
const PAGE_TOP = FRAME.safeY;

addCss(
  // The page, its rows of buttons and the strip are layers of their own from the start. Left to
  // the browser, a thing became a layer only while it moved (a button's fill and shadow at each
  // step of the focus, the icon as it arrives), and for that moment everything drawn after it
  // was split into layers too and merged again when the move ended: the page was drawn anew
  // both times, over a hundred tiles for one step of the focus and three times over while the
  // page opened. Now a move inside a row of buttons draws that row again and nothing else.
  ".ap-acts,.rest .ap-acts>.os-btn:after{will-change:transform}.rest .ap-acts>.os-btn:before{will-change:transform,opacity}" +
    // (a button's shadow is drawn at its lifted size and shown smaller, all but clear, until the
    // focus comes: a TV draws nothing that is wholly clear, and drew it in the key's own frame.
    // Once the remote rests: the opening has no time for it)
    ".ap-acts>.os-btn:before{left:-3%;top:-3%;right:-3%;bottom:-3%}" +
    ".ap-acts>.os-btn:not(.f):before{transform:scale(.943)}.rest .ap-acts>.os-btn:not(.f):before{visibility:visible;opacity:.001}.ap-acts>.os-btn.f:before{transform:none}" +
    ".ap{padding:0 " +
    String(ev.safe.x) +
    "px 24px}" +
    // Home's lines at Home's places (home-hero.tsx)
    ".ap-wd{position:relative;height:" +
    String(LINES.words - PAGE_TOP) +
    "px}" +
    // who made it, who listed it and what kind of app: each part whole, a part that does not fit
    // starts a line of its own. The hairline before each part lies outside the box for the first
    // part of a line
    ".ap-mk{overflow:hidden;margin:0 0 -3px;" +
    tall("12px") +
    ";line-height:1.35;font-weight:500;color:" +
    ev.muted +
    ";will-change:opacity,transform}" +
    ".ap-mk>div{display:flex;flex-wrap:wrap;margin-left:-48px}" +
    ".ap-mk .it{position:relative;display:flex;align-items:center;max-width:calc(100% - 48px);margin-left:24px;padding-left:24px;white-space:nowrap}" +
    ".ap-mk .it:before{content:'';position:absolute;left:0;top:50%;width:1px;height:20px;margin-top:-10px;background:" +
    ev.sep +
    "}" +
    // (under a name of two lines it keeps to one, and the maker's name gives way: the words stay
    // under the top bar at the largest text size)
    ".hm-tx h2.l~.ap-mk>div{flex-wrap:nowrap}.hm-tx h2.l~.ap-mk .it{flex:none}.hm-tx h2.l~.ap-mk .it:first-child{flex:0 1 auto;min-width:0}" +
    ".ap-mk bdi{min-width:0;overflow:hidden;text-overflow:ellipsis;" +
    tall() +
    "}" +
    ".ap-acts{display:flex}" +
    ".ap-wd+.ap-acts{margin-top:" +
    String(LINES.buttons - LINES.words) +
    "px}" +
    // room for a lifted button's plate: 12 px clear of its neighbour (navigation rule)
    ".ap-acts>.os-btn+.os-btn{margin-left:32px}" +
    // the primary keeps one width while its words change through the steps
    ".ap-acts>.ap-pri{min-width:440px}" +
    ".ap-st{max-width:1300px;min-height:" +
    String(LINES.below - LINES.status) +
    "px;padding-top:" +
    String(LINES.status - LINES.buttons - 78) +
    "px}" +
    ".ap-low,.ap-sh{will-change:opacity,transform}" +
    // the page forms around the picture: its parts come up into their places as the screen opens,
    // and go the same way (each from where it stands: a Back on the way turns them round)
    parts(".ap-mk", 80, 200, 260) +
    parts(".ap-low", 80, 200, 300) +
    parts(".ap-sh", 120, 220, 340) +
    ".ap.pre .ap-mk{opacity:0;transform:translateY(12px)}" +
    ".ap.pre .ap-low{opacity:0;transform:translateY(32px)}" +
    ".ap.pre .ap-sh{opacity:0;transform:translateY(48px)}" +
    '.os-scr.gone[data-held="1"]{transform:none}' +
    // (without screenshots the sections stand in sight, where the row's cards were: each comes and
    // goes with the page, but not again as a view over the page closes)
    ".ap-sh:empty~.ap-sec,.ap-sh:empty~.ap-two>.ap-sec{will-change:opacity}" +
    ".ap.new>.ap-sh:empty~.ap-sec,.ap.new>.ap-sh:empty~.ap-two>.ap-sec{animation:os-ld-in 160ms ease-out backwards}" +
    // (a picture drawn on this visit is a canvas, a layer by itself: the pictures fade one by one)
    // (its text goes at once: Home's words stand where a scrolled page had it)
    ".gone .ap .ap-low,.gone .ap-sh:empty~.ap-sec,.gone .ap-sh:empty~.ap-two>.ap-sec{opacity:0;transition:none}" +
    ".gone .ap .ap-shot:before,.gone .ap .ap-shot>span,.gone .ap-pic canvas,.gone .ap-pic img,.gone .ap-pic b,.gone .ap-pic s{opacity:0;transition:" +
    move("opacity", 120, ev.fadeEase) +
    "}" +
    ".gone .hm-tx .ap-mk,.gone .hm-tx p{opacity:0;transition:" +
    move("opacity", 100, ev.fadeEase) +
    "}.gone .hm-tx h2,.gone .ap-acts,.gone .hm-st{opacity:0;transition:none}" +
    "@media (prefers-reduced-motion:reduce){.ev .ap-mk,.ev .ap-low,.ev .ap-sh,.gone .ap-pic canvas,.gone .ap-pic img{transition-duration:160ms,0s!important;transition-delay:0s!important}}" +
    // what went wrong, in the room of the facts and the screenshots
    ".ap-why{position:relative;min-height:364px;margin-top:36px;padding-right:500px;animation:os-ld-in 240ms ease-out 120ms backwards,ap-up 300ms " +
    ev.ease +
    " 120ms backwards}" +
    "@keyframes ap-up{from{transform:translateY(24px)}to{transform:none}}" +
    ".ap-why h3{margin:0;font-size:44px;line-height:1.2;font-weight:700;letter-spacing:-.02em}" +
    ".ap-why p{margin:12px 0 0;max-width:900px;line-height:1.4;color:" +
    ev.text2 +
    "}" +
    // (its steps are seen whole)
    ".ap-why.tv p{max-width:none}" +
    // (each part a stop of the focus with a title, which lights as a section's does)
    ".ap-tv+.ap-tv{margin-top:36px}.ap-tv h3{color:" +
    ev.muted +
    "}.ap-tv.f h3{color:" +
    ev.text +
    "}.ap-tv+.ap-tv h3{font-size:" +
    String(typeScale.body) +
    "px;line-height:1.4;letter-spacing:0}" +
    ".ap-why .ap-help{position:absolute;right:0;top:0;width:400px!important}" +
    ".ap-why ol{margin:20px 0 0;padding:0;list-style:none;counter-reset:s}" +
    ".ap-why li{position:relative;margin-top:12px;padding-left:56px;line-height:1.4;color:" +
    ev.text2 +
    "}" +
    ".ap-why li:before{counter-increment:s;content:counter(s);position:absolute;left:0;top:0;width:36px;text-align:center;font-weight:700}" +
    ".ap-end{margin-top:72px}" +
    // a view over the page and the page after it come as a screen does
    ".ap-v{position:absolute;left:0;top:0;width:1920px;height:1080px;animation:os-in " +
    String(ev.ms.enter) +
    "ms " +
    ev.ease +
    " backwards}@media (prefers-reduced-motion:reduce){.ap-v{animation:none}}"
);

/** A part comes in by `at` ms after the page: its fade and its way up. */
function parts(sel: string, at: number, fade: number, up: number): string {
  const wait = " " + String(at) + "ms";
  return (
    sel +
    "{transition:" +
    move("opacity", fade, ev.fadeEase) +
    wait +
    "," +
    move("transform", up) +
    wait +
    "}"
  );
}

/** Who made it: a confirmed author by name with a tick, else whom the catalog says and who listed it. */
function Maker(props: { entry: CatalogEntry }): VNode {
  const e = props.entry;
  const kind = e.kind === "tizenbrew-mods" ? t("app.kind.tizenbrew-mods") : null;
  return (
    <div class="ap-mk">
      <div>
        <span class="it" data-trunc="1">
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
 * way. `first`: the question that another screen opened the page with; Back goes to that screen.
 */
function useViews(first: View): {
  view: View;
  open: (next: View) => void;
  back: (to?: string) => void;
  /** No to a question: the page, or the screen that asked. */
  leave: () => void;
  /** The class of the page's box, if a view took its place before: it comes as a screen does. */
  shell: string | undefined;
  /** Where the page was scrolled to when a view opened. */
  off: { current: number };
} {
  const [view, setView] = useState<View>(first);
  const from = useRef<string | null>(null);
  const off = useRef(0);
  const over = useRef(false);
  const asked = useRef(first !== "main");
  const open = (next: View): void => {
    asked.current = false;
    over.current = next !== "shot";
    from.current = focus.current();
    off.current = scrolled();
    // the page under it may have scrolled the bar and the picture away; the view starts at the top
    setBarHidden(false);
    scrollRoom(false);
    setView(next);
  };
  /** `to`: the item that gets the focus instead of the one the view was opened from. */
  const back = (to?: string): void => {
    asked.current = false;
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
    return router.pushBack(() => !asked.current && (back(), true));
  }, [view]);
  return {
    view: view,
    open: open,
    back: back,
    leave: () => {
      router.back();
    },
    off: off,
    shell: over.current ? "ap-v" : undefined
  };
}

/** The question the app's Install, Update or Install again asks before it runs; the page itself without one. */
function questionFor(state: StoreState, e: CatalogEntry): View {
  const action = actionFor(state, e.id);
  if (refusal(state)) return "main";
  const over = action === "update" || canInstallAgain(state, e.id);
  if (over && installedApp(state, e.id)?.otherKey) return "replace";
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
  control: JobControl;
}

/** The app is there and up to date: a failed repair, or an update that is not offered any more. */
const cannotRetry = (action: Action, failed: Failure | undefined): boolean =>
  action === "open" && notInstalled(failed);

/** Runs the app's job again: after a failure, the job that failed; else install or update. */
function runJob(p: Primary): void {
  const api = p.props.store.api;
  const id = p.entry.id;
  if (!api) return;
  const kind = p.failed?.kind;
  const other = kind === "remove" || kind === "undo";
  const question = other ? "main" : questionFor(p.props.state, p.entry);
  if (question !== "main") {
    p.open(question);
    return;
  }
  if (p.failed) p.props.store.dismiss(id);
  if (kind === "remove") void api.remove(id);
  else if (kind === "undo") void api.undo(id);
  else if (p.action === "update") void api.update(id);
  else void api.install(id);
}

function pressPrimary(p: Primary): void {
  const api = p.props.store.api;
  if (api && cannotRetry(p.action, p.failed)) {
    void api.open(p.entry.id);
    return;
  }
  if (p.problem && refusedBy(p.problem)) {
    // (the answer reaches the page as an event: the reason goes, and the button is Install)
    api?.tv().catch(() => undefined);
    return;
  }
  if (p.problem) {
    runJob(p);
    return;
  }
  // The service opens it (a debugger-start mod through its own service, in one launch).
  if (api && p.action === "open") void api.open(p.entry.id);
  else if (p.action === "busy") p.control.press();
  else runJob(p);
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
          onCancel={views.leave}
          onInstall={() => {
            back();
            if (failed) store.dismiss(e.id);
            if (api) void api.install(e.id);
          }}
        />
      );
    case "replace":
      return (
        <ReplaceConfirm
          entry={e}
          onCancel={views.leave}
          onReplace={() => {
            back("app-primary");
            if (failed) store.dismiss(e.id);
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
      return <PhoneView entry={e} onClose={back} />;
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

/** The main button's words; null without one: this TV cannot run the app. */
function primaryLabel(
  problem: string | undefined,
  action: Action,
  gone: boolean,
  failed: Failure | undefined
): string | null {
  if (action === "none") return null;
  if (gone) return t("common.install");
  if (cannotRetry(action, failed)) return t("common.open");
  if (problem) return t(refusedBy(problem) ? "settings.health.again" : "start.retry");
  return t("common." + action);
}

/** This is the store's own page, and its main button would open the store. */
const isStoreOpen = (
  id: string,
  action: Action,
  problem: string | undefined,
  failed: Failure | undefined
): boolean =>
  id === SELF_ID && action === "open" && (problem === undefined || cannotRetry(action, failed));

interface Beside {
  id: string;
  label: string;
  run: () => void;
}

/**
 * The button beside the main one: Open while an update waits (the store itself is open), or Install
 * again beside Open.
 */
function besideMain(
  props: Primary["props"],
  e: CatalogEntry,
  views: ReturnType<typeof useViews>
): Beside | null {
  const api = props.store.api;
  if (actionFor(props.state, e.id) === "update" && e.id !== SELF_ID)
    return { id: "app-open", label: t("common.open"), run: () => void api?.open(e.id) };
  if (!canInstallAgain(props.state, e.id) || refusal(props.state)) return null;
  return {
    id: "app-again",
    label: t("common.again"),
    run: () => {
      const question = questionFor(props.state, e);
      if (question !== "main") {
        views.open(question);
        return;
      }
      if (props.store.failed?.[e.id]) props.store.dismiss(e.id);
      void api?.update(e.id);
    }
  };
}

/** What is true of the app now, in one line: on the TV, or how it was checked and what to know. */
function statusOf(
  e: CatalogEntry,
  installed: AppView | null,
  failed: string | null,
  again: boolean
): StatusPart[] {
  if (failed !== null) return [{ icon: "warn", tone: "w", text: failed }];
  if (installed?.withdrawn) return [{ icon: "warn", tone: "w", text: t("withdrawn.title") }];
  if (again && installed?.otherKey) return [{ text: t("app.otherKey") }];
  if (installed?.status === "installed") {
    const there: StatusPart = { icon: "check", tone: "ok", text: t("app.onTv") };
    return installed.needsNewerTv ? [there, { text: t("refuse.newest") }] : [there];
  }
  const checked = checkedPart(e);
  if (isPreview(e)) checked.text = e.pull ? t("trust.pull", { n: e.pull }) : t("trust.preview");
  // (a person looked at this version, not only at its listing)
  else if (e.badge !== "community" && e.rollout.approvedBy === "human")
    checked.text += " " + dayText(e.rollout.mergedAt);
  const warning = warningOf(e);
  return warning ? [checked, { icon: "warn", tone: "w", text: warning }] : [checked];
}

/** The update removed the app first, and the new version did not install. */
const isGone = (failed: Failure | undefined, installed: AppView | null): boolean =>
  failed?.kind === "update" && !installed;

/** A cause in one sentence, and what to do about it. (The full stop in "Tizen 5.0" ends none.) */
function twoParts(text: string): [string, string] {
  const at = /(\.\s+|\u3002\s*)(?=\S)/.exec(text);
  return at ? [text.slice(0, at.index), text.slice(at.index + at[0].length)] : [text, ""];
}

/**
 * Why the last job failed or what to do about a version the catalog withdrew, where the facts and
 * the screenshots were: the cause in large words, then what to do, and help on the phone.
 */
function Reason(props: {
  name: string;
  problem: string | undefined;
  gone: boolean;
  installed: AppView | null;
  update: boolean;
}): VNode {
  const { problem, installed } = props;
  const [cause, act] = problem
    ? props.gone
      ? [t("fail.gone", { name: props.name }), failText(problem)]
      : twoParts(failText(problem))
    : // (the status over it says that it was withdrawn)
      [sentence(installed?.withdrawn ?? ""), withdrawnAdvice(props.update)];
  return (
    <div class="ap-why" role={liveRegions ? "alert" : undefined}>
      <div>
        <h3>
          <bdi>{cause}</bdi>
        </h3>
        {act ? (
          <p>
            <bdi>{act}</bdi>
          </p>
        ) : null}
      </div>
      {problem ? <HelpCode url={failHelp(problem)} size={200} /> : null}
    </div>
  );
}

/**
 * The TV refuses the store: how a person ends that, in the same place. The steps can be longer than
 * the screen, so they are stops on the way down the page; OK on one asks the TV again (`onAgain`).
 */
function Refused(props: { tv: TvRefusal | null; onAgain: () => void }): VNode {
  const restart = props.tv?.restart === true;
  // (the TV takes the store now: the steps go, and the focus with them to the main button)
  useLayoutEffect(
    () => () => {
      if (focus.current()?.startsWith("app-tv")) focus.set("app-primary");
    },
    []
  );
  return (
    <div class="ap-why tv" role={liveRegions ? "alert" : undefined}>
      <Focusable id="app-tv" group="app-tv" class="ap-tv" onSelect={props.onAgain}>
        <h3>{t("tv.title")}</h3>
        {restart ? (
          [<p key="w">{t("health.needs-restart")}</p>, <p key="r">{t("tv.step4")}</p>]
        ) : (
          <StepList count={4} tv={props.tv} />
        )}
      </Focusable>
      {restart ? (
        <Focusable id="app-tv-again" group="app-tv-again" class="ap-tv" onSelect={props.onAgain}>
          <h3>{t("tv.again")}</h3>
          <StepList count={3} />
        </Focusable>
      ) : null}
      <HelpCode url={tvHelp(props.tv)} size={200} />
    </div>
  );
}

/** The phone page, where it can bring this app to the TV: a preview is not in the phone's list. */
function phoneFor(state: StoreState | null, e: CatalogEntry): PhoneLink | null {
  return isPreview(e) || actionFor(state, e.id) === "none" ? null : (state?.phone ?? null);
}

const ON_PHONE = "app-on-phone";
/**
 * The code that opens this app on a phone, in the picture's place: its button brings it and takes
 * it away. It goes too when the focus leaves the button, and when a phone has used it.
 */
function usePhoneCode(
  link: PhoneLink | null,
  e: CatalogEntry
): { text?: string; line?: string; press: (() => void) | null } {
  // (the app and the count of phones it was asked for: another of either, and it is gone)
  const key = e.id + " " + String(link?.paired);
  const [asked, setAsked] = useState("");
  const on = asked === key;
  useEffect(() => {
    if (!on) return undefined;
    return focus.onChange((now) => {
      if (now !== ON_PHONE) setAsked("");
    });
  }, [on]);
  if (!link) return { press: null };
  const press = (): void => {
    setAsked(on ? "" : key);
  };
  return on
    ? {
        text: phoneText(link) + "/" + e.id,
        line: t("app.phoneScan", { name: e.name }),
        press: press
      }
    : { press: press };
}

/** The second screen: needs, what is new, about, reach and checks, the end buttons. */
function appSections(
  e: CatalogEntry,
  installed: AppView | null,
  about: { open: boolean; show: () => void },
  failed: boolean,
  open: (next: View) => void
): VNode[] {
  return [
    <Effects key="d" entry={e} />,
    <Needs key="n" entry={e} />,
    <NewIn key="w" entry={e} updateReady={installed?.updateVersion != null} now={Date.now()} />,
    <About key="a" entry={e} open={about.open} onOpen={about.show} />,
    <div key="l" class="ap-two">
      <ReachList entry={e} />
      <ChecksList entry={e} installedAt={installed?.installedAt} />
    </div>,
    <div key="e" class="ap-acts ap-end">
      {linksOf(e).length > 0 ? (
        <Button
          id="app-phone"
          group="app-end"
          kind="secondary"
          label={t("app.links")}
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
          label={t(failed ? "report.title" : "settings.about.report")}
          onSelect={() => {
            open(failed ? "failure" : "report");
          }}
        />
      )}
    </div>
  ];
}

interface Problem {
  /** The last job's failure, when that is the reason. */
  failed?: Failure;
  problem?: string;
  /** The TV refuses the store: nothing of the app's (its picture stays as it is). */
  refused?: boolean;
  /** What the status line says of it. */
  line: string | null;
}

/**
 * Why the app cannot be installed or updated now, before anybody presses, or why its last job
 * failed: that stays, so it can still be reported, until the job runs again. The primary button is
 * its recovery.
 */
function problemOf(store: StoreView, e: CatalogEntry, action: Action): Problem {
  if (action === "none") return { line: refusedText(e) };
  const failed = store.failed?.[e.id];
  const tv = store.state?.tv;
  if (action === "busy") return { failed: failed, line: null };
  const refused = refusedBy(failed?.code);
  // (a TV that takes the store broke off once: that is no refusal)
  const code = refused && tv?.takes === true ? "INSTALL_FAILED" : failed?.code;
  if ((refused && code !== "INSTALL_FAILED") || (tv?.takes === false && action !== "open"))
    return {
      problem: tv?.takes === false ? tv.code : code,
      refused: true,
      line: t("tv.not")
    };
  return {
    failed: failed,
    problem: code,
    line: code ? failTitle(failed, installedApp(store.state, e.id) !== null) : null
  };
}

/**
 * The buttons: the main one with its job's line before it, then Stop, or Remove and the way to a
 * phone (after a failure, and without a phone page, Report). With a button beside the main one,
 * only Remove follows: a fourth would lie on the app's picture, and Report is at the page's end too.
 * An app that this TV cannot run has one button, the way back to the others. The store itself has
 * no Open, and its Remove comes last.
 */
function appActions(p: {
  installed: AppView | null;
  busy: boolean;
  landed: boolean;
  job: LiveJob | undefined;
  ms: number;
  control: JobControl;
  label: string | null;
  /** The store's own page, with nothing to update or repeat (isStoreOpen). */
  isOpen: boolean;
  onPrimary: () => void;
  beside: Beside | null;
  open: (next: View) => void;
  failed: Failure | undefined;
  preview: boolean;
  /** Brings the code for a phone; null without a phone page. */
  onPhone: (() => void) | null;
}): VNode {
  const { installed, control, open } = p;
  const words = p.busy ? control.label : p.label;
  const rest = p.busy ? "job" : [installed !== null, p.beside?.id, !!p.failed, !!p.onPhone].join();
  const isStore = installed?.entryId === SELF_ID;
  const remove =
    installed && !p.busy ? (
      <Button
        key="remove"
        id="app-remove"
        group="app-actions"
        kind="secondary"
        label={t("common.remove")}
        onSelect={() => {
          // the store's own removal has its own question, in Settings
          if (isStore) router.push("settings", { pane: "remove", ask: "1" });
          else open("remove");
        }}
      />
    ) : null;
  const way =
    p.busy || p.beside || words === null ? null : p.onPhone && !p.failed ? (
      <Button
        key="way"
        id={ON_PHONE}
        group="app-actions"
        initial={p.isOpen}
        kind="secondary"
        label={t("app.phone")}
        onSelect={p.onPhone}
      />
    ) : p.preview ? null : (
      <Button
        key="way"
        id="app-report-btn"
        group="app-actions"
        initial={p.isOpen}
        kind="secondary"
        label={t(p.failed ? "report.title" : "settings.about.report")}
        onSelect={() => {
          open(p.failed ? "failure" : "report");
        }}
      />
    );
  return (
    <Moves class="ap-acts" drawn={[words ?? "", control.stop ? "stop" : "", rest].join("|")}>
      {p.busy ? (
        <JobLine key="line" job={p.job} asks={control.stop !== null} ms={p.ms} landed={p.landed} />
      ) : null}
      {p.isOpen ? null : words === null ? (
        <Button
          id="app-more"
          group="app-actions"
          initial
          label={t("phone.more")}
          onSelect={() => {
            router.back();
          }}
        />
      ) : (
        <Focusable
          key="go"
          id="app-primary"
          group="app-actions"
          initial
          class={"os-btn pri" + (p.busy ? "" : " ap-pri")}
          onSelect={p.onPrimary}
        >
          <Label text={words} />
        </Focusable>
      )}
      {control.stop ? (
        <Button
          id="app-stop"
          group="app-actions"
          kind="secondary"
          label={t("app.stop")}
          onSelect={control.stop}
        />
      ) : null}
      {p.beside && !p.busy ? (
        <Button
          id={p.beside.id}
          group="app-actions"
          kind="secondary"
          label={p.beside.label}
          onSelect={p.beside.run}
        />
      ) : null}
      {/* (on the store's own page nobody comes to Remove by pressing OK) */}
      {isStore ? [way, remove] : [remove, way]}
    </Moves>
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

/** The large picture beside a view: some have a picture of their own. */
function roomOf(view: View, e: CatalogEntry, room: Partial<RoomState>): RoomState {
  if (!["main", "confirm", "replace", "remove"].includes(view)) return { picture: null };
  // (a question may scroll: it stands on the plain ground, beside the picture; Remove's is short)
  const plain = view === "main" || view === "remove" ? {} : { light: 0, ms: 360 };
  return { picture: e, back: 160, ...room, ...plain };
}

/** The TV refused the update for its key while the page is open: the page asks at once. */
function useRefusal(refused: boolean, views: ReturnType<typeof useViews>): void {
  const known = useRef(refused);
  useEffect(() => {
    if (refused && !known.current && views.view === "main") views.open("replace");
    known.current = refused;
  }, [refused]);
}

/**
 * How a page opened from its icon comes in: `rest` is drawn a frame after the header, and `coming`
 * are the classes of its film. A view over the page ends it (`stay`): the page is there after it.
 */
function useComing(staged: boolean): { rest: boolean; coming: string; stay: () => void } {
  const [rest, setRest] = useState(!staged);
  // (the parts come in with a transition: Back on the way turns it round)
  const [pre, setPre] = useState(staged);
  const fresh = useRef(staged);
  useEffect(() => {
    setPre(false);
    const later = setTimeout(() => {
      setRest(true);
    }, 0);
    return () => {
      clearTimeout(later);
    };
  }, []);
  return {
    rest: rest,
    coming: (pre ? " pre" : "") + (fresh.current ? " new" : ""),
    stay: () => {
      fresh.current = false;
    }
  };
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
  const { rest, coming, stay } = useComing(props.staged === true);
  const views = useViews(props.ask ? questionFor(props.state, e) : "main");
  const [shot, setShot] = useState(0);
  const [aboutOpen, setAboutOpen] = useState(false);
  useEffect(() => {
    if (aboutOpen) showFocused(focus);
  }, [aboutOpen]);
  const shots = props.state.screenshots?.[e.id] ?? [];
  // (a screenshot that will not load: the page draws again without it)
  useFailedPictures();
  // (an app reached from a list of rows: its icon's sized copy is made on the first visit)
  useEffect(() => {
    sizeIcon(e);
  }, [e.id, iconState(e.id)]);
  const installed = installedApp(props.state, e.id);
  const action = actionFor(props.state, e.id);
  const job = jobOf(props.store, e.id);
  const busy = action === "busy";
  const { failed, problem, refused, line } = problemOf(props.store, e, action);
  const ms = usePace(jobShare(job));
  const landed = useLanded(e.id, busy, installed);
  const control = useJobControl(e.id, job, props.store.api?.cancel);
  const code = usePhoneCode(phoneFor(props.state, e), e);
  const dark = problem !== undefined && !refused && !installed;
  const room = useJobRoom(e.id, busy ? job : undefined, dark, ms);
  const route = useRef(router.current().name).current;
  useLayoutEffect(() => {
    // (left, and still fading out over Home: the picture is Home's by now)
    if (router.current().name !== route) return;
    setRoom(roomOf(views.view, e, { ...room, code: code.text }));
  }, [e.id, iconState(e.id), views.view, room.light, room.cover, code.text]);
  const otherKey = refusedForKey(props.state, e.id);
  useRefusal(otherKey, views);
  const words = useJobWords(
    e.name,
    busy,
    job,
    problem !== undefined || otherKey,
    action === "open"
  );
  const other = otherView(views, e, props.store, installed, { list: shots, at: shot }, failed);
  if (other) {
    stay();
    return (
      <div key="over" class={views.shell}>
        {other}
      </div>
    );
  }
  const open = views.open;
  // (what went wrong stands where the screenshots are)
  const why = problem !== undefined || (!busy && Boolean(installed?.withdrawn));
  // (the failure shows, but not while the job runs again)
  const told = problem ? failed : undefined;
  const press = (): void => {
    pressPrimary({
      entry: e,
      props,
      action: landed ? "busy" : action,
      problem,
      failed,
      open,
      control
    });
  };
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
    <div key="page" class={views.shell}>
      <At x={0} y={PAGE_TOP} w={1920}>
        <ScrollArea
          max={ev.safe.bottom - PAGE_TOP}
          page
          start={views.off.current}
          hint=".ap-sec h3"
        >
          <div class={"ap" + coming}>
            <div class="ap-wd">
              <Words entry={e} line={code.line}>
                <Maker entry={e} />
              </Words>
            </div>
            {appActions({
              installed: installed,
              busy: busy || landed,
              landed: landed,
              job: job,
              ms: ms,
              control: control,
              label: primaryLabel(problem, action, isGone(failed, installed), failed),
              isOpen: isStoreOpen(e.id, action, problem, failed),
              onPrimary: press,
              beside: besideMain(props, e, views),
              open: open,
              failed: told,
              preview: isPreview(e),
              onPhone: code.press
            })}
            <Moves class="ap-st" drawn={busy ? "job" : ""}>
              {busy ? (
                <Stages job={job} />
              ) : (
                <Status parts={statusOf(e, installed, line, canInstallAgain(props.state, e.id))} />
              )}
            </Moves>
            {why ? (
              refusedBy(problem) ? (
                <Refused tv={refusal(props.state)} onAgain={press} />
              ) : (
                <Reason
                  name={e.name}
                  problem={problem}
                  gone={isGone(failed, installed)}
                  installed={installed}
                  update={action === "update"}
                />
              )
            ) : null}
            <div class="ap-low">{why ? null : <Ribbon entry={e} installed={installed} />}</div>
            <div class="ap-sh">
              {rest && !why ? <Screenshots entry={e} shas={shots} onOpen={openShot} /> : null}
            </div>
            {rest ? appSections(e, installed, about, told !== undefined, open) : null}
          </div>
        </ScrollArea>
      </At>
      <Spoken text={code.line ?? words} end={!busy} />
    </div>
  );
}
