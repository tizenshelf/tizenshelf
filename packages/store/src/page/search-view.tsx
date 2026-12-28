// SPDX-License-Identifier: GPL-3.0-only
// Search is Home with a keyboard in it. What is typed stands where Home has an app's name, and the
// first app it finds completes it: its line under it, its icon large beside it, its row under the
// keys. The app the screen is about is that one, or the one whose card has the focus; Play opens
// it from any key. No title: the top bar marks the place.

import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import { h, type VNode } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { PhoneLink, StoreState } from "./api";
import { prefetchArt } from "./art";
import { addCss, tall } from "./css";
import { communityNote } from "./community";
import { communityOf, isPreview, listed, textsOf, unlisted } from "./entry-info";
import { focus } from "./focus";
import { focusAt, registerDrawn } from "./focusable";
import { addStrings, language, t } from "./i18n";
import { Icon } from "./icons";
import { hasPlay, PLAY } from "./keys";
import { At, iconState, Same, Spoken } from "./kit";
import { nextPart } from "./next-part";
import { RunLine } from "./loading";
import { onPhoneLetters, showingChanged } from "./phone-link";
import { PhoneIn, useJoined, type Joined } from "./phone-in";
import { router } from "./router";
import { setRoom, type Picture } from "./room";
import { applyKey, KB, Keyboard } from "./search-keyboard";
import { completed, keepSearched, lastSearched, searchEntries } from "./search-model";
import { phoneText } from "./search-qr";
import { placesOf, ResultRow, RowPlaces, type Row } from "./search-row";
import type { TestApp } from "./testing-model";
import { underName } from "./testing-words";
import { ev, TOP, type as typeScale } from "./tokens";

addStrings({
  "search.placeholder": "Search apps",
  "search.try": "Try a name, or a word such as twitch or games.",
  "search.play": "opens {name}",
  "search.none": "No app matches. Check the spelling.",
  "search.hidden":
    "{n, plural, one {# app matches. It is hidden because nobody has reviewed it.} other {# apps match. They are hidden because nobody has reviewed them.}}",
  "search.reading": "Reading the app list"
});

/** The words end over the keys; the cards stand where the rings of their lift clear the heading. */
const Y = { textBottom: 308, keys: 332, meta: 554, row: 604, cards: 664, phone: 572 };
/** Names and queries longer than this many characters are set smaller. */
const LONG = 20;

/** What the service tells the page about its phone page; null when it offers none. */
export function phoneOf(state: StoreState): PhoneLink | null {
  return state.phone ?? null;
}

/** The address to type, without the scheme; a path of "/" says nothing and is left out. */
export function addressOf(url: string): string {
  return url.replace(/^https?:\/\//, "").replace(/\/$/, "");
}

/**
 * The address in the groups people read aloud: the TV's address, its port, and the path's digits
 * in threes ("192.0.2.14", ":2792", "/381", "504"). The groups are spaced by the stylesheet, so
 * nobody types a space.
 */
export function Address(props: { address: string; class?: string }): VNode {
  const m = /^([^:/]+)(:\d+|)(\/.*|)$/.exec(props.address);
  const groups = m ? [m[1], m[2]].concat(m[3].split(/(?=\d{3}$)/)) : [props.address];
  return (
    <span class={"os-grp" + (props.class ? " " + props.class : "")} dir="ltr">
      {groups
        .filter((g) => g !== "")
        .map((g) => (
          // a long address breaks after a dot or a slash
          <span>{g.replace(/([./])/g, "$1\u200b")}</span>
        ))}
    </span>
  );
}

/**
 * The query as typed; when it is longer than its line, its end, the part being typed, after an
 * ellipsis. Measured, since the line holds more "i" than "m".
 */
export function Query(props: { text: string }): VNode {
  const ref = useRef<HTMLSpanElement>(null);
  const [cut, setCut] = useState({ text: "", n: 0 });
  const n = cut.text === props.text ? cut.n : props.text.length;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || n <= 1 || !(el.scrollWidth > el.clientWidth)) return;
    // first guess from the share that fits, then a character at a time
    setCut({
      text: props.text,
      n: Math.max(1, Math.min(n - 1, Math.floor((n * el.clientWidth) / el.scrollWidth)))
    });
  });
  return (
    <span ref={ref} class="t" dir="ltr">
      {n < props.text.length ? "…" + props.text.slice(-n) : props.text}
    </span>
  );
}

