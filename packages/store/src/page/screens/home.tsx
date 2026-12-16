// SPDX-License-Identifier: GPL-3.0-only
// Home (Evening): the shown app over its key art, the Reviewed shelf, and every app's card peeking
// at the bottom (its heading and names show once focus moves down to it). Moving along the shelf
// crossfades the backdrop and the hero's words to the focused app once focus rests; Down to All
// apps moves the whole page up (one transform) until its title stands where the hero's top was,
// and the top bar away; each row further down moves it up a row more. Coming back (Back from an
// app page) finds the same app, card and row.

import { Component, h, type ComponentChildren, type VNode } from "preact";
import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import type { StoreState } from "../api";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { pictureOk, prefetchArt, setBackdrop, useFailedPictures } from "../art";
import { addCss } from "../css";
import { communityOf, dayText, listed, previewsOf } from "../entry-info";
import { focus } from "../focus";
import { layoutRect } from "../focusable";
import { Hero, heldFeatured } from "../home-hero";
import { AllApps, GRID, Shelf, shelfOf } from "../home-tiles";
import { addStrings, t } from "../i18n";
import { Button, Empty, At, iconState } from "../kit";
import { RunLine, useShown } from "../loading";
import { setBarHidden } from "../rail";
import { registerScreen, router } from "../router";
import { sharedStore, useStore } from "../state";
import { ev, FRAME, move } from "../tokens";
import { useKeptQr } from "../search-qr";
import { warmOnRest } from "../warm-text";

addStrings({
  "home.emptyTitle": "No apps to show yet",
  "home.emptyLead":
    "The TV could not reach the list of apps. Check its internet connection, then try again.",
  "home.refreshing": "Downloading the catalog…"
});

/** Rows' tops, and where All apps' title stands while it has focus. */
const ROWS = { shelf: 590, all: 1000, title: 132 };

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
    ".hm.down .hm-hero,.hm.down .hm-sh{transform:translateX(-1920px)}" +
    // All apps peeking at the bottom edge: its title, names (and the community shield) show once
    // it has focus. A row in full view (no shelf above it) shows them from the start.
    ".hm:not(.down) .hm-peek h4,.hm:not(.down) .hm-peek .lab,.hm:not(.down) .hm-peek .hm-cm svg{visibility:hidden}"
);

/** What Home showed last: the same app, card and icon when it comes back (to the same store). */
const memo: { app: string; col: number; allCol: number; of?: object } = {
  app: "",
  col: 0,
  allCol: 0
};

/** Its children as they were while `k` stays the same (a row Home need not draw again). */
class Same extends Component<{ k: string; children: ComponentChildren }> {
  shouldComponentUpdate(next: { k: string }): boolean {
    return next.k !== this.props.k;
  }
  render(): ComponentChildren {
    return this.props.children;
  }
}

