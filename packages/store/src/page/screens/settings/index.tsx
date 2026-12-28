// SPDX-License-Identifier: GPL-3.0-only
// Settings: the list on the left, the page of the highlighted entry on the right. The list says each
// page's answer under its name, so most visits end there. A page begins with that answer, in the
// size of a title. It follows the focus once that rests: on the key itself only the plate moves and
// the old page starts to fade. Right enters the page, and draws it at once if it is still to come.

import { h, type VNode } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { StoreState } from "../../api";
import { addCss } from "../../css";
import { focus } from "../../focus";
import { focusAt, Focusable } from "../../focusable";
import { addStrings, t } from "../../i18n";
import { Icon } from "../../icons";
import { At, Label } from "../../kit";
import { nextPart } from "../../next-part";
import { ScrollArea } from "../../scroll";
import { registerScreen, router } from "../../router";
import { sharedStore, useStore } from "../../state";
import { FRAME, TOP, colX, ev, move, spanW, type as typeScale } from "../../tokens";
import { AboutPane, ownVersion } from "./about";
import { CertificatePane, certificateAnswer } from "./certificate";
import { DeveloperPane } from "./developer";
import { HealthPane, type HealthPhase } from "./health";
import { LanguagePane, languageName } from "./language";
import { PhonesPane, phonesAnswer } from "./phones";
import { RemovePane } from "./remove";
import { UnreviewedPane } from "./unreviewed";
import { UpdatesPane } from "./updates";
import { SELF } from "../../updater-host";

addStrings({
  "settings.dev": "For developers",
  "settings.dev.shown": "Testing is shown",
  "settings.about": "About TizenShelf"
});

const PANES = [
  "updates",
  "cert",
  "health",
  "language",
  "unreviewed",
  "phones",
  "dev",
  "about",
  "remove"
] as const;
type PaneId = (typeof PANES)[number];
const TITLES: Record<PaneId, string> = {
  updates: "settings.updates",
  cert: "settings.cert",
  health: "settings.health",
  language: "settings.language",
  unreviewed: "settings.unreviewed",
  phones: "settings.phones",
  dev: "settings.dev",
  about: "settings.about",
  remove: "settings.remove"
};

/** What the last check found; nothing before the first one has ended. */
function problems(n: number | undefined): [string, boolean] {
  if (n === undefined) return ["", false];
  return n > 0 ? [t("settings.health.toFix", { n }), true] : [t("settings.health.fine"), false];
}

/** What the list says under an entry's name: its page's answer, and whether it needs the person. */
function answerOf(id: PaneId, s: StoreState, health: HealthPhase): [string, boolean] {
  switch (id) {
    case "updates":
      return [s.settings.quietStart + " – " + s.settings.quietEnd, false];
    case "cert": {
      const answer = certificateAnswer(s.certificate);
      return [answer.short, answer.warn];
    }
    case "health":
      if (health === "run") return [t("settings.health.checking"), false];
      if (health === "failed") return [t("settings.health.failed"), true];
      return problems(health === "" ? s.health?.problems : health);
    case "language":
      return [languageName(s.settings.language), false];
    case "unreviewed":
      return [t(s.settings.unreviewed ? "settings.shown" : "settings.hidden"), false];
    case "phones":
      return [phonesAnswer(s), false];
    case "dev":
      return [s.settings.testing ? t("settings.dev.shown") : "", false];
    case "about":
      return [ownVersion(s), false];
    case "remove":
      return ["", false];
  }
}

/** Settings opens on what needs the person, else on its first page. */
function firstPane(s: StoreState | null): PaneId {
  const needs = (["cert", "health"] as PaneId[]).filter((id) => s && answerOf(id, s, "")[1]);
  return needs[0] ?? "updates";
}

/** The pane open last: Settings opens on it again, while the same store runs. */
let last: { store: unknown; pane: PaneId } | null = null;

// The first date takes a third of the task that opens the screen: it is worked out while the focus
// rests on the tab, after the key's own frame.
focus.onChange((id) => {
  if (id !== "rail-settings") return;
  setTimeout(() => {
    const state = sharedStore().view().state;
    if (state) certificateAnswer(state.certificate);
  }, 50);
});

/** How long the focus rests on an entry before its page is drawn: a held key passes pages by. */
const REST_MS = 160;
const LIST = "set-li-";
const inList = (id: string | null): boolean => id?.startsWith(LIST) === true;

/**
 * The page drawn, following the focus in the list. `page` is the box around it: a layer for good,
 * which fades out from the key on (90 ms) and in again (200 ms) once the next page is drawn.
 * `list` says with its class whether the focus is in it.
 */