/** Where Search looks: the store, with the apps in Testing after its own; or Testing `only`. */
interface Where {
  state: StoreState;
  tests: TestApp[];
  only: boolean;
}
const appsOf = ({ state, tests, only }: Where): CatalogEntry[] =>
  (only ? [] : listed(state).concat(communityOf(state))).concat(tests.map((a) => a.entry));
const categoryName = (category: string): string => t("common." + category);
/** (Nothing typed lists what the place has: an app in Testing is not one of the store's.) */
const find = (where: Where, query: string): CatalogEntry[] =>
  searchEntries(
    appsOf(query.trim() === "" && !where.only ? { ...where, tests: [] } : where),
    query,
    categoryName
  );
/** How many apps a query would find among those the switch in Settings hides. */
function hiddenFor({ state, only }: Where, query: string): number {
  if (only || query.trim() === "") return 0;
  const hidden = unlisted(state).concat(state.catalog?.hidden ?? []);
  return searchEntries(hidden, query, categoryName).length;
}

/** The row for a query; `last`: the ids of the apps opened from Search last. */
function rowOf(where: Where, query: string, last: string[]): Row {
  const typed = query.trim() !== "";
  const found = find(where, query);
  const hidden = hiddenFor(where, query);
  const under: Row["under"] = {};
  where.tests.forEach((a) => {
    under[a.id] = where.only ? underName(a).text : t("rail.testing");
  });
  if (typed && found.length > 0)
    return {
      apps: found,
      hidden: hidden,
      hiddenFirst: false,
      last: 0,
      found: found.length,
      under: under
    };
  // nothing typed, or nothing found: every app
  const every = typed ? find(where, "") : found;
  const first = last
    .map((id) => every.find((e) => e.id === id))
    .filter((e): e is CatalogEntry => e !== undefined);
  return {
    apps: first.concat(every.filter((e) => !first.includes(e))),
    hidden: hidden,
    hiddenFirst: true,
    last: typed ? 0 : first.length,
    found: null,
    under: under
  };
}

/** All that the row shows, for it to be drawn again only when that changes. */
const rowKey = (state: StoreState, row: Row, query: string, col: number): string =>
  JSON.stringify([
    query,
    col,
    row.apps.map((e) => e.id),
    row.hidden,
    row.last,
    row.under,
    row.apps.map((e) => (isPreview(e) ? iconState(e.id) : "")),
    state.icons,
    state.apps.map((a) => [a.entryId, a.status, a.updateVersion]),
    state.queue.map((j) => j.entryId),
    language()
  ]);

/** The line under the query while no app is in large. */
function lineOf(where: Where, query: string): string {
  const { state, only } = where;
  if (!only && state.catalog === null)
    return t(state.catalogLoading === true ? "search.reading" : "home.emptyTitle");
  if (query.trim() === "") return t("search.try");
  const hidden = hiddenFor(where, query);
  return hidden > 0 ? t("search.hidden", { n: hidden }) : t("search.none");
}

/** With no app to show: the store's mark while nothing is typed, else nothing. */
const emptyPicture = ({ state, only }: Where, query: string): Picture | null =>
  query.trim() !== "" || (!only && state.catalog === null) ? null : "store";

/**
 * Two places for one thing that changes, both drawn for good: a new one goes into the place not
 * seen, and which of the two shows turns. Only opacity moves, and no layer is made or dropped.
 */
function useSlots<T>(key: string, now: T): { on: number; is: [T, T] } {
  const slots = useRef<{ on: number; key: string; is: [T, T] }>({
    on: 0,
    key: key,
    is: [now, now]
  });
  const s = slots.current;
  if (s.key !== key) {
    s.key = key;
    s.on = 1 - s.on;
  }
  s.is[s.on] = now;
  return s;
}

/** The line under the name: the old one goes, then the new one comes. */
function Line(props: { id: string; text: string; small: boolean }): VNode {
  const s = useSlots(props.id, props.text);
  return (
    <div class={"sr-line" + (props.small ? " s" : "")}>
      {s.is.map((text, i) => (
        <p
          key={i}
          class={"sr-fd" + (i === s.on ? "" : " go")}
          aria-hidden={i === s.on ? undefined : "true"}
          data-held={i === s.on ? undefined : "1"}
          data-trunc="1"
          dir="auto"
        >
          <bdi>{text}</bdi>
        </p>
      ))}
    </div>
  );
}

