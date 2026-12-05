// SPDX-License-Identifier: GPL-3.0-only
// Home (Evening): the shown app over its key art, the "For the evening" shelf, and every app's
// icon peeking at the bottom (its heading and names show once focus moves down to it). Moving along the shelf crossfades the backdrop and the hero's words
// to the focused app once focus rests; Down to the icon row moves the whole page up (one transform)
// and the top bar away. Coming back (Back from an app page) finds the same app, card and row.

import { Component, h, type ComponentChildren, type VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { prefetchArt, setBackdrop } from "../art";
import { addCss } from "../css";
import { communityOf, dayText, entries } from "../entry-info";
import { focus } from "../focus";
import { Hero, featured } from "../home-hero";
import { AllApps, Shelf, shelfOf } from "../home-tiles";
import { addStrings, t } from "../i18n";
import { Button, Empty, At } from "../kit";
import { RunLine, useShown } from "../loading";
import { setBarHidden } from "../rail";
import { registerScreen, router } from "../router";
import { sharedStore, useStore } from "../state";
import { ev, move } from "../tokens";

addStrings({
  "home.emptyTitle": "No apps to show yet",
  "home.emptyLead":
    "The TV could not reach the list of apps. Check its internet connection, then try again.",
  "home.refreshing": "Downloading the catalog…"
});

/** Rows' tops, and how far the page moves up while the icon row has focus. */
const ROWS = { shelf: 604, all: 984, down: 240 };

addCss(
  ".hm{position:absolute;left:0;top:0;width:1920px;height:1080px;transition:" +
    move("transform", ev.ms.scroll) +
    "}" +
    ".hm.down{transform:translateY(-" +
    String(ROWS.down) +
    "px)}" +
    ".hm-hero{transition:" +
    move("opacity", ev.ms.card) +
    "}" +
    // (gone once faded: visibility flips after the fade and never animates)
    ".hm.down .hm-hero{opacity:0;visibility:hidden;transition:" +
    move("opacity", ev.ms.card) +
    ",visibility 0s linear " +
    String(ev.ms.card) +
    "ms}" +
    // the shelf's names make room for the icon row's heading while it has focus
    ".hm.down .hm-sh .lab{opacity:0}" +
    // the icon row peeks: its names (and the community shield) show once it has focus
    ".hm-all h4,.hm-all .lab,.hm-all .hm-cm svg{visibility:hidden}" +
    ".hm.down .hm-all h4,.hm.down .hm-all .lab,.hm.down .hm-all .hm-cm svg{visibility:visible}"
);

/** What Home showed last: the same app, card and icon when it comes back. */
const memo = { app: "", col: 0, allCol: 0 };

/** Its children as they were while `k` stays the same (a row Home need not draw again). */
class Same extends Component<{ k: string; children: ComponentChildren }> {
  shouldComponentUpdate(next: { k: string }): boolean {
    return next.k !== this.props.k;
  }
  render(): ComponentChildren {
    return this.props.children;
  }
}

function Home(): VNode | null {
  const store = useStore(sharedStore());
  // Check again downloads the catalog: the line says so until it answers (a failure is the notice)
  const [refreshing, setRefreshing] = useState(false);
  const shown = useShown(refreshing);
  const state = store.state;
  const first = state ? featured(state) : null;
  const all = entries(state);
  const shelf = first ? shelfOf(all, first) : [];
  const ids = shelf.map((e) => e.id);
  const [app, setApp] = useState(memo.app && ids.includes(memo.app) ? memo.app : (first?.id ?? ""));
  const [out, setOut] = useState(false);
  const [col, setCol] = useState(Math.min(memo.col, Math.max(0, ids.length - 1)));
  const [allCol, setAllCol] = useState(memo.allCol);
  const [down, setDown] = useState(false);
  memo.app = app;
  const key = ids.join(",");
  const allKey = all.map((e) => e.id).join(",");
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = focus.onChange((id) => {
      if (id === null) return;
      setDown(id.startsWith("home-all-") || id === "home-community");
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
      timer = setTimeout(() => {
        timer = undefined;
        memo.app = card;
        setApp(card);
        setOut(false);
      }, ev.ms.text);
    });
    return () => {
      off();
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [key, allKey]);
  const hero = shelf.find((e) => e.id === app) ?? first;
  const shots = state?.screenshots ?? {};
  const list = hero ? (shots[hero.id] as string[] | undefined) : undefined;
  const shot = list ? list[0] : undefined;
  useEffect(() => {
    // with the icon row focused the art steps back: its soft copy, without the lit icon
    setBackdrop(hero, down ? "soft" : "hero", shot);
  }, [hero?.id, shot, down]);
  // the other shelf apps' key art, drawn while nothing else happens
  useEffect(() => {
    prefetchArt(shelf, ["hero", "lit", "soft"]);
  }, [key]);
  useEffect(() => {
    setBarHidden(down);
  }, [down]);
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
    <div class={"hm" + (down ? " down" : "")}>
      <Hero entry={hero} state={state} store={store} out={out} />
      {/* the rows draw again only when what they show changes, not when the hero does */}
      <Same k={key + "|" + String(col) + "|" + shelf.map((e) => String(shots[e.id])).join(",")}>
        <At x={0} y={ROWS.shelf} w={1920} class="hm-sh">
          <Shelf entries={shelf} col={col} shots={shots} />
        </At>
      </Same>
      <Same k={allKey + "|" + String(allCol) + "|" + String(community)}>
        <At x={0} y={ROWS.all} w={1920} class="hm-all">
          <AllApps
            entries={all}
            col={allCol}
            community={community}
            onCommunity={() => {
              router.push("search", { line: "community" });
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
