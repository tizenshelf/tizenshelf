// SPDX-License-Identifier: GPL-3.0-only
// The phone page once the phone is in: the TV, the apps, one app and its question, each on a layer of
// its own. This file moves the layers when what is true changes; index.tsx says what is true.

import { Fragment, h, type RefObject, type VNode } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import { asksFirst } from "@tizenshelf/core/dist/labels";
import { isRtl, t } from "../page/i18n";
import { Icon } from "../page/icons";
import { go, lessMotion, SOFT } from "./motion";
import { ask, type PhoneState } from "./net";
import {
  AppBar,
  AppPage,
  Browse,
  DrawnTv,
  away,
  type Front,
  Head,
  nameOf,
  placeOf,
  Question,
  type Refused,
  SearchField,
  type Standing,
  standingOf,
  TvLists,
  Words
} from "./views";

/** A step of the browser's history. */
export interface Place {
  app?: string;
  ask?: boolean;
  tv?: boolean;
}

const MARGIN = 24;
const SMALL_TV = 96;
/** Letters go to the TV at most this often. */
const LETTERS_MS = 110;

/** Where the drawn TV stands: small in the corner, or in front. */
function tvPose(front: Front | null): {
  x: number;
  y: number;
  s: number;
  words: number;
  tick: number;
} {
  const side = matchMedia("(orientation:landscape) and (max-height:520px)").matches;
  const width = side ? Math.min(420, 0.46 * innerWidth) : Math.min(364, innerWidth - 2 * MARGIN);
  const height = (width * 9) / 16;
  const rtl = isRtl();
  if (!front)
    return { x: rtl ? width - SMALL_TV : 0, y: 0, s: SMALL_TV / width, words: 0, tick: 0 };
  const y = side
    ? (innerHeight - height) / 2 - 14
    : front === "tv"
      ? 26
      : Math.round(innerHeight * 0.17) - 14;
  const x = side ? 0 : ((innerWidth - 2 * MARGIN - width) / 2) * (rtl ? -1 : 1);
  const under = 14 + y + height;
  // (on its side the words stand beside the TV)
  const words = side
    ? front === "tv"
      ? 24
      : 0.29 * innerHeight
    : under + { joined: 52, tv: 18, wait: 30, lost: 30, closed: 30 }[front];
  return { x, y, s: 1, words, tick: under - 30 };
}

/** The list's tile of the app that opens or closes. */
const tileInList = (list: HTMLElement | null, id: string): HTMLElement | null =>
  placeOf(list, id)?.querySelector<HTMLElement>(".til") ?? null;

interface StageProps {
  state: PhoneState | null;
  front: Front | null;
  place: Place;
  /** The phone came in just now, so it sees the apps for the first time. */
  first: RefObject<boolean>;
  asked: string[];
  refused: Refused | null;
  onOpen: (place: Place) => void;
  onBack: () => void;
  onInstall: (id: string, agreed: boolean) => void;
  onStop: (id: string) => void;
  onLeave: () => void;
}

/** The words that come forward with the TV, the tick on it, and the lists of "your TV". */
function Forward(props: StageProps & { standing: (id: string) => Standing }): VNode {
  const { state, front } = props;
  const words = useRef<HTMLDivElement>(null);
  const tick = useRef<HTMLDivElement>(null);
  // what it says a little longer than it is true, while it leaves
  const [said, setSaid] = useState<Front | null>(null);
  const was = useRef<Front | null>(null);
  useLayoutEffect(() => {
    const before = was.current;
    was.current = front;
    go(words.current, { o: 0 }, front ? 100 : 120, { ease: SOFT });
    if (!front) go(tick.current, { o: 0 }, 120, { ease: SOFT });
    if (front === "joined") {
      go(tick.current, { o: 1 }, 160, { ease: SOFT, from: { o: 0 } });
      go(tick.current, { s: 1 }, 320, { from: { s: 0.7 } });
    }
    const wait = !front ? 120 : !before ? 200 : before === "wait" ? 60 : 80;
    const timer = setTimeout(() => {
      setSaid(front);
    }, wait);
    return () => {
      clearTimeout(timer);
    };
  }, [front]);
  useLayoutEffect(() => {
    if (!said) return;
    go(words.current, { o: 1 }, 200, { ease: SOFT, from: { o: 0 } });
    go(words.current, { y: 0 }, 320, { from: { y: said === "wait" ? 0 : 14 } });
  }, [said]);
  const stand = tvPose(said ?? front);
  const name = nameOf(state);
  return (
    <Fragment>
      {said && said !== "tv" ? (
        <div class={"fw is-" + said} ref={words} style={{ top: stand.words }} role="status">
          <Words is={said} name={name} />
        </div>
      ) : null}
      {front === "joined" || said === "joined" ? (
        <div class="disc" ref={tick} style={{ top: stand.tick }}>
          <Icon name="check" size={32} />
        </div>
      ) : null}
      {said === "tv" && state ? (
        <div class="li" ref={words} style={{ top: stand.words }} inert={front !== "tv"}>
          <div>
            <div class="fw is-tv">
              <Words is="tv" name={name} />
            </div>
            <TvLists state={state} standing={props.standing} />
          </div>
          <div class="bb">
            <button type="button" class="bn" onClick={props.onLeave}>
              {t("phone.disconnect")}
            </button>
            <button type="button" class="bn wh" onClick={props.onBack}>
              {t("phone.close")}
            </button>
          </div>
        </div>
      ) : null}
    </Fragment>
  );
}