/** The shelf: the previews first (what a developer came to see), then the featured app's row. */
function shelfWithPreviews(
  state: StoreState | null,
  all: CatalogEntry[],
  first: CatalogEntry | null
): CatalogEntry[] {
  return (previewsOf(state) as CatalogEntry[]).concat(first ? shelfOf(all, first) : []);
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
  // Check again downloads the catalog: the line says so until it answers (a failure is the notice)
  const [refreshing, setRefreshing] = useState(false);
  const shown = useShown(refreshing);
  const state = store.state;
  // the featured app stays while Home is open, or installing it would reorder the shelf under focus
  const held = useRef("");
  const first = state ? heldFeatured(state, held.current) : null;
  held.current = first ? first.id : "";
  const all = listed(state);
  const shelf = shelfWithPreviews(state, all, first);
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
  useLayoutEffect(() => {
    setPitch(drawnPitch(allKey.split(",")));
  }, [allKey]);
  // (listening before the focus lands on a card, as Back puts it)
  useLayoutEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = focus.onChange((id) => {
      // (a screen opened over Home: the hero stays as it was left)
      if (router.current().name !== "home" && timer !== undefined) clearTimeout(timer);
      if (id === null || router.current().name !== "home") return;
      // All apps takes the screen only when the focused card is not whole in the safe area where
      // it stands: a page that fits does not move
      const el = document.getElementById("f-" + id);
      const box = el ? layoutRect(el) : null;
      const whole = box !== null && box.h > 0 && box.y + box.h <= FRAME.h - FRAME.safeY;
      setDown((id.startsWith("home-all-") || id === "home-community") && !whole);
      if (id.startsWith("home-all-")) {
        const at = allKey.split(",").indexOf(id.slice(9));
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
      // the words fade out while focus moves and the new app's come in once it rests
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      if (card === memo.app) {
        setOut(false);
        return;
      }
      setOut(true);
      // the new app's words once the card's lift is over: nothing but the move during a move
      timer = setTimeout(() => {
        timer = undefined;
        memo.app = card;
        setApp(card);
        setOut(false);
      }, ev.ms.card);
    });
    return () => {
      off();
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [key, allKey]);
  const hero = shelf.find((e) => e.id === app) ?? lead;
  // a picture that will not load: the hero falls back to the icon (Home draws again)
  useFailedPictures();
  // the apps whose last job failed: their cards say so
  const failedKey = Object.keys(store.failed ?? {}).join(",");
  const owned = ownedOf(state);
  const ownedKey = JSON.stringify(owned);
  // the icons kept and given up: a card drawn while its icon was on its way draws again
  const iconsKey = JSON.stringify(state?.icons ?? {});
  // the art prepared for the store, else the lit icon (a screenshot is never a hero)
  const shotOf = (e: CatalogEntry): string | undefined => [e.art?.hero?.sha256].find(pictureOk);
  const shot = hero ? shotOf(hero) : undefined;
  useEffect(() => {
    // with All apps focused the art goes: the cards stand on the plain ground
    if (onTop) setBackdrop(down ? null : hero, "hero", shot);
  }, [hero?.id, shot, down, onTop]);
  // the other shelf apps' key art, drawn while nothing else happens
  useEffect(() => {
    // (an app whose icon is on its way has no hero yet)
    const drawable = shelf.filter((e) => shotOf(e) ?? iconState(e.id) !== "wait");
    prefetchArt(drawable, ["hero", "veil"], shotOf);
    prefetchArt(
      drawable.filter((e) => !shotOf(e)),
      ["lit"]
    );
    // the app page's soft copy, only from art prepared for the store: without it the ground is plain
    prefetchArt(
      shelf.filter((e) => e.art?.hero),
      ["soft"]
    );
    // (again as icons arrive, after an install)
  }, [key, iconsKey]);
  useEffect(() => {
    setBarHidden(onTop && down);
  }, [down, onTop]);
  // The first date formatter loads the TV's locale data (tens of ms on a TV): do it while Home
  // rests, not while an app page opens.
  useEffect(() => {
    const warm = setTimeout(() => {
      dayText(new Date().toISOString());
    }, 1500);
    return () => {
      clearTimeout(warm);
    };
  }, []);
  // (so are the fonts the app page's language names need)
  useEffect(warmOnRest, []);
  // and the phone's code Search shows
  useKeptQr(state?.phone);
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
        <div class="os-ld os-empty-st">
          <RunLine width={120} />
          <span>{t("home.refreshing")}</span>
        </div>
      ) : null;
    return (
      <Empty title={t("home.emptyTitle")} lead={t("home.emptyLead")} status={status}>
        <Button
          id="home-retry"
          group="home-actions"
          initial
          icon="refresh"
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
      </Empty>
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
      <Hero entry={hero} state={state} store={store} out={out} art={!!shot} />
      {/* the rows draw again only when what they show changes, not when the hero does */}
      {shelf.length > 0 ? (
        <Same k={key + "|" + String(col) + "|" + failedKey + "|" + iconsKey + "|" + ownedKey}>
          <At x={0} y={ROWS.shelf} w={1920} class="hm-sh">
            <Shelf entries={shelf} col={col} failed={store.failed} owned={owned} />
          </At>
        </Same>
      ) : null}
      <Same
        k={
          allKey +
          "|" +
          String(community) +
          "|" +
          String(allRow) +
          "|" +
          failedKey +
          "|" +
          iconsKey +
          "|" +
          ownedKey
        }
      >
        <At x={0} y={allTop} w={1920} class={"hm-all" + (peeks ? " hm-peek" : "")}>
          <AllApps
            entries={all}
            community={community}
            row={allRow}
            failed={store.failed}
            owned={owned}
            onCommunity={() => {
              router.push("search");
            }}
          />
        </At>
      </Same>
    </div>
  );
}

registerScreen({
  name: "home",
  rail: "home",
  art: true,
  render: function () {
    return <Home />;
  }
});
