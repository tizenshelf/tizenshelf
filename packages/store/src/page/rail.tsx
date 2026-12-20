// SPDX-License-Identifier: GPL-3.0-only
// Navigation chrome: the top bar over every screen (mark, then Home / My apps / Search /
// Settings); over a scene of its own (first run) only the mark. Its focus ids
// are "rail-*".

import { h, type VNode } from "preact";
import { useLayoutEffect, useState } from "preact/hooks";
import { dayText } from "./entry-info";
import { Focusable } from "./focusable";
import { addStrings, t } from "./i18n";
import { Icon, type IconName } from "./icons";
import { router, screenFor, type RailItem } from "./router";
import { At } from "./kit";
import { Mark } from "./mark";
import { addCss } from "./css";
import { focus, type Dir, type Focus } from "./focus";
import { colors, ev, move, type } from "./tokens";

addStrings({
  "bar.stale": "Catalog not updated since {day}"
});

addCss(
  // a layer for good: a screen rising under it or a bar moving near it would otherwise make it one
  // and drop it again, repainting it each time
  ".os-bar{position:absolute;left:0;top:0;width:1920px;height:140px;will-change:transform;transition:" +
    move("opacity", ev.ms.card) +
    "," +
    move("transform", ev.ms.scroll) +
    "}" +
    // scrolled away with the content below it; back as soon as the page is at its top again (once
    // faded out it is not there at all: visibility flips after the fade, it never animates)
    ".os-bar.hide{opacity:0;transform:translateY(-36px);visibility:hidden;transition:" +
    move("opacity", ev.ms.card) +
    "," +
    move("transform", ev.ms.scroll) +
    ",visibility 0s linear " +
    String(ev.ms.card) +
    "ms}" +
    ".os-brand{display:flex;align-items:center;font-weight:700;letter-spacing:-.01em}" +
    ".os-brand svg{flex:none;margin-right:16px}" +
    // the catalog the store could not update: said where it stays in sight, never shown as current
    ".os-stale{display:flex;align-items:center;justify-content:flex-end;min-height:72px;font-size:" +
    String(type.secondary) +
    "px;line-height:1.25;font-weight:600;text-align:right;color:" +
    colors.warn +
    "}.os-stale svg{flex:none;margin-right:12px}" +
    ".os-nav-at{text-align:center}" +
    // the track: one pill moves along it, inset by the same 12 px on every side (the room every
    // focus plate keeps)
    ".os-nav{display:inline-flex;padding:12px;border-radius:40px;background:" +
    ev.bar +
    ";box-shadow:inset 0 0 0 1px " +
    ev.hair +
    "}" +
    ".os-tab{position:relative;display:flex;align-items:center;height:48px;padding:0 30px;border-radius:24px;font-weight:600;white-space:nowrap;color:" +
    ev.muted +
    ";z-index:0}" +
    // the pill behind the words: it fades from the tab focus leaves to the one it lands on, and
    // never grows past the track
    ".os-tab:after{content:'';position:absolute;z-index:-1;left:0;top:0;right:0;bottom:0;border-radius:24px;opacity:0;background:" +
    ev.text +
    ";transition:" +
    move("opacity", ev.ms.focus) +
    "}" +
    // the open screen's tab while focus is below the bar: full white words and a short line under
    // them, no plate, so it never reads as focus (centred alike both ways: no right-to-left twin)
    ".os-tab:before{content:'';position:absolute;left:0;right:0;bottom:3px;width:24px;height:3px;margin:auto;border-radius:2px;background:" +
    ev.text +
    ";opacity:0;transition:" +
    move("opacity", ev.ms.focus) +
    "}" +
    // (the bar hides it while focus is in it: the pill is then the one mark; Search's chips are
    // tabs too, and keep it)
    ".os-tab.on:before{opacity:1}" +
    // (Arabic's dots below the line reach to the tab's edge: its words are not set down, and the
    // line goes under the tab, into the track's room)
    "html[dir=rtl] .os-tab>span:not(.os-rail-ic){top:0}html[dir=rtl] .os-tab:before{bottom:-6px}" +
    ".os-nav.in .os-tab.on:before{opacity:0}" +
    ".os-tab.ic{padding:0 22px}" +
    ".os-tab.on{color:" +
    ev.text +
    "}" +
    ".os-nav.in .os-tab.on:not(.f){color:" +
    ev.muted +
    "}" +
    ".os-tab.f{color:" +
    ev.ink +
    "}" +
    ".os-tab.f:after{opacity:1}" +
    // how many apps a category of the search screen has
    ".os-tab em{margin-left:10px;font-style:normal;color:" +
    ev.muted +
    "}" +
    ".os-tab.f em{color:" +
    ev.ink +
    "}" +
    // an app has an update: a dot in the tab's own room, so the bar keeps its width
    ".os-tab i{position:absolute;right:14px;top:21px;width:8px;height:8px;border-radius:4px;background:" +
    ev.text +
    "}" +
    ".os-tab.f i{background:" +
    ev.ink +
    "}"
);

const TABS: { id: RailItem; key: string; icon?: IconName }[] = [
  { id: "home", key: "rail.home" },
  { id: "my-apps", key: "rail.myApps" },
  { id: "search", key: "rail.search", icon: "search" },
  { id: "settings", key: "rail.settings", icon: "gear" }
];

/**
 * The top bar: the mark, then Home / My apps (a dot: an update waits) / Search / Settings in one
 * pill centred at the top. Focus ids stay "rail-*". `hidden` while the page is scrolled down.
 */
