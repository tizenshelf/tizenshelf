// SPDX-License-Identifier: GPL-3.0-only
// The box in the top right corner that says what ended where the person could not see it: an app
// installed from the phone, after they left its page, or while the store was closed (then at the
// next start); every failure, with its reason, under the top bar; a phone that paired. Installs that
// end together are one box ("3 apps installed"). The box takes no focus and leaves after five
// seconds. It never shows while the store is behind another app: what ends then waits until the
// store shows again. On the app's own page there is no box: its button and its failure view say it
// there.

import { Fragment, h, type VNode } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { AppView, StoreState } from "./api";
import { addCss, tall } from "./css";
import { installedApp, refusedForKey } from "./entry-info";
import { focus } from "./focus";
import { failText, refusedBy } from "./install-problem";
import { addStrings, isRtl, t } from "./i18n";
import { Icon } from "./icons";
import { AppIcon, Spoken } from "./kit";
import { router } from "./router";
import { type Store, useStore } from "./state";
import { openPage } from "./testing-data";
import { SELF } from "./updater-host";
import { ev, move, type as typeScale } from "./tokens";

addStrings({
  "box.installed": "{name} installed",
  "box.installedMany": "{count, plural, one {# app installed} other {# apps installed}}",
  "box.names2": "{a} and {b}",
  "box.names3": "{a}, {b} and {c}",
  "box.fromPhone": "From your phone",
  "box.inMyApps": "Find it in My apps",
  "box.inMyAppsMany": "Find them in My apps",
  "box.whileClosed": "While TizenShelf was closed",
  "box.notInstalled": "{name} not installed",
  "box.notUpdated": "{name} not updated",
  "box.notRemoved": "{name} not removed",
  "box.android": "Android phone connected",
  "box.iphone": "iPhone connected",
  "box.ipad": "iPad connected",
  "box.device": "Phone connected",
  "box.paired": "Apps you install there show up here"
});

/** How long a box stays (the screen check holds it while it checks it). */
export const timing = { showMs: 5000 };
/** Icons side by side in one box; past them a "+N". */
const ICONS = 3;
/** What the page told already, kept across starts: installed apps and failures (id to code). */
const TOLD = "tizenshelf.told";

export interface Told {
  apps: string[];
  failures: Record<string, string>;
}

/** An app whose install ended: where it was started from ("phone", "tv"), or "closed". */
export interface Ended {
  id: string;
  from: string;
  /** The failed job's kind. */
  failed?: string;
}

/** An app the store found on the TV (found-apps.ts), unless its install runs now. */
function onlyFound(state: StoreState, app: AppView): boolean {
  const found = app.version === "" || app.installedAt === "";
  return found && !state.queue.some((job) => job.entryId === app.entryId);
}

/**
 * What ended since `told`: apps installed since, and failures not told yet, but none of the app
 * whose page is open (`here`). An app that was only found on the TV did not end anything. `from` names each job's reason as the page saw it in the queue; an
 * app the page never saw in it ended while the store was closed. No `told` (the first start):
 * nothing, all of it is known from now on.
 */
export function whatEnded(
  told: Told | null,
  state: StoreState,
  here: string,
  from: Record<string, string>
): { ended: Ended[]; told: Told } {
  // (an app known already stays known while its update runs)
  const apps = state.apps
    .filter(
      (app) =>
        app.entryId !== SELF &&
        (told?.apps.includes(app.entryId) === true ||
          (app.status === "installed" && (app.version !== "" || onlyFound(state, app))))
    )
    .map((app) => app.entryId);
  const failures: Record<string, string> = {};
  const failed = state.failures ?? {};
  Object.keys(failed).forEach((id) => {
    if (id !== SELF && !refusedForKey(state, id))
      failures[id] = failed[id].kind + ":" + failed[id].code;
  });
  const now = { apps: apps, failures: failures };
  if (!told) return { ended: [], told: now };
  const source = (id: string): string =>
    !(id in from) ? "closed" : from[id] === "phone" ? "phone" : "tv";
  const ended: Ended[] = [];
  apps.forEach((id) => {
    const app = installedApp(state, id);
    if (!told.apps.includes(id) && id !== here && !(app && onlyFound(state, app)))
      ended.push({ id: id, from: source(id) });
  });
  Object.keys(failures).forEach((id) => {
    if (told.failures[id] !== failures[id] && id !== here)
      ended.push({ id: id, from: source(id), failed: failed[id].kind });
  });
  return { ended: ended, told: now };
}