/** The name or the query, large: what was typed in white with the caret, the rest of the name muted. */
function Title(props: {
  query: string;
  name: string | null;
  whole: boolean;
  /** What the rest of the words is of: it fades in when this changes. */
  id: string;
}): VNode {
  const { query, name, whole } = props;
  // (the class turns, i1, i0, i1...: it starts the same fade again on an element that stays. The
  // words the screen opens with are there at once)
  const opened = useRef(props.id);
  const on = useSlots(props.id, "").on;
  if (opened.current !== props.id) opened.current = "";
  const turn = opened.current !== "" ? "" : on === 0 ? "i0" : "i1";
  const parts = name !== null && !whole ? completed(name, query) : null;
  const rest = whole ? (name ?? "") : query === "" ? t("search.placeholder") : (parts?.[1] ?? "");
  const long = Math.max(query.length, name && (whole || parts) ? name.length : 0) > LONG;
  return (
    <div class={"sr-q" + (long ? " l" : "") + (query === "" && !whole ? " none" : "")}>
      {whole || query === "" ? null : <Query text={parts ? parts[0] : query} />}
      {whole ? null : <i />}
      <span class={"r " + turn + (whole ? " w" : "")} data-trunc="1">
        <bdi>{rest}</bdi>
      </span>
    </div>
  );
}

/**
 * What the app is; before it, where the letters came from, or what Play does (from the keys, on a
 * TV that has it).
 */
function Meta(props: { app: CatalogEntry; play: boolean; phone: boolean }): VNode {
  const { app } = props;
  return (
    <div class="sr-m">
      {props.phone ? (
        <span>
          <Icon name="phone" size={26} />
          {t("box.fromPhone")}
          <i class="os-sep" />
        </span>
      ) : null}
      {props.play ? (
        <span class="sr-op" data-trunc="1">
          <em>
            <Icon name="playpause" size={26} />
          </em>
          <bdi>{t("search.play", { name: app.name })}</bdi>
          <i class="os-sep" />
        </span>
      ) : null}
      <span>
        {app.badge === "community" ? null : (
          <Icon name={app.badge === "verified" ? "shieldok" : "shield"} size={26} />
        )}
        {t(isPreview(app) ? "rail.testing" : "common." + app.badge)}
      </span>
      <i class="os-sep" />
      <span>{t("common." + app.category)}</span>
    </div>
  );
}

/** Under the code, for a phone without a camera: its address and the letters that let it in. */
function ScanWords(props: { phone: PhoneLink; on: boolean }): VNode {
  return (
    <At
      x={1920 - ev.safe.x - ev.tile * 2}
      y={Y.phone}
      w={ev.tile * 2}
      class={"sr-ph sr-fd" + (props.on ? "" : " go")}
    >
      <div>{t("link.scan")}</div>
      <p>
        <Address address={addressOf(props.phone.url)} /> <b dir="ltr">{props.phone.code}</b>
      </p>
    </At>
  );
}

/** What stands in the large picture's place: the app, or the code for a phone while nothing is typed. */
function usePicture(state: StoreState, picture: Picture | null): { on: boolean; joined: Joined } {
  const link = phoneOf(state);
  const on = picture === "store" && link !== null;
  const joined = useJoined(link);
  const code = on ? phoneText(link) : undefined;
  useLayoutEffect(() => {
    setRoom({ picture: picture, code: code, out: on && joined !== "" });
  }, [
    picture && typeof picture !== "string" ? picture.id + iconState(picture.id) : picture,
    code,
    joined
  ]);
  return { on: on, joined: joined };
}

/** The words under the code; the phone that scanned it, for a moment, in its place. */
function PhonePlace(props: { state: StoreState; on: boolean; joined: Joined }): VNode | null {
  const link = phoneOf(props.state);
  if (!link) return null;
  return (
    <div>
      <ScanWords phone={link} on={props.on && props.joined === ""} />
      {props.on ? (
        <PhoneIn
          x={1920 - ev.safe.x - ev.tile}
          y={TOP}
          size={ev.tile}
          joined={props.joined}
          device={link.device ?? ""}
          apps={listed(props.state)}
        />
      ) : null}
    </div>
  );
}

