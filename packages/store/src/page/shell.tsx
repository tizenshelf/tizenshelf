// SPDX-License-Identifier: GPL-3.0-only
// <Shell>: the routed screen with its chrome, or the start while the service is not answering or has
// no data to show yet (start-frame.tsx; never a blank or empty screen, never a reload).
// Screens are looked up in the registry (router.ts). Each sits over the room under the top bar,
// on the grid between the 96 px margins. Each screen comes in with the same short rise (.os-scr).

import { Component, h, type ComponentChildren, type VNode } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { flipArrive, flipLeave } from "./flip";
import { focus } from "./focus";
import { focusComing, registerDrawn, registerShown } from "./focusable";
import { Compare } from "./compare";
import { addCss } from "./css";
import { applyLanguage, stringsPending, t } from "./i18n";
import { Icon } from "./icons";
import { colors, ev, radius, type } from "./tokens";
import { At, Button } from "./kit";
import { failText, refusedBy } from "./install-problem";
import { landing, takeBarKeep, TopBar } from "./rail";
import { ResultBox } from "./result-box";
import { Room, scrollRoom, setRoom } from "./room";
import { router, screenFor, type Params, type Screen } from "./router";
import type { StoreState } from "./api";
import { StartFrame, Stuck, useArrival } from "./start-frame";
import { sharedStore, useStore, type Store } from "./state";
import { newWaits, useTestingAhead } from "./testing-data";

addCss(
  ".os-notice{display:flex;align-items:center;padding:16px 28px;border-radius:" +
    String(radius.m) +
    "px;background:" +
    colors.warnPlate +
    ";color:" +
    colors.warn +
    ";font-size:" +
    String(type.body) +
    "px;font-weight:700}.os-notice svg{flex-shrink:0;margin-right:16px}" +
    // the service restarting is no failure: a quiet plate, no warning colour
    ".os-notice.os-away{background:" +
    colors.raised +
    ";color:" +
    colors.text2 +
    ";font-weight:600}"
);

/**
 * A notice's place, its lower edge the safe area's. The words of a failed install can take three
 * lines: the box grows upwards.
 */
const NOTICE = {
  x: ev.safe.x,
  y: 0,
  w: 1200,
  style: { top: "auto", bottom: 1080 - ev.safe.bottom, minHeight: 72 }
};

function Notice(props: { code: string }): VNode {
  const key = "notice." + props.code;
  const text = t(key) === key ? failText(props.code) : t(key);
  return (
    <At {...NOTICE} class="os-notice" layer>
      <Icon name="warn" size={30} />
      <span>{text}</span>
    </At>
  );
}

/** A start that cannot finish: what happened, the one thing to do, and OK to look again. */
export type StartProblem = "impostor" | "port" | "silent";

export function StartScreen(props: { problem: StartProblem; onRetry?: () => void }): VNode {
  const key = "start." + props.problem;
  return (
    <div>
      <TopBar brandOnly />
      <Stuck title={t(key + ".title")} lead={t(key + ".body")}>
        <Button id="start-retry" initial label={t("start.retry")} onSelect={props.onRetry} />
      </Stuck>
    </div>
  );
}

/** A copy older than this, that the store could not update, is named in the top bar. */
const STALE_MS = 24 * 60 * 60 * 1000;
/**
 * The catalog's download time, when the last update failed and that copy is a day old or more:
 * a refresh that failed once is told in Settings > Health check, not on every screen.
 */
function staleSince(catalog: { stale: boolean; fetchedAt: string } | null): string | undefined {
  return catalog?.stale && Date.now() - Date.parse(catalog.fetchedAt) >= STALE_MS
    ? catalog.fetchedAt
    : undefined;
}

/** How long the page of an app that is left fades (app-view.tsx, .gone). */
const GONE_MS = 140;

/** Home while it is hidden: not drawn again until it shows (it renders once as it hides). */
class Kept extends Component<{ hidden: boolean; children: ComponentChildren }> {
  shouldComponentUpdate(next: { hidden: boolean }): boolean {
    return !(next.hidden && this.props.hidden);
  }
  render(): ComponentChildren {
    return this.props.children;
  }
}