export function TopBar(props: {
  selected?: RailItem;
  /** An installed app has an update. */
  updates?: boolean;
  brandOnly?: boolean;
  /** The catalog's download time, when the store could not update it for a day. */
  staleSince?: string;
}): VNode {
  // focus in the bar: the focused tab is the open one, the only mark
  const [inBar, setInBar] = useState(isBar(focus.current()));
  // (listening before the focus lands, as Back or the first screen puts it)
  useLayoutEffect(
    () =>
      focus.onChange((id) => {
        setInBar(isBar(id));
        paintBar();
      }),
    []
  );
  return (
    <div id="os-bar" class="os-bar" data-layer="1">
      {/* the mark's middle on the pill's (48 + 72 / 2) */}
      <At x={ev.safe.x} y={58} class="os-brand">
        <Mark size={52} />
        <span>TizenShelf</span>
      </At>
      {props.staleSince ? (
        <At x={1440} y={48} w={1920 - 1440 - ev.safe.x} class="os-stale">
          <Icon name="warn" size={28} />
          <span>{t("bar.stale", { day: dayText(props.staleSince) })}</span>
        </At>
      ) : null}
      {/* centred on the frame, clear of the mark */}
      {props.brandOnly ? null : (
        <At x={480} y={48} w={960} class="os-nav-at">
          <div class={"os-nav" + (inBar ? " in" : "")}>
            {TABS.map((tab) => (
              <Focusable
                key={tab.id}
                id={"rail-" + tab.id}
                label={
                  tab.id === "my-apps" && props.updates
                    ? t(tab.key) + ", " + t("common.updateAvailable")
                    : undefined
                }
                group="rail"
                remembered={props.selected === tab.id}
                open={props.selected === tab.id}
                class={
                  "os-tab" + (tab.icon ? " ic" : "") + (props.selected === tab.id ? " on" : "")
                }
                onSelect={() => {
                  enterTab(focus, tab.id);
                }}
              >
                {tab.icon ? (
                  <span aria-label={t(tab.key)} class="os-rail-ic">
                    <Icon name={tab.icon} size={30} />
                  </span>
                ) : (
                  <span>{t(tab.key)}</span>
                )}
                {tab.id === "my-apps" && props.updates ? <i /> : null}
              </Focusable>
            ))}
          </div>
        </At>
      )}
    </div>
  );
}

let barHidden: boolean | "always" = false;
// A page left scrolled hides the bar; the next screen starts with it shown (its own scroll and
// Home set it again).
router.subscribe(() => {
  setBarHidden(false);
});
/**
 * Hides the top bar while the page under it is scrolled (no re-render: a class on the bar);
 * "always" also while the bar has the focus (a picture on the whole screen, which keeps the keys).
 */
export function setBarHidden(hidden: boolean | "always"): void {
  barHidden = hidden;
  paintBar();
}
/** The bar shows while the focus is in it, also over a page left scrolled (a tab reopens it). */
function paintBar(): void {
  const bar = typeof document === "undefined" ? null : document.getElementById("os-bar");
  const hide = barHidden === "always" || (barHidden && !isBar(focus.current()));
  if (bar) bar.className = "os-bar" + (hide ? " hide" : "");
}

const isBar = (id: string | null): boolean => id?.startsWith("rail-") === true;
/** How long focus rests on a tab before its screen opens: a held key passes tabs by. */
const BAR_REST_MS = 150;
let lastContent: string | null = null;
/** The tab a screen change from the bar keeps the focus on (the Shell takes it once). */
let barKeep: string | null = null;
export function takeBarKeep(): string | null {
  const id = barKeep;
  barKeep = null;
  return id;
}
/**
 * Where focus lands on a screen it comes back to: the item it had there, but from the top bar the
 * screen's own tab. The tab it had was the one that opened the next screen: focus left on it would
 * open that screen again (Back from My apps' tab would come straight back to My apps).
 */
export function landing(saved: string | undefined, screen: string): string | undefined {
  if (!saved || !isBar(saved)) return saved;
  const tab = screenFor(screen)?.rail;
  // (an app's page was left from the Home tab: it starts on its own first item)
  return tab === screen ? "rail-" + tab : undefined;
}
/** The tab's own screen is open (not an app's page, which only marks the Home tab). */
const isOpen = (tab: string): boolean => tab === router.current().name;
/**
 * Selection follows focus in the bar: a tab that keeps the focus BAR_REST_MS opens its screen,
 * and the focus stays on it. Returns the remover.
 */
export function followBar(engine: Focus): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const off = engine.onChange((id) => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    const tab = id !== null && isBar(id) ? id.slice(5) : null;
    if (tab === null || isOpen(tab)) return;
    timer = setTimeout(() => {
      timer = undefined;
      if (engine.current() !== "rail-" + tab) return;
      barKeep = "rail-" + tab;
      router.go(tab);
    }, BAR_REST_MS);
  });
  return function () {
    if (timer !== undefined) clearTimeout(timer);
    off();
  };
}
/** OK on a tab: its screen now if it is not open yet, else the focus goes down into it. */
function enterTab(engine: Focus, tab: string): void {
  if (!isOpen(tab)) {
    router.go(tab);
    return;
  }
  if (!barDown(engine, "down")) engine.move("down");
}
/** Remembers the last item focused below the top bar; returns the remover. */
export function trackContent(engine: Focus): () => void {
  return engine.onChange((id) => {
    if (id !== null && !id.startsWith("rail-")) lastContent = id;
  });
}
/** Down from the top bar goes back to where focus was below it; true when it did. */
export function barDown(engine: Focus, dir: Dir): boolean {
  const here = engine.current();
  if (dir !== "down" || !here?.startsWith("rail-")) return false;
  if (typeof document === "undefined" || !document.getElementById("os-bar")) return false;
  return lastContent !== null && engine.set(lastContent);
}