/** The letters of a phone (phone-link.ts), as if typed; true until a key of the remote types. */
function useLetters(
  query: string,
  set: (text: string) => void,
  start: boolean
): [boolean, () => void] {
  const [from, setFrom] = useState(start);
  useEffect(() => {
    onPhoneLetters((text) => {
      set(text);
      setFrom(true);
    });
    return () => {
      onPhoneLetters(null);
    };
  }, []);
  return [
    from && query !== "",
    () => {
      setFrom(false);
    }
  ];
}

/** The remote's number keys type wherever the focus is, and Play opens what `opens` does. */
function useRemote(type: (digit: string) => void, opens: () => void): void {
  const now = useRef({ type: type, opens: opens });
  now.current = { type: type, opens: opens };
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      // (in the TV's own keyboard they are its keys)
      if ((e.target as Element | null)?.tagName === "INPUT") return;
      if (e.keyCode >= 48 && e.keyCode <= 57) now.current.type(String(e.keyCode - 48));
      else if (PLAY.includes(e.keyCode) && !e.repeat) now.current.opens();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, []);
}

/**
 * The app whose card has the focus ("" on the keys and the bar), and the place the focus is on or
 * was last. The app follows the focus along the row once it rests: nothing but the move in a move.
 */
function useRowFocus(row: Row, start: string): [string, number, (col: number) => void] {
  // (back from an app opened with Play, the focus is on its key)
  const [over, setOver] = useState(focusAt() === "hit-" + start ? start : "");
  const places = placesOf(row);
  const [col, setCol] = useState(Math.max(0, places.indexOf(start)));
  const now = useRef(places);
  now.current = places;
  useLayoutEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let inRow = focusAt()?.startsWith("hit-") ?? false;
    const off = focus.onChange((id) => {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      const m = /^hit-(.+)$/.exec(id ?? "");
      if (!m) {
        inRow = false;
        setOver("");
        return;
      }
      setCol(Math.max(0, now.current.indexOf(m[1])));
      if (!inRow) setOver(m[1]);
      else
        timer = setTimeout(() => {
          setOver(m[1]);
        }, ev.ms.rest);
      inRow = true;
    });
    return () => {
      off();
      if (timer !== undefined) clearTimeout(timer);
    };
  }, []);
  return [over, col, setCol];
}

/**
 * What of the screen is drawn. The letter is on the screen in the key's own frame; the cards it
 * finds change in the next one. Opened from its tab, the focus stays there: the words come first,
 * the keys in the two frames after them, then the cards.
 */
function useParts(query: string): { rowQuery: string; keys: number; rows: boolean; tab: boolean } {
  const [rowQuery, setRowQuery] = useState(query);
  const [tab] = useState((focusAt() ?? "").startsWith("rail-"));
  const [keys, setKeys] = useState(tab ? 0 : 2);
  const [rows, setRows] = useState(!tab);
  useEffect(() => {
    const next = (): void => {
      setKeys(Math.min(keys + 1, 2));
      setRows(keys === 2);
      setRowQuery(query);
    };
    if (rows) {
      next();
      return;
    }
    return nextPart(next);
  }, [query, keys]);
  // (a key of the remote pressed before that finds them: they are drawn before it is handled)
  useLayoutEffect(() => {
    const now = (): void => {
      setKeys(2);
    };
    window.addEventListener("keydown", now, true);
    return () => {
      window.removeEventListener("keydown", now, true);
    };
  }, []);
  return { rowQuery, keys, rows, tab };
}

