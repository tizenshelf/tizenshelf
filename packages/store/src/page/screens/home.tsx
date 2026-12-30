// SPDX-License-Identifier: GPL-3.0-only
// Home: the shown app's words and buttons beside its large picture (room.tsx), the Reviewed shelf,
// and every app's card peeking at the bottom (its heading and names show once focus moves down to
// it). Moving along the shelf takes the words away; once the focus rests, the new app's words,
// picture and light come once. Down to All apps moves the whole page up (one transform) until its
// title stands where the hero's top was, and the top bar away; each row further down moves it up a
// row more. Coming back (Back from an app page) finds the same app, card and row.

import { h, type VNode } from "preact";
import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import type { StoreState } from "../api";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { afterMove, atRest, keysFast } from "../art";
import { addCss } from "../css";
import { jobOf, jobShare, useJobRoom, usePace } from "../app-progress";
import { communityOf, dayText, installedApp, listed, previewsOf } from "../entry-info";
import { focus } from "../focus";
import { layoutRect } from "../focusable";
import { Hero, heldFeatured, offered } from "../home-hero";
import { AllApps, GRID, Shelf, shelfOf } from "../home-tiles";
import { addStrings, t } from "../i18n";
import { Button, At, iconState, Same } from "../kit";
import { nextPart } from "../next-part";
import { notInstalled } from "../install-problem";
import { RunLine, useShown } from "../loading";
import { setBarHidden } from "../rail";
import { registerScreen, router } from "../router";
import { setRoom, useAway, warmTile, warmTiles } from "../room";
import { isArriving, onArrived, Stuck } from "../start-frame";
import { sharedStore, useStore, type LiveJob, type StoreView } from "../state";
import { ev, FRAME, move } from "../tokens";
import { warmOnRest } from "../warm-text";

addStrings({
  "home.emptyTitle": "No apps to show yet",
  "home.emptyLead":
    "The TV could not reach the list of apps. Check its internet connection, then try again.",
  "home.noAnswer": "No answer from the internet",
  "home.refreshing": "Downloading the catalog…"
});

/** Rows' tops, and where All apps' title stands while it has focus. */
const ROWS = { shelf: 604, all: 1004, title: 131 };

/**
 * How far the page moves up for All apps' card `at` (-1: focus is above it), its top at `top`,
 * its rows `pitch` apart.
 */
export function pageShift(at: number, top: number, pitch = GRID.pitch): number {
  if (at < 0) return 0;
  const row = Math.floor(at / GRID.cols);
  return top - ROWS.title + Math.max(0, row - 1) * pitch;
}

/** All apps' row pitch as drawn (it grows with the text size), or the default one. */
function drawnPitch(ids: string[]): number {
  if (ids.length <= GRID.cols) return GRID.pitch;
  const a = document.getElementById("f-home-all-" + ids[0]);
  const b = document.getElementById("f-home-all-" + ids[GRID.cols]);
  return a && b ? b.offsetTop - a.offsetTop : GRID.pitch;
}

/**
 * What of the cards on the light fades, each a layer: the icon, the ring, a job's cover. By their
 * names: with "*" the engine works out every box of Home again when the class of the screen changes.
 */
const lit = (when: string): string =>
  [".os-art-w", ".hm-cm", ".job-c", ".art:after"].map((x) => when + " .hm-lit " + x).join(",");

