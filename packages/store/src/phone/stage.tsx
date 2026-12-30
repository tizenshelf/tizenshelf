// SPDX-License-Identifier: GPL-3.0-only
// The phone page once the phone is in: the list, and over it what a search finds, your TV and an app,
// each on a layer of its own, so that the list is never drawn again. Each layer scrolls by itself and
// the document never does: a browser hides and shows its address bar with the document, and the bar at
// the bottom would jump with it. This file moves the layers when what is true changes; index.tsx says
// what is true.

import { Fragment, h, type RefObject, type VNode } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import { asksFirst } from "@tizenshelf/core/dist/labels";
import { t } from "../page/i18n";
import { Icon } from "../page/icons";
import { searchEntries } from "../page/search-model";
import { go, lessMotion, SOFT } from "./motion";
import { ask, type PhoneState } from "./net";
import { edgeOf } from "./tile";
import {
  AppBar,
  AppPage,
  Away,
  BackButton,
  iconOf,
  nameOf,
  Question,
  type Refused,
  Results,
  Row,
  type Standing,
  standingOf,
  Tabs,
  TvPage
} from "./views";

/** A step of the browser's history. */
export interface Place {
  app?: string;
  ask?: boolean;
  tv?: boolean;
  find?: boolean;
}

/** Letters go to the TV at most this often. */
const LETTERS_MS = 110;
/** The longest a layer moves; what is under it then takes no part any more. */
const MOVED_MS = 340;
const GROUND = "#0d0c0b";

interface StageProps {
  state: PhoneState;
  /** Why the TV is away, null while it answers. */
  away: "lost" | "closed" | null;
  place: Place;
  asked: string[];
  refused: Refused | null;
  onOpen: (place: Place) => void;
  onBack: () => void;
  onInstall: (id: string, agreed: boolean) => void;
  onStop: (id: string) => void;
  onLeave: () => void;
}

const show = (el: HTMLElement | null, yes: boolean): void => {
  if (el) el.style.visibility = yes ? "visible" : "hidden";
};

/** The question before an install: it comes up from the bottom, and is there until it is down again. */
function Asking(props: {
  entry: CatalogEntry;
  state: PhoneState;
  open: boolean;
  /** It was answered with yes: it leaves behind the progress. */
  agreed: boolean;
  onNo: () => void;
  onYes: () => void;
}): VNode | null {
  const { entry, state, open } = props;
  const [there, setThere] = useState(false);
  const scrim = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = sheet.current;
    if (!box) return;
    if (open) {
      setThere(true);
      // (asked again while it leaves: it turns where it is)
      go(scrim.current, { o: 1 }, 240, { ease: SOFT, from: there ? undefined : { o: 0 } });
      go(box, { o: 1 }, 60, { ease: SOFT, from: there ? undefined : { o: 0 } });
      go(box, { y: 0 }, 380, { from: there ? undefined : { y: box.offsetHeight } });
      return;
    }
    go(scrim.current, { o: 0 }, 220, { ease: SOFT });
    go(box, { y: box.offsetHeight }, 260, { ease: SOFT });
    if (lessMotion()) go(box, { o: 0 }, 160, { ease: SOFT });
    const timer = setTimeout(() => {
      setThere(false);
    }, 280);
    return () => {
      clearTimeout(timer);
    };
  }, [open]);
  if (!(open || there)) return null;
  return (
    <div class={"ask" + (props.agreed ? " yes" : "")} inert={!open}>
      <div class="sc" ref={scrim} onClick={props.onNo} />
      <div
        class="qu"
        ref={sheet}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ask"
        onKeyDown={(event) => {
          if (event.key === "Escape") props.onNo();
        }}
      >
        <Question entry={entry} state={state} onNo={props.onNo} onYes={props.onYes} />
      </div>
    </div>
  );
}

/** Sends what is typed to the TV's Search, not at every letter. */
function useLetters(): (text: string) => void {
  const last = useRef({ at: 0, timer: 0 }).current;
  return (text) => {
    clearTimeout(last.timer);
    last.timer = window.setTimeout(
      () => {
        last.at = performance.now();
        void ask("search", { text });
      },
      Math.max(0, last.at + LETTERS_MS - performance.now())
    );
  };
}