function usePane(opened: PaneId): {
  pane: PaneId;
  page: { current: HTMLDivElement | null };
  list: { current: HTMLDivElement | null };
} {
  const [pane, setPane] = useState<PaneId>(opened);
  const page = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const wanted = useRef(opened);
  const drawn = useRef(opened);
  drawn.current = pane;
  const show = (on: boolean): void => {
    if (page.current) page.current.className = on ? "set-p" : "set-p go";
  };
  // (listening before the focus lands on the list, as Back puts it)
  useLayoutEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = (): void => {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
    };
    const draw = (): void => {
      stop();
      setPane(wanted.current);
    };
    const off = focus.onChange((id) => {
      if (list.current) list.current.className = inList(id) ? "set-l in" : "set-l";
      if (id === null || !inList(id)) {
        // (opened on a question in the page: the list had the focus only until that was drawn)
        if (timer !== undefined && id !== null && !id.startsWith("rail-")) {
          stop();
          wanted.current = drawn.current;
          show(true);
        }
        return;
      }
      const to = id.slice(LIST.length) as PaneId;
      last = { store: sharedStore(), pane: to };
      if (to === wanted.current) return;
      wanted.current = to;
      stop();
      // (back on the page's own entry before the next one was drawn: it stays)
      show(to === drawn.current);
      if (to !== drawn.current) timer = setTimeout(draw, REST_MS);
    });
    // any key but Up and Down is for the page of this entry: it is drawn before the key is handled
    const onKey = (event: KeyboardEvent): void => {
      if (timer !== undefined && event.keyCode !== 38 && event.keyCode !== 40) draw();
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      off();
      stop();
      window.removeEventListener("keydown", onKey, true);
    };
  }, []);
  useLayoutEffect(() => {
    if (pane === wanted.current) show(true);
  }, [pane]);
  return { pane, page, list };
}

/** `ask`: Remove was pressed on another page. The question has the focus, and No leads back there. */
function SettingsScreen(props: { pane?: PaneId; ask?: boolean }): VNode | null {
  const store = useStore();
  const state = store.state;
  // the page it opens on, fixed while it is open: the focus starts there
  const [opened] = useState<PaneId>(
    () => props.pane ?? (last?.store === sharedStore() ? last.pane : firstPane(state))
  );
  const { pane, page, list } = usePane(opened);
  // (opened from its tab, the page comes a frame after the list: both do not fit in one)
  const [rest, setRest] = useState(!(focusAt() ?? "").startsWith("rail-"));
  useEffect(
    () =>
      nextPart(() => {
        setRest(true);
      }),
    []
  );
  const [health, setHealth] = useState<HealthPhase>("");
  // Back inside a page goes up one level, to its row in the list (not to Home)
  const paneRef = useRef(pane);
  paneRef.current = pane;
  useLayoutEffect(
    () =>
      router.pushBack(() => {
        const id = focus.current();
        if (props.ask || id === null || inList(id) || id.startsWith("rail-")) return false;
        return focus.set(LIST + paneRef.current);
      }),
    []
  );
  if (!state) return null;
  return (
    <div>
      {/* rows on the ground, no panel: their plates hang 24 px past the text */}
      <At x={colX(0) - 24} y={TOP - 8} w={552}>
        {/* at a large text size, with labels on two lines, the list scrolls like the page */}
        <ScrollArea max={FRAME.h - FRAME.safeY - TOP + 8} bleed={16}>
          <div ref={list} class="set-l">
            {PANES.map((id) => {
              const [answer, warn] = answerOf(id, state, health);
              return (
                <Focusable
                  key={id}
                  id={LIST + id}
                  group="set-list"
                  initial={id === opened && !props.ask}
                  class={"os-row os-li" + (pane === id ? " on" : "")}
                  open={pane === id}
                  remembered={pane === id}
                  onSelect={() => {
                    focus.restore("set-pane", true);
                  }}
                >
                  <div class="os-li-t" data-whole>
                    <Label text={t(TITLES[id])} />
                    {answer ? (
                      <em class={warn ? "warn" : undefined}>
                        {warn ? <Icon name="warn" size={24} /> : null}
                        <Label text={answer} />
                      </em>
                    ) : null}
                  </div>
                </Focusable>
              );
            })}
          </div>
        </ScrollArea>
      </At>
      <At x={colX(4)} y={TOP} w={spanW(8)} grid>
        <div ref={page} class="set-p">
          {rest ? (
            <ScrollArea key={pane} max={FRAME.h - FRAME.safeY - TOP} bleed={40}>
              <div class="os-pane">
                {pane === "updates" ? <UpdatesPane state={state} api={store.api} /> : null}
                {pane === "cert" ? <CertificatePane state={state} /> : null}
                {pane === "health" ? (
                  <HealthPane api={store.api} state={state} onPhase={setHealth} />
                ) : null}
                {pane === "language" ? <LanguagePane state={state} api={store.api} /> : null}
                {pane === "unreviewed" ? <UnreviewedPane state={state} api={store.api} /> : null}
                {pane === "phones" ? <PhonesPane state={state} api={store.api} /> : null}
                {pane === "dev" ? <DeveloperPane state={state} api={store.api} /> : null}
                {pane === "about" ? <AboutPane state={state} /> : null}
                {pane === "remove" ? (
                  <RemovePane
                    state={state}
                    api={store.api}
                    job={store.jobs[SELF]}
                    failed={store.failed?.[SELF]}
                    ask={props.ask}
                  />
                ) : null}
              </div>
            </ScrollArea>
          ) : null}
        </div>
      </At>
    </div>
  );
}