addCss(
  ".hm{position:absolute;left:0;top:0;width:1920px;height:1080px;transition:" +
    move("transform", ev.ms.scroll) +
    "}" +
    // the hero and the shelf go at once while All apps has the screen, and come back at once.
    // Neither fades nor rides the move: a fading box with layers inside is drawn off screen first,
    // and either one doubles what each frame of the move draws. They go off the frame as layers,
    // drawing and all: hidden, their drawing was dropped and made again while the page came back
    // up (24 tiles on a TV in the move's first 150 ms)
    ".hm-hero{position:absolute;left:0;top:0;width:1920px;height:1080px}" +
    ".hm-hero,.hm-sh{will-change:transform}" +
    // The rows go and come back together as an app's page opens over Home and closes. The rows as
    // one box would be drawn into a picture of the frame's size first, in each frame of the fade
    // (10 ms of a frame's 16.7 under the throttle). So what lies on the light fades card by card,
    // and what lies on the plain ground goes under two fields of the ground.
    ".hm-low{position:absolute;left:0;top:0;width:1920px;height:1080px;will-change:transform}" +
    ".hm-lit .os-art-w{will-change:opacity}" +
    lit(".back") +
    "{transition:" +
    move("opacity", ev.ms.text, ev.fadeEase) +
    " 40ms}" +
    // (the heading; and from under the cards on, where a lifted one's ring ends)
    ".hm-fd{position:absolute;left:0;top:588px;width:900px;height:56px;background:" +
    ev.ground +
    ";opacity:0;will-change:opacity;transition:" +
    move("opacity", ev.ms.text, ev.fadeEase) +
    " 40ms}.hm-fd+.hm-fd{top:936px;width:1920px;height:9999px}" +
    ".under .hm-hero{transform:translateX(-1920px)}" +
    ".under .hm-low{transform:translateX(-1920px);transition:transform 0s linear 120ms}" +
    lit(".under") +
    "{opacity:0;transition:" +
    move("opacity", 120, ev.fadeEase) +
    "}" +
    ".under .hm-fd{opacity:1;transition:" +
    move("opacity", 120, ev.fadeEase) +
    "}" +
    "@keyframes hm-up{from{transform:translateY(24px)}to{transform:none}}" +
    ".back .hm-low{animation:hm-up 300ms " +
    ev.ease +
    " 40ms backwards}" +
    ".hm-run{margin-right:18px}" +
    ".hm.down .hm-hero,.hm.down .hm-sh{transform:translateX(-1920px)}" +
    // (over the rule that ends every move with the TV's setting for less motion: short fades stay)
    "@media (prefers-reduced-motion:reduce){.back .hm-low{animation:none}.ev .hm-low," +
    lit(".ev") +
    ",.ev .hm-fd,.ev .hm-tx h2,.ev .hm-tx p,.ev .hm-st,.ev .hm-sh-c{transition-duration:160ms,0s!important;transition-delay:0s!important}}"
);

/** What Home showed last: the same app, card and icon when it comes back (to the same store). */
const memo: { app: string; col: number; allCol: number; of?: object } = {
  app: "",
  col: 0,
  allCol: 0
};

/**
 * The shelf: the entries a computer sent first (what a developer came to see), then the featured
 * app's row. Those that wait in the catalog are in Testing.
 */
function shelfWithPreviews(
  state: StoreState | null,
  all: CatalogEntry[],
  first: CatalogEntry | null
): CatalogEntry[] {
  const sent: CatalogEntry[] = previewsOf(state).filter((e) => e.pull === undefined);
  return sent.concat(first ? shelfOf(all, first) : []);
}

/** What each card tells Voice Guide after its name: installed, or an update ready. */
function ownedOf(state: StoreState | null): Record<string, string> {
  const owned: Record<string, string> = {};
  state?.apps.forEach((a) => {
    if (a.status === "installed")
      owned[a.entryId] = t(
        a.updateVersion === null ? "common.installed" : "common.updateAvailable"
      );
  });
  return owned;
}

/** The large picture and its light, as the shown app and its job want them. */
function useHeroRoom(
  hero: CatalogEntry | null,
  store: StoreView,
  out: boolean,
  down: boolean,
  onTop: boolean
): void {
  const job = hero ? jobOf(store, hero.id) : undefined;
  const failed =
    hero !== null &&
    !job &&
    notInstalled(store.failed?.[hero.id]) &&
    installedApp(store.state, hero.id) === null;
  const room = useJobRoom(hero?.id ?? "", job, failed, usePace(jobShare(job)));
  const away = useAway(down, out);
  useLayoutEffect(() => {
    if (!onTop) return;
    if (hero)
      setRoom({
        picture: hero,
        away: away,
        out: out,
        back: 160,
        ...room,
        ...(out ? { light: 0, ms: 120 } : {})
      });
    else setRoom({ picture: "mark", dim: true, light: 0.15 });
  }, [hero?.id, hero && iconState(hero.id), out, away, onTop, room.light, room.cover]);
}

/** The rows of All apps the page shows when it first moves to them: two, and the edge of a third. */
const SEEN = 3;

/**
 * How many rows All apps has: while Home arrives only the one in sight, then those of the page's
 * first move, one to a frame. The others come one by one while the remote rests, or as the focus
 * gets near them (`need`): drawn all at once, they held up the page's move.
 */
function useRows(apps: number): { rows: number; whole: boolean; need: (rows: number) => void } {
  const [rows, setRows] = useState(isArriving() ? 1 : Infinity);
  const whole = rows * GRID.cols >= apps;
  useEffect(() => {
    if (whole) return;
    const more = (): void => {
      setRows((n) => n + 1);
    };
    if (rows >= SEEN) return atRest(more);
    let cancel: (() => void) | undefined;
    const next = (): void => {
      cancel = nextPart(more);
    };
    if (isArriving()) cancel = onArrived(next);
    else next();
    return () => {
      if (cancel) cancel();
    };
  }, [rows, whole]);
  return {
    rows: rows,
    whole: whole,
    need: (least) => {
      setRows((n) => Math.max(n, least));
    }
  };
}