/** What one box shows: the apps' icons (or a symbol), a title and one line. */
export interface Box {
  ids: string[];
  glyph?: "phone" | "warn";
  title: string;
  line: string;
}

function nameOf(state: StoreState, id: string): string {
  const all = (state.catalog?.entries ?? [])
    .concat(state.catalog?.community ?? [])
    .concat(state.previews ?? []);
  for (const e of all) if (e.id === id) return e.name;
  return state.apps.find((app) => app.entryId === id)?.name ?? id;
}

/** Why, in one sentence: what to do about it is on the app's page. */
function why(code: string): string {
  // (no advice: it is the Developer mode address, or another program that holds the connection)
  if (refusedBy(code)) return t("tv.not");
  const text = failText(code);
  const stop = /\.\s|\u3002/.exec(text);
  return stop ? text.slice(0, stop.index + 1) : text;
}

/** The boxes for what ended: each failure its own, the installs together in one. */
export function boxesOf(ended: Ended[], state: StoreState): Box[] {
  const boxes: Box[] = [];
  const done = ended.filter((e) => !e.failed);
  ended.forEach((e) => {
    if (!e.failed) return;
    // (an update that removed the app first and did not install it again leaves none)
    const key =
      e.failed === "install" || (e.failed === "update" && !installedApp(state, e.id))
        ? "box.notInstalled"
        : e.failed === "remove"
          ? "box.notRemoved"
          : "box.notUpdated";
    boxes.push({
      ids: [],
      glyph: "warn",
      title: t(key, { name: nameOf(state, e.id) }),
      line: why(state.failures?.[e.id].code ?? "")
    });
  });
  if (done.length === 0) return boxes;
  const names = done.map((e) => nameOf(state, e.id));
  const one = done.every((e) => e.from === done[0].from) ? done[0].from : "tv";
  const where =
    one === "phone"
      ? t("box.fromPhone")
      : one === "closed"
        ? t("box.whileClosed")
        : t(done.length === 1 ? "box.inMyApps" : "box.inMyAppsMany");
  boxes.unshift({
    ids: done.map((e) => e.id),
    title:
      done.length === 1
        ? t("box.installed", { name: names[0] })
        : t("box.installedMany", { count: String(done.length) }),
    line:
      done.length === 2
        ? t("box.names2", { a: names[0], b: names[1] })
        : done.length === 3
          ? t("box.names3", { a: names[0], b: names[1], c: names[2] })
          : where
  });
  return boxes;
}

/**
 * The TV refused, for its key, an update started from Home or My apps: while the focus is still on
 * its button, the app's page opens with the question. (On that page itself the page asks.)
 */
function askAfterRefusal(
  state: StoreState,
  from: Record<string, string>,
  known: Record<string, boolean>
): void {
  state.apps.forEach(({ entryId: id }) => {
    const refused = refusedForKey(state, id);
    const at = router.current().name === "home" ? "home-primary" : "row-" + id;
    if (refused && !known[id] && from[id] === "user" && focus.current() === at)
      router.push("app", { id: id, ask: "1" });
    known[id] = refused;
  });
}

function readTold(): Told | null {
  try {
    const told = JSON.parse(localStorage.getItem(TOLD) ?? "null") as Told | null;
    return told && Array.isArray(told.apps) ? told : null;
  } catch {
    return null;
  }
}
/** Writes `told` where it changed (`kept` is what was written last). */
function keepTold(told: Told, kept: string): string {
  const text = JSON.stringify(told);
  if (text === kept) return kept;
  try {
    localStorage.setItem(TOLD, text);
  } catch {
    // no storage: what ended is told again at the next start
  }
  return text;
}