/** Keeps the search field above the phone's keyboard, and what is found in sight. */
function useKeyboard(
  results: RefObject<HTMLElement>,
  field: RefObject<HTMLElement>,
  shade: RefObject<HTMLElement>
): void {
  useEffect(() => {
    const view = window.visualViewport;
    if (!view) return;
    let up = 0;
    const fit = (): void => {
      // (enlarged with two fingers, it is no keyboard that hides a part)
      const here = view.scale < 1.01;
      // the browser moves the page up to show the field: what is found stays with what is seen
      const top = here ? Math.round(view.offsetTop) : 0;
      if (results.current) results.current.style.top = String(top) + "px";
      const lift = here ? Math.max(0, Math.round(innerHeight - view.height) - top) : 0;
      if (lift === up) return;
      const ms = lift > up ? 260 : 200;
      up = lift;
      results.current?.style.setProperty("--k", String(up) + "px");
      go(field.current, { y: -up }, ms);
      go(shade.current, { y: -up }, ms);
    };
    view.addEventListener("resize", fit);
    view.addEventListener("scroll", fit);
    return () => {
      view.removeEventListener("resize", fit);
      view.removeEventListener("scroll", fit);
    };
  }, []);
}

/** The search: its field in the bar's place, and what it finds over the list. A letter draws only this. */
function Search(props: {
  state: PhoneState;
  /** It is open, also under an app that it found. */
  on: boolean;
  /** The bar shows it. */
  front: boolean;
  field: RefObject<HTMLLabelElement>;
  shade: RefObject<HTMLElement>;
  standing: (id: string) => Standing;
  onSearching: (yes: boolean) => void;
  onOpen: (id: string) => void;
  onBack: () => void;
}): VNode {
  const { on, field } = props;
  const [query, setQuery] = useState("");
  const results = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const send = useLetters();
  useKeyboard(results, field, props.shade);
  const type = (text: string): void => {
    setQuery(text);
    send(text);
    props.onSearching(text.trim() !== "");
  };
  useLayoutEffect(() => {
    if (!on && query !== "") type("");
  }, [on]);
  useLayoutEffect(() => {
    if (!props.front) input.current?.blur();
  }, [props.front]);
  const searching = on && query.trim() !== "";
  return (
    <Fragment>
      <div
        class="v re"
        ref={results}
        inert={!props.front}
        style={{ visibility: searching ? "visible" : "hidden" }}
      >
        <div class="in">
          {searching ? (
            <Results
              state={props.state}
              query={query}
              standing={props.standing}
              onOpen={props.onOpen}
            />
          ) : null}
        </div>
      </div>
      <label class={"b se" + (props.front ? " on" : "")} ref={field}>
        <Icon name="search" size={20} />
        <input
          ref={input}
          type="text"
          inputMode="search"
          enterkeyhint="search"
          autocomplete="off"
          autocorrect="off"
          spellcheck={false}
          maxLength={40}
          value={query}
          placeholder={t("phone.search")}
          aria-label={t("phone.search")}
          onFocus={() => {
            // (the TV may show something else since then)
            if (query) send(query);
          }}
          onInput={(event) => {
            type(event.currentTarget.value);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
          }}
        />
        <button type="button" aria-label={t("phone.close")} onClick={props.onBack}>
          <Icon name="cross" size={20} />
        </button>
      </label>
    </Fragment>
  );
}

/** The phone's status bar takes the colour at the top of the page. */
const paintTop = (color: string | undefined): void => {
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", color ?? GROUND);
};