/** What Home gets ready for the app's page while it rests, once all of it is there. */
function useWarmth(whole: boolean): void {
  // The first date formatter loads the TV's locale data (tens of ms on a TV): do it while Home
  // rests, not while an app page opens.
  useEffect(() => {
    if (!whole) return;
    const warm = setTimeout(() => {
      dayText(new Date().toISOString());
    }, 1500);
    return () => {
      clearTimeout(warm);
    };
  }, [whole]);
  // (so are the fonts the app page's language names need)
  useEffect(() => {
    if (whole) return warmOnRest();
  }, [whole]);
}

/** Counts Home's showings: what changed while it was away is there at once as it comes back. */
function useVisit(onTop: boolean): number {
  const visit = useRef({ onTop: onTop, n: 0 }).current;
  if (onTop && !visit.onTop) visit.n += 1;
  visit.onTop = onTop;
  return visit.n;
}

function Home(): VNode | null {
  // a new store (the screen checker's next render; never on the TV) starts Home afresh
  if (memo.of !== sharedStore()) {
    memo.app = "";
    memo.col = 0;
    memo.allCol = 0;
    memo.of = sharedStore();
  }
  // Home stays drawn, hidden, under a screen opened from it (shell.tsx): the backdrop, the top bar
  // and the focus belong to that screen until Home shows again, and so does the page's time
  const onTop = router.current().name === "home";
  const store = useStore(sharedStore(), !onTop);
  const visit = useVisit(onTop);
  // Check again downloads the catalog: the line says so until it answers (a failure is the notice)
  const [refreshing, setRefreshing] = useState(false);
  const shown = useShown(refreshing);
  const state = store.state;
  // the featured app stays while Home is open, or installing it would reorder the shelf under focus
  const held = useRef("");
  const first = state ? heldFeatured(state, held.current) : null;
  held.current = first ? first.id : "";
  const all = listed(state);
  const shelf = shelfWithPreviews(state, offered(state), first);
  const ids = shelf.map((e) => e.id);
  const lead = shelf.length > 0 ? shelf[0] : first;
  const [app, setApp] = useState(memo.app && ids.includes(memo.app) ? memo.app : (lead?.id ?? ""));
  const [out, setOut] = useState(false);
  const [col, setCol] = useState(Math.min(memo.col, Math.max(0, ids.length - 1)));
  const [allCol, setAllCol] = useState(memo.allCol);
  const [down, setDown] = useState(false);
  const allTop = shelf.length > 0 ? ROWS.all : ROWS.shelf;
  // the row only peeks when its cards do not fit above the screen's bottom edge where it sits
  const peeks = allTop + GRID.h > 1080;
  const allRow = down ? Math.floor(allCol / GRID.cols) : -1;
  memo.app = app;
  const key = ids.join(",");
  const allKey = all.map((e) => e.id).join(",");
  // the rows as drawn (they peek below the shelf), before the page first moves to them
  const [pitch, setPitch] = useState(GRID.pitch);
  const { rows, whole, need } = useRows(all.length);
  useLayoutEffect(() => {
    setPitch(drawnPitch(allKey.split(",")));
  }, [allKey, rows > 1]);
  // (listening before the focus lands on a card, as Back puts it)
  useLayoutEffect(() => {
    let cancel: (() => void) | undefined;
    const off = focus.onChange((id) => {
      // (a screen opened over Home: the hero stays as it was left)
      if (router.current().name !== "home") cancel?.();
      if (id === null || router.current().name !== "home") return;
      // All apps takes the screen only when the focused card is not whole in the safe area where
      // it stands: a page that fits does not move
      const el = document.getElementById("f-" + id);
      const box = el ? layoutRect(el) : null;
      const whole = box !== null && box.h > 0 && box.y + box.h <= FRAME.h - FRAME.safeY;
      setDown((id.startsWith("home-all-") || id === "home-community") && !whole);
      if (id.startsWith("home-all-")) {
        const at = allKey.split(",").indexOf(id.slice(9));
        // (with the row under it, which the page shows and the next key goes to)
        need(Math.max(SEEN, Math.floor(at / GRID.cols) + 2));
        memo.allCol = at;
        setAllCol(at);
      } else if (id === "home-community") {
        memo.allCol = allKey.split(",").length;
        setAllCol(memo.allCol);
      }
      if (!id.startsWith("home-card-")) return;
      const card = id.slice(10);
      const at = key.split(",").indexOf(card);
      memo.col = at;
      setCol(at);
      // the words are the new app's at once; while keys follow each other fast there are none
      cancel?.();
      if (card === memo.app) {
        setOut(false);
        return;
      }
      setOut(keysFast());
      const next = shelf.find((e) => e.id === card);
      if (next) warmTile(next);
      cancel = afterMove(() => {
        memo.app = card;
        setApp(card);
        setOut(false);
      });
    });
    return () => {
      off();
      cancel?.();
    };
  }, [key, allKey]);
  const hero = shelf.find((e) => e.id === app) ?? lead;
  // the apps whose last job failed: their cards say so
  const failedKey = Object.keys(store.failed ?? {}).join(",");
  const owned = ownedOf(state);
  const ownedKey = JSON.stringify(owned);
  const jobs: Record<string, LiveJob> = {};
  all.concat(shelf).forEach((e) => {
    const job = jobOf(store, e.id);
    if (job) jobs[e.id] = job;
  });
  const jobsKey = JSON.stringify(jobs);
  // the icons kept and given up: a card drawn while its icon was on its way draws again
  const iconsKey = JSON.stringify(state?.icons ?? {});
  useHeroRoom(hero, store, out, down, onTop);
  // the shelf apps' large pictures and their colours, made ready while nothing else happens
  useEffect(() => {
    // (an app whose icon is on its way has none yet; again as icons arrive, after an install)
    if (whole && onTop) return warmTiles(shelf.filter((e) => iconState(e.id) !== "wait"));
  }, [key, iconsKey, whole, onTop]);
  useLayoutEffect(() => {
    setBarHidden(onTop && down);
  }, [down, onTop]);
  useWarmth(whole);
  // the first app's large picture is ready when it takes the mark's place
  useEffect(() => {
    if (hero && isArriving()) warmTile(hero);
  }, []);
  useEffect(
    () => () => {
      setBarHidden(false);
    },
    []
  );
  if (!state) return null;
  const community = communityOf(state).length;
  if (!hero) {
    const status =
      shown === "shown" ? (
        <div class="os-ld hm-st">
          <RunLine width={120} class="hm-run" />
          <span>{t("home.refreshing")}</span>
        </div>
      ) : null;
    return (
      <Stuck
        title={t("home.emptyTitle")}
        lead={t("home.emptyLead")}
        status={t("home.noAnswer")}
        busy={status}
      >
        <Button
          id="home-retry"
          group="home-actions"
          initial
          label={t("settings.health.again")}
          onSelect={() => {
            const api = store.api;
            if (!api || refreshing) return;
            setRefreshing(true);
            const done = (): void => {
              setRefreshing(false);
            };
            api.refreshCatalog().then(done, done);
          }}
        />
        <Button
          id="home-health"
          group="home-actions"
          kind="secondary"
          label={t("settings.health")}
          onSelect={() => {
            router.go("settings", { pane: "health" });
          }}
        />
      </Stuck>
    );
  }
  return (
    <div
      class={"hm" + (down ? " down" : "")}
      style={
        down
          ? { transform: "translateY(-" + String(pageShift(allCol, allTop, pitch)) + "px)" }
          : undefined
      }
    >
      <Hero entry={hero} state={state} store={store} out={out} visit={visit} />
      {/* the rows draw again only when what they show changes, not when the hero does. (All apps
          first: the strips over its names never cover the shelf's) */}
      <div class="hm-low">
        <Same
          k={[
            allKey,
            whole ? community : -rows,
            allRow,
            failedKey,
            iconsKey,
            ownedKey,
            jobsKey,
            pitch,
            String(peeks)
          ].join("|")}
        >
          <At x={0} y={allTop} w={1920} class={"hm-all" + (shelf.length > 0 ? "" : " hm-lit")}>
            <AllApps
              entries={whole ? all : all.slice(0, rows * GRID.cols)}
              community={whole ? community : 0}
              row={allRow}
              peeks={peeks}
              pitch={pitch}
              failed={store.failed}
              owned={owned}
              jobs={jobs}
              onCommunity={() => {
                router.push("search");
              }}
            />
          </At>
        </Same>
        {shelf.length > 0 ? (
          <Same k={[key, col, failedKey, iconsKey, ownedKey, jobsKey].join("|")}>
            <At x={0} y={ROWS.shelf} w={1920} class="hm-sh hm-lit">
              <Shelf entries={shelf} col={col} failed={store.failed} owned={owned} jobs={jobs} />
            </At>
          </Same>
        ) : null}
        <i class="hm-fd" />
        <i class="hm-fd" />
      </div>
    </div>
  );
}

registerScreen({
  name: "home",
  rail: "home",
  room: true,
  still: true,
  render: function () {
    return <Home />;
  }
});