addCss(
  [
    ".rb{position:absolute;top:40px;z-index:2;max-width:1728px;min-height:112px;box-sizing:border-box;" +
      "display:flex;align-items:center;padding:16px 36px 16px 20px;background:#1d1b19;" +
      "border:1px solid #383634;border-radius:24px;box-shadow:0 18px 44px rgba(0,0,0,.55);" +
      "animation:rb-i " +
      String(ev.ms.card) +
      "ms " +
      ev.ease +
      " both}",
    ".rb.out{opacity:0;transform:translateY(-12px);transition:" +
      move("opacity", ev.ms.card) +
      "," +
      move("transform", ev.ms.card) +
      "}",
    "html[dir=rtl] .rb{padding:16px 20px 16px 36px}",
    "@keyframes rb-i{from{opacity:0;transform:translateY(-12px)}to{opacity:1;transform:none}}",
    ".rb-ic{display:flex;flex-shrink:0}",
    // several apps: their icons side by side, each with its own corners and an edge that shows a
    // dark icon's shape on the box
    ".rb-ic .os-appicon{flex-shrink:0;box-shadow:inset 0 0 0 1px rgba(255,255,255,.16)!important}",
    ".rb-ic.many .os-appicon,.rb-more{width:56px!important;height:56px!important;margin-right:8px}",
    ".rb-ic>:last-child{margin-right:0}",
    ".rb-more{display:flex;align-items:center;justify-content:center;border-radius:13px;" +
      "background:rgba(255,255,255,.08);font-size:22px;font-weight:700;color:" +
      ev.text2 +
      "}",
    ".rb-g{display:flex;align-items:center;justify-content:center;width:72px;height:72px;" +
      "border-radius:16px;background:rgba(255,255,255,.08)}",
    ".rb-t{min-width:0;margin-left:24px}",
    // the title is never cut: where it does not fit on one line it takes two and the second line
    // goes; the second line (names, or where they came from) ends in "..." where it does not fit
    ".rb-t b{display:block;font-size:32px;font-weight:700;line-height:1.25;white-space:nowrap}",
    ".rb.two .rb-t b{white-space:normal}",
    ".rb.two .rb-t span{display:none}",
    // and of several apps only the first icon stays, to give the title the room; where one word
    // is still too long (Greek at 130 %), the icon goes too
    ".rb.two .rb-ic.many>:not(:first-child){display:none}",
    ".rb.bare .rb-ic,.rb.bare .rb-g{display:none}",
    ".rb.bare .rb-t{margin:0}",
    ".rb-t span{display:block;max-width:700px;font-size:" +
      String(typeScale.secondary) +
      "px;line-height:1.25;color:" +
      ev.muted +
      ";white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" +
      tall("2px") +
      "}",
    ".rb.warn .rb-t span,.rb.warn .rb-g{color:#dfb88a}",
    // a failure's box holds a sentence: under the top bar, where it has the room
    ".rb.warn{top:128px}.rb.warn .rb-t span{max-width:960px;white-space:normal}",
    "@media (prefers-reduced-motion:reduce){.rb{animation:none}.rb.out{transition:none}}"
  ].join("")
);

function BoxView(props: { box: Box; out: boolean; state: StoreState | null }): VNode {
  const b = props.box;
  const icons = b.ids.slice(0, ICONS);
  const style = isRtl() ? { left: 96 } : { right: 96 };
  const state = props.state;
  const ref = useRef<HTMLDivElement>(null);
  // beside the top bar's tabs, never under the bar: the box is as wide as the room there
  // (a failure's box is under the bar)
  const [room, setRoom] = useState(1728);
  // 0: one line; 1: the title on two lines; 2: and no icon
  const [fit, setFit] = useState(0);
  useLayoutEffect(() => {
    const nav = b.glyph === "warn" ? null : document.querySelector(".os-nav");
    setFit(0);
    setRoom(1728);
    if (!nav) return;
    const n = nav.getBoundingClientRect();
    const k = window.innerWidth / 1920;
    const edge = (isRtl() ? window.innerWidth - n.left : n.right) / k;
    setRoom(Math.min(1728, 1920 - 96 - 16 - edge));
  }, [b]);
  useLayoutEffect(() => {
    const title = ref.current?.querySelector(".rb-t b");
    if (title && fit < 2 && title.scrollWidth > title.clientWidth) setFit(fit + 1);
  }, [room, fit]);
  return (
    <div
      ref={ref}
      class={
        "rb" +
        (b.glyph === "warn" ? " warn" : "") +
        (fit > 0 ? " two" : "") +
        (fit > 1 ? " bare" : "") +
        (props.out ? " out" : "")
      }
      style={{ ...style, maxWidth: room }}
      data-layer="1"
    >
      <div class={"rb-ic" + (b.ids.length > 1 ? " many" : "")}>
        {b.glyph ? (
          <div class="rb-g">
            <Icon name={b.glyph} size={36} />
          </div>
        ) : (
          icons.map((id) => (
            <AppIcon
              key={id}
              id={id}
              name={state ? nameOf(state, id) : id}
              size={b.ids.length > 1 ? 56 : 72}
            />
          ))
        )}
        {b.ids.length > ICONS ? (
          <div class="rb-more">{"+" + String(b.ids.length - ICONS)}</div>
        ) : null}
      </div>
      <div class="rb-t">
        <b>{b.title}</b>
        <span data-trunc="1">{b.line}</span>
      </div>
    </div>
  );
}