export function SearchView(props: {
  state: StoreState;
  /** The query and the app to start on: kept on the route for the way back. */
  start?: { query?: string; at?: string; phone?: boolean };
  /** The apps in Testing, while it is on; `only`: nothing else is looked for. */
  tests?: TestApp[];
  only?: boolean;
}): VNode {
  const { state, tests, only } = props;
  const where = useMemo<Where>(
    () => ({ state: state, tests: tests ?? [], only: only === true }),
    [state, tests, only]
  );
  const s = props.start ?? {};
  const [query, setQuery] = useState(s.query ?? "");
  const { rowQuery, keys, rows, tab } = useParts(query);
  const [last] = useState(lastSearched);

  // (worked out once for a query: a key along the row or a letter draws this screen again)
  const row = useMemo(() => rowOf(where, rowQuery, last), [where, rowQuery]);
  const [over, col, setCol] = useRowFocus(row, s.at ?? "");

  const typed = query.trim() !== "";
  const found = useMemo(() => (typed ? find(where, query) : []), [where, query]);
  const first = found[0] as CatalogEntry | undefined;
  const overApp = over ? appsOf(where).find((e) => e.id === over) : undefined;
  const app = overApp ?? first;
  const loading = !only && state.catalog === null && state.catalogLoading === true;
  const line = app ? (communityNote(app) ?? textsOf(app).summary) : lineOf(where, query);
  const id = app ? app.id : line;

  // the query stays on the route: back from an app's page it is as it was. This route's own
  // params, taken once: a render while the router moves on must not write into the next screen's
  const [params] = useState(() => router.current().params);
  params.q = query;
  const open = (id: string): void => {
    // (opened with Play, the focus comes back to the key)
    params.at = focus.current()?.startsWith("hit-") ? id : "";
    if (where.tests.some((a) => a.id === id)) {
      router.push("testing", { id: id });
      return;
    }
    keepSearched(id, typed);
    router.push("app", { id: id });
  };
  const [fromPhone, typedHere] = useLetters(query, setQuery, s.phone === true);
  useEffect(showingChanged, [query]);
  const type = (key: string): void => {
    typedHere();
    setQuery((q) => applyKey(q, key));
  };

  useLayoutEffect(() => {
    // the card it comes back to is lit in the first frame
    if (!s.at) return;
    registerDrawn();
    focus.set("hit-" + s.at);
  }, []);
  useEffect(() => {
    // (opened from its tab, the focus is on the tab and stays there)
    if (focus.current()?.startsWith("rail-")) return;
    if (!s.at || !focus.set("hit-" + s.at)) focus.restore("kb");
  }, []);
  // Back in the row returns to the key last used; on the keys it goes up to the bar, and in the bar
  // it leaves
  useLayoutEffect(
    () =>
      router.pushBack(() => {
        const here = focus.current() ?? "kb-";
        if (here.startsWith("kb-") || here.startsWith("rail-")) return false;
        focus.restore("kb");
        return true;
      }),
    []
  );
  // (the row is drawn only when what it shows changes; what it opens with is always the newest)
  const opener = useRef(open);
  opener.current = open;
  useRemote(type, () => {
    if (app) open(app.id);
  });
  // the large icons, drawn while nothing else happens: the first letter finds one ready
  const allKey = listed(state)
    .map((e) => e.id)
    .join(",");
  useEffect(() => {
    prefetchArt(listed(state), "tile");
  }, [allKey, state.icons]);

  const picture = app ?? emptyPicture(where, query);
  const code = usePicture(state, picture);

  // a new query starts its row at the first place
  const at = rowQuery === query ? col : 0;
  useLayoutEffect(() => {
    if (!focusAt()?.startsWith("hit-")) setCol(0);
  }, [query]);

  return (
    <div>
      <At
        x={ev.safe.x}
        y={0}
        w={KB.w}
        class="sr-words"
        style={{ top: "auto", bottom: 1080 - Y.textBottom }}
      >
        <Title query={query} name={app?.name ?? null} whole={overApp !== undefined} id={id} />
        <Line id={id} text={line} small={loading} />
        {loading ? <RunLine width={440} /> : null}
      </At>
      <Spoken text={app || !typed ? "" : line} />
      <At x={ev.safe.x} y={Y.keys} w={KB.w}>
        {keys > 0 ? (
          <Same k={language() + String(keys)}>
            <Keyboard
              whole={keys === 2}
              initial={!tab}
              value={() => params.q}
              onKey={type}
              onText={(text) => {
                typedHere();
                setQuery(text);
              }}
            />
          </Same>
        ) : null}
      </At>
      <At x={ev.safe.x} y={Y.meta} w={KB.w} class="sr-meta">
        {app ? (
          <Meta app={app} play={!overApp && !fromPhone && hasPlay()} phone={fromPhone} />
        ) : null}
      </At>
      <PhonePlace state={state} {...code} />
      {loading ? (
        <At x={0} y={Y.cards} w={1920}>
          <RowPlaces />
        </At>
      ) : rows && row.apps.length > 0 ? (
        <Same k={rowKey(state, row, rowQuery, at)}>
          <At x={0} y={Y.row} w={1920}>
            <ResultRow
              state={state}
              row={row}
              query={rowQuery}
              col={at}
              onOpen={(id) => {
                opener.current(id);
              }}
              onHidden={() => {
                router.go("settings", { pane: "unreviewed" });
              }}
            />
          </At>
        </Same>
      ) : null}
    </div>
  );
}