registerScreen({
  name: "settings",
  parent: "home",
  rail: "settings",
  still: true,
  render: function (params) {
    return <SettingsScreen pane={params.pane as PaneId | undefined} ask={params.ask === "1"} />;
  }
});

const muted = ev.muted;
const small = "font-size:" + String(typeScale.secondary) + "px";
addCss(
  [
    ".set-p{will-change:opacity;transition:" + move("opacity", 200, ev.fadeEase) + "}",
    ".set-p.go{opacity:0;transition-duration:90ms}",
    // a row is the label, with its page's answer on a line under it
    ".os-li{position:relative;z-index:0;padding:12px 24px;font-weight:600;line-height:1.25;color:" +
      muted +
      "}",
    // the plate is a layer of each row, made with the screen: a key only changes its opacity. It is
    // on the next row in the key's own frame, and fades from the one before
    ".os-row.os-li.f{background:none}",
    ".os-li:after{content:'';position:absolute;z-index:-1;left:0;top:0;right:0;bottom:0;border-radius:" +
      String(ev.radius.row) +
      "px;background:" +
      ev.plate +
      ";opacity:0;transition:" +
      move("opacity", 140, ev.fadeEase) +
      "}",
    ".set-l .os-li:after{will-change:opacity}",
    ".os-li.f:after{opacity:1;transition-duration:0s}",
    ".os-li-t{min-width:0}",
    // a long label, and the answer under it, wrap instead of running as a marquee: nothing to hide
    ".os-li-t .os-mq{white-space:normal;overflow:visible}",
    // the open page's row, while the focus is in the page: full white words and a short bar at its
    // start, no plate (the plate is focus)
    ".os-li.f,.os-li.on{color:" + ev.text + "}",
    ".set-l.in .os-li.on:not(.f){color:" + muted + "}",
    ".os-li.on:not(.f):before{content:'';position:absolute;left:0;top:50%;width:4px;height:32px;margin-top:-16px;border-radius:2px;background:" +
      ev.text +
      "}",
    ".set-l.in .os-li:before{display:none}",
    ".os-li em{display:flex;align-items:center;font-style:normal;font-weight:400;line-height:1.3;" +
      small +
      ";color:" +
      muted +
      "}",
    ".os-li.f em{color:" + ev.mutedLit + "}",
    ".set-l .os-li em.warn{font-weight:600;color:" + ev.attention + "}",
    ".os-li em>.os-mq{min-width:0}",
    ".os-li em svg{flex:none;margin-right:8px}",
    ".os-pane .os-label{color:" + muted + "}",
    // a page with nothing to press is focused as a whole (About): the row's light fill, inset
    ".os-pane-f{margin:-16px -28px 0;padding:16px 28px 24px;border-radius:" +
      String(ev.radius.panel) +
      "px}",
    ".os-pane-f.f{background:" + ev.panel + "}",
    // high contrast: the white ring at its edge (css.ts, as a row with no icon)
    "html.os-hc .os-pane-f.f{box-shadow:inset 0 0 0 4px #fff}",
    // three columns of plain rows; a row's plate hangs 24 px past its text, so the columns sit
    // 24 px apart at rest and their plates meet; Automatic takes a line of its own
    ".os-langs{display:flex;flex-wrap:wrap;margin:24px -24px 0}",
    ".os-row.os-lang{display:flex;align-items:center;width:" +
      String(Math.floor((spanW(8) + 48) / 3)) +
      "px;height:58px;padding:0 24px;border-radius:" +
      String(ev.radius.button) +
      "px;font-weight:500}",
    // (as high as the row: a tighter line cuts the caron of "Čeština")
    ".os-lang>.os-mq{flex:1;min-width:0;line-height:58px}",
    ".os-lang>svg{flex:none;margin-left:12px}",
    ".os-row.os-lang.auto{width:" + String(spanW(8) + 48) + "px}"
  ].join("\n") + "\n"
);