// How many pairings of `of` the person was told of: counted from the store's first state, not from
// the first one the box saw (the box is drawn after the start, and drawn anew after it shows again).
let pairedTold: { of: Store; n: number } | null = null;

/** The boxes, one at a time, in the shell over every screen: what the shell's `store` ended. */
export function ResultBox(props: { store: Store }): VNode {
  const store = useStore(props.store);
  const state = store.state;
  const [shown, setShown] = useState<{ box: Box; out: boolean } | null>(null);
  // (read in the effect: the shell is also drawn where there is no document)
  const [visible, setVisible] = useState(true);
  const queue = useRef<Box[]>([]);
  // each app's job reason as the queue showed it in this page's life
  const from = useRef<Record<string, string>>({});
  // the refusals this page knows of
  const refused = useRef<Record<string, boolean>>({});
  // what the page told, read from storage once and then kept here
  const told = useRef<{ told: Told | null; text: string } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const next = (): void => {
    const box = queue.current.shift();
    setShown(box ? { box: box, out: false } : null);
    if (!box) return;
    timer.current = setTimeout(() => {
      setShown({ box: box, out: true });
      timer.current = setTimeout(next, ev.ms.card);
    }, timing.showMs);
  };

  useEffect(() => {
    const onChange = (): void => {
      setVisible(!document.hidden);
    };
    onChange();
    document.addEventListener("visibilitychange", onChange);
    return () => {
      document.removeEventListener("visibilitychange", onChange);
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  useEffect(() => {
    if (!state) return;
    state.queue.forEach((job) => {
      from.current[job.entryId] = job.reason;
    });
    askAfterRefusal(state, from.current, refused.current);
    // behind another app: nothing is told, it waits until the store shows again
    if (!visible) return;
    const route = router.current();
    const here = route.name === "app" ? route.params.id : openPage.id;
    told.current ??= { told: readTold(), text: "" };
    const result = whatEnded(told.current.told, state, here, from.current);
    told.current = { told: result.told, text: keepTold(result.told, told.current.text) };
    const boxes = boxesOf(result.ended, state);
    const pairs = state.phone?.paired ?? 0;
    if (pairedTold?.of !== props.store)
      pairedTold = { of: props.store, n: store.pairedAtStart ?? pairs };
    // (where its code is large the phone itself is shown)
    if (pairs > pairedTold.n && !["search", "find", "invite"].includes(route.name)) {
      const device = state.phone?.device ?? "";
      boxes.push({
        ids: [],
        glyph: "phone",
        title: t(device ? "box." + device : "box.device"),
        line: t("box.paired")
      });
    }
    pairedTold.n = pairs;
    if (boxes.length === 0) return;
    queue.current = queue.current.concat(boxes);
    if (!shown) next();
  }, [state, visible]);

  return (
    <Fragment>
      {shown ? <BoxView box={shown.box} out={shown.out} state={state} /> : null}
      <Spoken text={shown ? shown.box.title + ", " + shown.box.line : ""} end />
    </Fragment>
  );
}