addCss(
  [
    // the words grow upwards from just above the keys
    // (its lines have the room over their letters inside: see css.ts, tall)
    ".sr-line{position:relative;margin-top:calc(8px - .4em);color:" + ev.text2 + "}",
    ".sr-line p{margin:0;padding-top:.4em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;transition-delay:60ms}",
    ".sr-line p+p{position:absolute;left:0;top:0;width:100%}",
    ".sr-line p.go{transition-duration:90ms;transition-delay:0s}",
    "html[dir=rtl] .sr-line p{text-align:right}",
    ".sr-line.s{font-size:" + String(typeScale.secondary) + "px;color:" + ev.mutedLit + "}",
    // the query is a display, not a stop. It reads left to right in every language: app names do
    ".sr-q{display:flex;align-items:center;direction:ltr;font-size:6rem;font-weight:700;letter-spacing:-.035em;line-height:1.1;white-space:nowrap}",
    ".sr-q.l{font-size:4.25rem}",
    "html[dir=rtl] .sr-q{justify-content:flex-end}html[dir=rtl] .sr-q.none{direction:rtl;justify-content:flex-start;letter-spacing:0}",
    ".sr-q span{min-width:0;overflow:hidden;padding:.4em 0 .12em;margin:-.4em 0 -.12em}",
    // (the rest of the name gives way before what was typed)
    ".sr-q .t{flex:0 1 auto}.sr-q .r{flex:0 1000 auto;will-change:opacity;animation:160ms " +
      ev.fadeEase +
      " 30ms both;text-overflow:ellipsis;color:rgba(245,245,247,.5)}",
    ".sr-q .r.i0{animation-name:sr-in0}.sr-q .r.i1{animation-name:sr-in1}",
    "@keyframes sr-in0{0%{opacity:0}100%{opacity:1}}",
    "@keyframes sr-in1{0%{opacity:0}100%{opacity:1}}",
    ".sr-q .r.w{color:" + ev.text + "}",
    "html.os-hc .sr-q .r{color:#fff}",
    ".sr-q i{flex:none;width:4px;height:80px;margin:-14px -2px 0 2px;background:" +
      ev.text +
      ";animation:sr-blink 1s steps(1) infinite}",
    ".sr-q.none i{margin-left:0;margin-right:4px}.sr-q.l i{height:60px;margin-top:-10px}",
    "@keyframes sr-blink{50%{opacity:0}}",
    ".sr-words .os-run{margin-top:10px}",
    ".sr-m,.sr-m>span{display:flex;align-items:center}",
    ".sr-m{min-height:36px;font-size:" +
      String(typeScale.secondary) +
      "px;font-weight:600;white-space:nowrap;color:" +
      ev.mutedLit +
      "}",
    // (a long name gives way: what the app is stays whole)
    ".sr-m>span{flex:none}.sr-m>.sr-op{flex:0 1 auto;min-width:0}.sr-op bdi{overflow:hidden;text-overflow:ellipsis;" +
      tall() +
      "}.sr-op>*{flex:none}.sr-op>bdi{flex:0 1 auto}.sr-m svg{margin-right:10px}",
    // (in the middle under the code; a longer line grows away from the frame's edge)
    ".sr-ph{font-weight:600;line-height:1.2;text-align:center}",
    ".sr-ph>*{display:table;min-width:" + String(ev.tile) + "px;margin-left:auto}",
    ".sr-ph p{margin-top:4px;font-size:" +
      String(typeScale.secondary) +
      "px;line-height:1.2;font-weight:400;white-space:nowrap;color:" +
      ev.muted +
      "}",
    ".sr-ph b{margin-left:14px;letter-spacing:.06em;color:" + ev.text + "}",
    // the key's sign, as it is on the remote: a line around it, never a button's plate
    ".sr-m em{display:flex;align-items:center;justify-content:center;width:54px;height:36px;margin-right:14px;border-radius:9px;box-shadow:inset 0 0 0 2px " +
      ev.muted +
      "}.sr-m em svg{margin:0}",
    // the groups of an address, a narrow space apart (the same on both sides: never mirrored)
    // a group never breaks inside: a long address breaks between them
    ".os-grp>span{display:inline-block;margin:0 .07em}.os-grp{margin:0 -.07em}"
  ].join("\n")
);