/** The question before an install: it comes up from the bottom, and is there until it is down again. */
function Asking(props: {
  entry: CatalogEntry | undefined;
  state: PhoneState | null;
  open: boolean;
  /** It was answered with yes: it leaves behind the progress. */
  agreed: boolean;
  onNo: () => void;
  onYes: (id: string) => void;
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
  if (!entry || !state || !(open || there)) return null;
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
        <Question
          entry={entry}
          state={state}
          onNo={props.onNo}
          onYes={() => {
            props.onYes(entry.id);
          }}
        />
      </div>
    </div>
  );
}

/** While this phone comes in or types, and a moment longer, the drawn TV shows a phone for its code. */
function useNear(here: boolean): boolean {
  const [near, setNear] = useState(here);
  useEffect(() => {
    if (here) {
      setNear(true);
      return;
    }
    const timer = setTimeout(() => {
      setNear(false);
    }, 1700);
    return () => {
      clearTimeout(timer);
    };
  }, [here]);
  return here || near;
}

/** Shows what is typed at once, and sends it to the TV's Search, not at every letter. */
function useLetters(show: (text: string) => void): (text: string) => void {
  const last = useRef({ at: 0, timer: 0 }).current;
  return (text) => {
    show(text);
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

/** Keeps the search field above the phone's keyboard, and the TV in its place when the phone turns. */
function useScreen(
  list: RefObject<HTMLElement>,
  search: RefObject<HTMLElement>,
  tv: RefObject<HTMLElement>,
  front: Front | null
): void {
  const [, redraw] = useState(0);
  const now = useRef(front);
  now.current = front;
  useEffect(() => {
    const view = window.visualViewport;
    let up = 0;
    const fit = (): void => {
      // (enlarged with two fingers, it is no keyboard that hides a part)
      const seen = view && view.scale < 1.01 ? view : null;
      // the browser moves the page up to show the field: the screen stays with what is seen
      const root = list.current?.parentElement;
      if (root) root.style.transform = seen ? `translateY(${String(seen.offsetTop)}px)` : "";
      const lift = seen ? Math.max(0, Math.round(innerHeight - seen.height)) : 0;
      if (lift === up) return;
      up = lift;
      list.current?.style.setProperty("--k", String(up) + "px");
      go(search.current, { y: -up }, 300);
    };
    const turn = (): void => {
      const { x, y, s } = tvPose(now.current);
      go(tv.current, { x, y, s }, 0);
      redraw((n) => n + 1);
    };
    view?.addEventListener("resize", fit);
    view?.addEventListener("scroll", fit);
    addEventListener("resize", turn);
    return () => {
      view?.removeEventListener("resize", fit);
      view?.removeEventListener("scroll", fit);
      removeEventListener("resize", turn);
    };
  }, []);
}

export function Stage(props: StageProps): VNode {
  const { state, front, place } = props;
  const list = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const light = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const tv = useRef<HTMLButtonElement>(null);
  const [query, setQuery] = useState("");
  // (it is drawn a little longer than it is true, while it leaves)
  const [lastApp, setLastApp] = useState<string | null>(null);
  const [typing, setTyping] = useState(false);
  const near = useNear(front === "joined" || typing);
  const type = useLetters(setQuery);

  const entries = state?.catalog?.entries ?? [];
  const standing = (id: string): ReturnType<typeof standingOf> =>
    state ? standingOf(state, id, props.asked, props.refused) : { is: "free" };
  const wanted = entries.find((entry) => entry.id === place.app);
  const open = wanted?.id ?? null;
  const drawn = wanted ?? entries.find((entry) => entry.id === lastApp);
  const asking = !!place.ask && wanted !== undefined;

  // ---- the TV comes forward and goes back ----
  const wasOpen = useRef<string | null>(null);
  const wasFront = useRef<Front | null | undefined>(undefined);
  useLayoutEffect(() => {
    const was = wasFront.current;
    wasFront.current = front;
    const pose = tvPose(front);
    const place3 = { x: pose.x, y: pose.y, s: pose.s };
    const layers = [list, search, page, bar, head].map((one) => one.current);
    if (was === undefined) {
      go(tv.current, place3, 0);
      go(tv.current, { o: 1 }, 200, { ease: SOFT, from: { o: 0 } });
      wasOpen.current = open;
      const under = open ? [list.current, search.current] : [];
      layers.forEach((one) => {
        const o = front || under.includes(one) ? 0 : 1;
        go(one, { o }, o ? 200 : 0, { ease: SOFT, from: { o: 0 } });
      });
    } else if (front && !was) {
      go(head.current, { o: 0 }, 120, { ease: SOFT });
      go(tv.current, place3, 460, { delay: 60 });
      go(list.current, { o: 0 }, 200, { ease: SOFT });
      go(page.current, { o: 0 }, 200, { ease: SOFT });
      go(search.current, { o: 0 }, 160, { ease: SOFT });
      go(bar.current, { o: 0 }, 160, { ease: SOFT });
    } else if (front) {
      go(tv.current, place3, 420);
    } else {
      const first = props.first.current;
      props.first.current = false;
      go(tv.current, place3, first ? 460 : 420);
      go(head.current, { o: 1 }, 200, { ease: SOFT, delay: 200 });
      const later = { ease: SOFT, delay: first ? 260 : 100 };
      if (open) {
        go(page.current, { o: 1 }, 260, { ease: SOFT, delay: 60 });
        go(bar.current, { o: 1 }, 200, later);
        go(list.current, { o: 0 }, 0);
      } else {
        go(list.current, { o: 1 }, first ? 0 : 260, { ease: SOFT, delay: first ? 0 : 60 });
        go(search.current, { o: 1 }, 200, later);
        if (first) arrive(list.current);
      }
    }
  }, [front]);
  // ---- an app's tile grows out of its place in the list into the page, and goes back ----
  useLayoutEffect(() => {
    const was = wasOpen.current;
    wasOpen.current = open;
    // (also one that the address opened: its page is still drawn while it leaves)
    if (open) setLastApp(open);
    if (was === open) return;
    if (front) {
      // (opened from the address, under the words: it comes in with the TV's way back)
      [page.current, bar.current].forEach((one) => {
        go(one, { o: 0 }, 0);
      });
      return;
    }
    const id = open ?? was;
    const small = id ? tileInList(list.current, id) : null;
    const big = page.current?.querySelector<HTMLElement>(".big .til") ?? null;
    const texts = page.current?.querySelectorAll<HTMLElement>(".tx>*") ?? [];
    if (!big?.parentElement) return;
    // (its own place: what the last move left is not part of it)
    const at = big.parentElement.getBoundingClientRect();
    const from = small?.getBoundingClientRect();
    const place3 = from && {
      x: from.left - at.left,
      y: from.top - at.top,
      s: from.width / at.width
    };
    const less = lessMotion() || !place3;
    if (open) {
      go(page.current, { o: 1 }, 0);
      go(light.current, { o: 1 }, 420, { ease: SOFT, from: { o: 0 } });
      if (less) go(big, { x: 0, y: 0, s: 1, o: 1 }, 160, { ease: SOFT, from: { o: 0 } });
      else go(big, { x: 0, y: 0, s: 1, o: 1 }, 420, { from: { ...place3, o: 1 } });
      go(small, { o: 0 }, less ? 120 : 0, { ease: SOFT });
      go(list.current, { o: 0 }, 120, { ease: SOFT });
      go(search.current, { o: 0 }, 0);
      go(bar.current, { o: 1 }, 0);
      texts.forEach((one, i) => {
        const delay = 80 + i * 35;
        go(one, { o: 1 }, 200, { ease: SOFT, delay, from: { o: 0 } });
        go(one, { y: 0 }, 320, { delay, from: { y: 20 } });
      });
      page.current?.querySelector("h1")?.focus({ preventScroll: true });
      return;
    }
    if (less) go(big, { o: 0 }, 160, { ease: SOFT });
    else {
      go(big, place3, 380);
      go(big, { o: 0 }, 0, { delay: 380 });
    }
    texts.forEach((one) => {
      go(one, { o: 0 }, 90, { ease: SOFT });
    });
    go(light.current, { o: 0 }, 260, { ease: SOFT });
    go(bar.current, { o: 0 }, 0);
    go(list.current, { o: 1 }, 220, { ease: SOFT, delay: 80 });
    if (less) go(small, { o: 1 }, 160, { ease: SOFT });
    else go(small, { o: 1 }, 0, { delay: 380, from: { o: 0 } });
    go(search.current, { o: 1 }, 200, { ease: SOFT, delay: 120 });
    small?.closest("button")?.focus({ preventScroll: true });
    const timer = setTimeout(() => {
      setLastApp(null);
    }, 400);
    return () => {
      clearTimeout(timer);
    };
  }, [open]);

  useScreen(list, search, tv, front);

  const covered = front !== null || asking;
  return (
    <div class="f">
      <div class="v br" ref={list} inert={covered || open !== null}>
        {state ? (
          <Browse
            state={state}
            query={query}
            standing={standing}
            onOpen={(id) => {
              props.onOpen({ app: id });
            }}
          />
        ) : null}
      </div>
      {drawn && state ? (
        <div class="v pg" key={drawn.id} ref={page} inert={covered || !open}>
          <AppPage entry={drawn} state={state} standing={standing(drawn.id)} light={light} />
        </div>
      ) : null}
      {/* (over the page: a tile on its way back goes behind the field) */}
      <div class="bt b0" ref={search} inert={covered || open !== null}>
        <SearchField query={query} onQuery={type} onTyping={setTyping} />
      </div>
      <div class={"hd" + (open ? " clear" : "")} ref={head}>
        <Head state={state} open={open} />
      </div>
      <button
        type="button"
        class="tvb"
        ref={tv}
        inert={covered || !state}
        aria-label={nameOf(state)}
        onClick={() => {
          props.onOpen({ ...place, tv: true });
        }}
      >
        <DrawnTv
          state={state}
          off={front === "lost" || front === "closed" || away(state)}
          joined={near}
          standing={standing}
        />
      </button>
      <Asking
        entry={drawn}
        state={state}
        open={asking}
        agreed={drawn !== undefined && standing(drawn.id).is === "down"}
        onNo={props.onBack}
        onYes={(id) => {
          props.onBack();
          props.onInstall(id, true);
        }}
      />
      {drawn ? (
        <div ref={bar} key={"bar " + drawn.id} inert={covered || !open}>
          <AppBar
            entry={drawn}
            standing={standing(drawn.id)}
            mine={props.asked.includes(drawn.id) || !!state?.mine.includes(drawn.id)}
            onBack={props.onBack}
            onInstall={() => {
              if (asksFirst(drawn)) props.onOpen({ app: drawn.id, ask: true });
              else props.onInstall(drawn.id, false);
            }}
            onStop={() => {
              props.onStop(drawn.id);
            }}
          />
        </div>
      ) : null}
      <Forward {...props} standing={standing} />
    </div>
  );
}

/** The apps come in, one after the other. */
function arrive(list: HTMLElement | null): void {
  const rise = (one: HTMLElement | null, delay: number, y: number, ms: number): void => {
    go(one, { o: 1 }, 200, { ease: SOFT, delay, from: { o: 0 } });
    go(one, { y: 0 }, ms, { delay, from: { y } });
  };
  rise(list?.querySelector("h1") ?? null, 100, 18, 320);
  // (the ones in sight: a long list is there at once below them)
  list?.querySelectorAll<HTMLElement>(".ap").forEach((one, i) => {
    if (i < 12) rise(one, 140 + i * 40, 28, 420);
  });
}