export function Stage(props: StageProps): VNode {
  const { state, away, place } = props;
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const tv = useRef<HTMLDivElement>(null);
  const lid = useRef<HTMLDivElement>(null);
  const shade = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLLabelElement>(null);
  /** The app whose page is in the document: open, or the last that was. */
  const held = useRef<string | null>(null);
  const [still, setStill] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [tvLeaves, setTvLeaves] = useState(false);

  const entries = state.catalog?.entries ?? [];
  const standing = (id: string): Standing => standingOf(state, id, props.asked, props.refused);
  const open = entries.find((entry) => entry.id === place.app)?.id ?? null;
  if (open) held.current = open;
  const shown = entries.find((entry) => entry.id === held.current);
  const asking = !!place.ask && open !== null && !away;
  const bar = away ? "away" : open ? "app" : place.find ? "find" : "tabs";
  // what is covered takes no part, once nothing moves: it would hold the first frame up
  const covered = open !== null || !!place.tv || searching;
  useLayoutEffect(() => {
    const box = list.current;
    if (!box) return;
    if (!covered) {
      box.inert = false;
      return;
    }
    const timer = setTimeout(() => {
      box.inert = true;
    }, MOVED_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [covered]);

  // ---- your TV ----
  const tvWas = useRef(false);
  useLayoutEffect(() => {
    if (tvWas.current === !!place.tv) return;
    tvWas.current = !!place.tv;
    if (place.tv) {
      show(tv.current, true);
      setTvLeaves(true);
      go(tv.current, { o: 1 }, 120, { ease: SOFT, from: { o: 0 } });
      return;
    }
    go(tv.current, { o: 0 }, 120, {
      ease: SOFT,
      end: () => {
        show(tv.current, false);
        setTvLeaves(false);
      }
    });
  }, [place.tv]);

  // ---- an app's tile grows out of its place in the list into the page, and goes back ----
  const wasOpen = useRef<string | null | undefined>(undefined);
  const top = useRef<IntersectionObserver | null>(null);
  useLayoutEffect(() => {
    const was = wasOpen.current;
    wasOpen.current = open;
    const box = page.current;
    const big = box?.querySelector<HTMLElement>(".big");
    if ((was ?? null) === open || !box || !big) return;
    const ground = box.querySelector<HTMLElement>(".bg");
    const texts = Array.from(box.querySelectorAll<HTMLElement>(".tx,.sh,.fa"));
    const id = open ?? was;
    // (what a search found lies over the list)
    const rows = Array.from(root.current?.querySelectorAll<HTMLElement>(".ap") ?? []).filter(
      (one) => one.dataset.id === id
    );
    const small = rows.at(place.find ? -1 : 0)?.querySelector<HTMLElement>(".til");
    // where the tile stands in the list, for the picture; null when that is out of sight
    const inList = (): { x: number; y: number; s: number } | null => {
      const from = small?.getBoundingClientRect();
      if (!from?.width || from.bottom < 0 || from.top > innerHeight) return null;
      const s = from.width / big.offsetWidth;
      return {
        x: from.left - big.offsetLeft,
        y: from.top - big.offsetTop + box.scrollTop + (from.height - big.offsetHeight * s) / 2,
        s
      };
    };
    top.current?.disconnect();
    if (open) {
      const entry = shown;
      // (an app that the address opened is there at once)
      const quick = was === undefined;
      // these ask the browser where things are: together, before anything moves, it works that out once
      show(box, true);
      box.scrollTop = 0;
      box.querySelector("h1")?.focus({ preventScroll: true });
      const from = quick || lessMotion() ? null : inList();
      const stands = (): void => {
        setStill(open);
        // the picture is under the status bar, until the page is scrolled
        top.current = new IntersectionObserver(
          ([seen]) => {
            const there = seen.intersectionRatio > 0.93;
            go(lid.current, { o: there ? 0 : 1 }, 90, { ease: SOFT });
            paintTop(there && entry ? edgeOf(entry, iconOf(state, open)) : undefined);
          },
          { root: box, threshold: 0.93 }
        );
        top.current.observe(big);
      };
      go(ground, { o: 1 }, 60, { ease: SOFT, from: { o: 0 } });
      go(lid.current, { o: 0 }, 160, { ease: SOFT });
      if (from) go(big, { x: 0, y: 0, s: 1, o: 1 }, 320, { from: { ...from, o: 1 }, end: stands });
      else go(big, { x: 0, y: 0, s: 1, o: 1 }, 120, { ease: SOFT, from: { o: 0 }, end: stands });
      texts.forEach((one, i) => {
        go(one, { o: 1, y: 0 }, 240, { delay: 70 + i * 25, from: { o: 0, y: 16 } });
      });
      return;
    }
    paintTop(undefined);
    go(lid.current, { o: 1 }, 160, { ease: SOFT });
    texts.forEach((one) => {
      go(one, { o: 0 }, 0);
    });
    go(ground, { o: 0 }, 90, { ease: SOFT });
    const gone = (): void => {
      show(box, false);
    };
    const back = big.offsetTop + big.offsetHeight - box.scrollTop < 60 ? null : inList();
    if (back && !lessMotion()) {
      go(big, back, 260, { end: gone });
      // (its corners are square, the tile's under it are round)
      go(big, { o: 0 }, 90, { ease: SOFT, delay: 170 });
    } else go(big, { o: 0 }, 120, { ease: SOFT, end: gone });
    small?.closest("button")?.focus({ preventScroll: true });
  }, [open]);

  const openApp = (id: string): void => {
    props.onOpen({ app: id, ...(place.find ? { find: true } : {}) });
  };
  const on = (name: string): string => (bar === name ? " on" : "");
  return (
    <div class={away ? "aw" : ""} ref={root}>
      <main class="v br" ref={list}>
        <div class="gr">
          {searchEntries(entries, "").map((entry) => (
            <Row
              key={entry.id}
              state={state}
              entry={entry}
              standing={standing(entry.id)}
              onOpen={openApp}
            />
          ))}
        </div>
      </main>
      <Search
        state={state}
        on={!!place.find}
        front={bar === "find"}
        field={field}
        shade={shade}
        standing={standing}
        onSearching={setSearching}
        onOpen={openApp}
        onBack={props.onBack}
      />
      <div class="v tv" ref={tv} inert={!place.tv}>
        <div class="in">
          {place.tv || tvLeaves ? (
            <TvPage state={state} standing={standing} here={!away} onLeave={props.onLeave} />
          ) : null}
        </div>
      </div>
      {shown ? (
        <div class="v pg" key={shown.id} ref={page} inert={!open || asking}>
          <div class="bg" />
          <div class="in">
            <AppPage
              entry={shown}
              state={state}
              standing={standing(shown.id)}
              still={still === shown.id}
            />
          </div>
        </div>
      ) : null}
      <div class="lid" ref={lid} />
      <div class="shade" ref={shade} />
      <nav class={"b tabs" + on("tabs")}>
        <Tabs
          name={nameOf(state)}
          tv={!!place.tv}
          onApps={props.onBack}
          onTv={() => {
            if (!place.tv) props.onOpen({ tv: true });
          }}
          onFind={() => {
            // now and not with the next drawing: a phone opens its keyboard only for a touch
            if (field.current) field.current.style.visibility = "visible";
            field.current?.querySelector("input")?.focus({ preventScroll: true });
            if (field.current) field.current.style.visibility = "";
            props.onOpen({ find: true });
          }}
        />
      </nav>
      {shown ? (
        <div class={"b pb" + on("app")} key={"bar " + shown.id} inert={asking}>
          <AppBar
            entry={shown}
            standing={standing(shown.id)}
            mine={props.asked.includes(shown.id) || state.mine.includes(shown.id)}
            onBack={props.onBack}
            onInstall={() => {
              if (asksFirst(shown)) props.onOpen({ ...place, ask: true });
              else props.onInstall(shown.id, false);
            }}
            onStop={() => {
              props.onStop(shown.id);
            }}
          />
        </div>
      ) : null}
      {away ? (
        <div class="b on">
          {open || place.tv || place.find ? <BackButton onBack={props.onBack} /> : null}
          <Away is={away} />
        </div>
      ) : null}
      {shown ? (
        <Asking
          entry={shown}
          state={state}
          open={asking}
          agreed={standing(shown.id).is === "down"}
          onNo={props.onBack}
          onYes={() => {
            props.onBack();
            props.onInstall(shown.id, true);
          }}
        />
      ) : null}
    </div>
  );
}