interface Drawn {
  /** `under`: an app's page opened over it, so it fades there. */
  home: { key: number; kept: boolean; under: boolean };
  route: { name: string; params: Params };
  opened: number;
  gone: { key: number; params: Params } | null;
}
/** Home, kept under the others, and the screen that is open; or the app's page Home comes back from. */
function Screens({ home, route, opened, gone }: Drawn): VNode {
  const onHome = route.name === "home";
  const kept = onHome ? (gone ? " back" : "") : home.under ? " under" : "";
  const over = onHome && home.kept ? gone : { key: opened, params: route.params };
  const screen = screenFor(over === gone ? "app" : route.name);
  return (
    <div>
      {home.kept ? (
        <div
          key={"home-" + String(home.key)}
          class={"os-scr ev still" + kept}
          data-held={onHome ? undefined : "1"}
        >
          <Kept hidden={!onHome}>{screenFor("home")?.render({})}</Kept>
        </div>
      ) : null}
      {over ? (
        <div
          key={String(over.key)}
          class={"os-scr ev" + (screen?.still ? " still" : "") + (over === gone ? " gone" : "")}
          data-held={over === gone ? "1" : undefined}
        >
          {screen ? screen.render(over.params) : null}
        </div>
      ) : null}
    </div>
  );
}

/** What My apps has for the person, in words, or undefined. */
const waitsInMyApps = (state: StoreState): string | undefined =>
  state.lost?.length
    ? t("fail.title")
    : state.apps.some((app) => app.updateVersion !== null)
      ? t("common.updateAvailable")
      : undefined;

/** The bar over a screen; a bare one shows the mark itself. */
const topBar = (screen: Screen | null, state: StoreState): VNode | null =>
  screen?.bare ? null : (
    <TopBar
      selected={router.tab()}
      waits={waitsInMyApps(state)}
      testing={state.settings.testing ? (newWaits(state) ? "new" : "on") : undefined}
      brandOnly={screen?.scene}
      staleSince={staleSince(state.catalog)}
      phones={state.phone?.here}
    />
  );

export function Shell(props: { store?: Store }): VNode {
  const source = props.store ?? sharedStore();
  const store = useStore(source);
  // The saved language ("auto" = the TV's) applies before anything below renders.
  applyLanguage(store.state ? store.state.settings.language : "auto");
  useTestingAhead(store.state?.settings.testing === true);
  const [route, setRoute] = useState(router.current());
  // every opening draws the screen anew, the same route too (Home's tab on Home), except Home
  // under any other screen: it stays drawn, held off the frame (css.ts), and shows again as it was
  // when Back or its tab comes to it (building it again took a TV's Back key 160 ms, and its
  // garbage as long again)
  const [opened, setOpened] = useState(0);
  const [home, setHome] = useState({ key: 0, kept: route.name === "home", under: false });
  // an app's page closed over Home goes the way it came: it stays drawn for as long as it fades
  const [gone, setGone] = useState<{ key: number; params: Params } | null>(null);
  const land = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    // Back lands on the item that was focused when the screen was left, not on its initial one.
    const saved: Record<string, string> = {};
    const keyOf = (r: { name: string; params: object }): string =>
      r.name + JSON.stringify(r.params);
    let last = router.current();
    let depth = router.depth();
    let kept = last.name === "home";
    let homeKey = 0;
    let under = false;
    let drawn = 0;
    let fading: ReturnType<typeof setTimeout> | undefined;
    // (a key pressed on the new screen ends its return to an item: the person has moved on)
    let keys = 0;
    const onKey = (): void => {
      keys += 1;
    };
    window.addEventListener("keydown", onKey, true);
    const off = router.subscribe(() => {
      const here = focus.current();
      if (here) saved[keyOf(last)] = here;
      flipLeave();
      const left = last;
      last = router.current();
      // (Home's tab on Home: a new Home)
      if (last.name === "home" && left.name === "home") homeKey += 1;
      kept = kept || last.name === "home";
      under = last.name === "app" && (left.name === "home" || under);
      setHome({ key: homeKey, kept: kept, under: under });
      setRoute(last);
      if (fading !== undefined) clearTimeout(fading);
      const closes = left.name === "app" && last.name === "home" && kept;
      setGone(closes ? { key: drawn, params: left.params } : null);
      if (closes)
        fading = setTimeout(() => {
          setGone(null);
        }, GONE_MS);
      drawn += 1;
      setOpened(drawn);
      // a screen opened from the top bar keeps the focus on its tab; one opened from another screen
      // starts at its top, also when it was open before
      const opens = router.depth() > depth;
      depth = router.depth();
      const back = takeBarKeep() ?? (opens ? undefined : landing(saved[keyOf(last)], last.name));
      focusComing(back ?? null);
      // A new screen starts with a clean focus map; its initial item takes focus.
      focus.clear();
      // The item takes the focus as the screen is drawn (below). One that is drawn later is
      // tried for until it is there, or until the screen is left (its item must not take the
      // focus on a later visit) or a key is pressed (the focus the key moved stays where it
      // went).
      const opening = last;
      const pressed = keys;
      let tries = 0;
      const restore = (): void => {
        if (!back || router.current() !== opening || keys !== pressed) return;
        if (!focus.set(back) && (tries += 1) < 20) setTimeout(restore, 25);
      };
      land.current = restore;
    });
    return () => {
      off();
      window.removeEventListener("keydown", onKey, true);
    };
  }, []);
  // The new screen is drawn: its items register and the focus lands at once, in the same turn as
  // the screen change. No key can come in between and find the focus on nothing.
  useLayoutEffect(() => {
    scrollRoom(false);
    if (opened > 0) flipArrive(router.current().name === "app");
    const restore = land.current;
    land.current = null;
    if (!restore) return;
    registerDrawn();
    registerShown();
    restore();
    focusComing(null);
  }, [opened]);
  // A screen follows the focus from its first paint on (its pane, its hero, its scroll), which
  // is after the focus landed: it is told where the focus is once it listens.
  useEffect(() => {
    if (opened > 0) focus.repeat();
  }, [opened]);
  const screen = screenFor(route.name);
  // a screen without the large picture has the plain ground behind it
  const plain = screen?.room !== true;
  useLayoutEffect(() => {
    if (plain) setRoom({ picture: null });
  }, [plain, opened]);
  const problem =
    store.status === "impostor" || store.status === "port" || store.status === "silent"
      ? store.status
      : null;
  // (never an empty frame: the start stays until the first real data can be drawn)
  const state =
    store.status === "ready" && store.state?.catalogLoading !== true && !stringsPending()
      ? store.state
      : null;
  const { phase, frame } = useArrival(state !== null, route.name, problem !== null);
  return (
    <div class={"os-frame" + (phase === "rows" ? " arr" : phase === "hero" ? " arr w" : "")}>
      <Room />
      {problem ? (
        <StartScreen
          problem={problem}
          onRetry={() => {
            source.retry();
          }}
        />
      ) : frame ? (
        // (its words and places stay a moment under Home, which takes their place)
        <StartFrame key="start" reads={store.status === "ready"} />
      ) : null}
      {problem || !state ? null : (
        <div key="screens">
          <Screens home={home} route={route} opened={opened} gone={gone} />
          {store.away ? (
            <At {...NOTICE} class="os-notice os-away" layer>
              {t("notice.away")}
            </At>
          ) : store.restart ? (
            <At {...NOTICE} class="os-notice" layer>
              {t("notice.restart")}
            </At>
          ) : store.notice && !refusedBy(store.notice) ? (
            <Notice code={store.notice} />
          ) : null}
          {topBar(screen, state)}
          <ResultBox store={source} />
        </div>
      )}
      <Compare
        number={store.state?.compare}
        drawn={(number) => {
          // (a service that is gone shows another number when it is back)
          store.api?.numberDrawn(number).catch(() => undefined);
        }}
      />
    </div>
  );
}
