// SPDX-License-Identifier: GPL-3.0-only
// Search: the query, the remote's keyboard under it and the phone's code below; on the other side
// every app the query and the chosen category leave. With an empty query the list is the whole
// catalog, so Search is also where to browse it. No title: the top bar marks the place.

import { h, type VNode } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { PhoneLink, StoreState } from "./api";
import { addCss } from "./css";
import { communityOf, listed, unlisted } from "./entry-info";
import { focus } from "./focus";
import { focusAt } from "./focusable";
import { addStrings, t } from "./i18n";
import { At } from "./kit";
import { router } from "./router";
import { Keyboard, KB_W } from "./search-keyboard";
import { filtersOf, searchEntries } from "./search-model";
import { phoneText, Qr } from "./search-qr";
import { Chips, HiddenRow, LIST_TOP, NoMatch, Results } from "./search-results";
import { ev, type as typeScale } from "./tokens";

addStrings({
  "search.placeholder": "Search apps",
  "search.phoneTitle": "Browse on your phone",
  "search.phoneHow": "Scan the code, or open",
  "search.code": "Code",
  "search.phoneOn": "Phone connected",
  "search.phoneOnHint": "Apps you install there appear in My apps."
});

/** Where the right side starts and how wide it is. */
const RIGHT = { x: 972, w: 852 };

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

/** "482 913": six digits in two groups of three, as people read a code aloud. */
export function codeText(code: string): string {
  return code.length === 6 ? code.slice(0, 3) + " " + code.slice(3) : code;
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
    <span ref={ref} dir="ltr">
      {n < props.text.length ? "…" + props.text.slice(-n) : props.text}
    </span>
  );
}

/** The phone block: the QR, then how to open the page and its code, or that a phone is in. */
function PhoneBlock(props: { phone: PhoneLink }): VNode {
  const p = props.phone;
  const address = addressOf(p.url);
  return (
    <div class="sr-ph">
      <Qr text={phoneText(p)} size={200} />
      {p.paired > 0 ? (
        <div class="sr-ph-t">
          <b>{t("search.phoneOn")}</b>
          <p>{t("search.phoneOnHint")}</p>
        </div>
      ) : (
        <div class="sr-ph-t">
          <b>{t("search.phoneTitle")}</b>
          <p>{t("search.phoneHow")}</p>
          {/* a long address steps down a size, then breaks after a dot or a slash */}
          <div class={"sr-addr" + (address.length > 22 ? " long" : "")} dir="ltr">
            <Address address={address} />
          </div>
          <div class="sr-code">
            {t("search.code")}
            <b dir="ltr">{codeText(p.code)}</b>
          </div>
        </div>
      )}
    </div>
  );
}

export function SearchView(props: {
  state: StoreState;
  phone: PhoneLink | null;
  /** The query, the filter and the row to start on: kept on the route for the way back. */
  start?: { query?: string; filter?: string; at?: string };
}): VNode {
  const s = props.start ?? {};
  const [query, setQuery] = useState(s.query ?? "");
  // opened from its tab, with the focus staying there: the rows come a frame after the rest, so
  // opening it fits in a frame (back from an app, the row the focus returns to is drawn at once)
  const [rows, setRows] = useState(!(focusAt() ?? "").startsWith("rail-"));
  useEffect(() => {
    setRows(true);
  }, []);
  const [filter, setFilter] = useState(s.filter ?? "all");
  const all = listed(props.state).concat(communityOf(props.state));
  const found = searchEntries(all, query);
  const counts = filtersOf(found);
  const filters = filtersOf(all).map((f) => ({
    id: f.id,
    n: counts.reduce((n, c) => (c.id === f.id ? c.n : n), 0)
  }));
  const chosen = filters.some((f) => f.id === filter) ? filter : "all";
  const hits = chosen === "all" ? found : found.filter((e) => e.category === chosen);
  // unreviewed apps the query would find, were they shown
  const hidden =
    query.trim() === ""
      ? 0
      : searchEntries(
          unlisted(props.state).concat(props.state.catalog?.hidden ?? []),
          query
        ).filter((e) => chosen === "all" || e.category === chosen).length;
  const showHidden = (): void => {
    router.go("settings", { pane: "unreviewed" });
  };
  // the query and the filter stay on the route: back from an app page they are as they were
  // this route's own params, taken once: a render while the router moves on must not write
  // into the next screen's
  const [params] = useState(() => router.current().params);
  params.q = query;
  params.filter = chosen;
  useEffect(() => {
    // (opened from its tab, the focus is on the tab and stays there)
    if (focus.current()?.startsWith("rail-")) return;
    if (!s.at || !focus.set("hit-" + s.at)) focus.restore("kb");
  }, []);
  // a chip applies as soon as it has focus (listening before the focus lands, as Back puts it)
  useLayoutEffect(
    () =>
      focus.onChange((id) => {
        const m = /^chip-(.+)$/.exec(id ?? "");
        if (m) setFilter(m[1]);
      }),
    []
  );
  // Back on the chips or the list returns to the key last used; on the keyboard it goes up to the
  // bar, and in the bar it leaves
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
  // the remote's number keys type wherever focus is
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.keyCode < 48 || e.keyCode > 57) return;
      setQuery((q) => q + String(e.keyCode - 48));
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, []);
  const open = (id: string): void => {
    params.at = id;
    router.push("app", { id: id });
  };
  return (
    <div>
      <At x={ev.safe.x} y={132} w={KB_W} h={84} class="sr-q">
        {query !== "" ? <Query text={query} /> : <em>{t("search.placeholder")}</em>}
        <i />
      </At>
      <At x={ev.safe.x} y={248} w={KB_W}>
        <Keyboard value={query} onChange={setQuery} />
      </At>
      {props.phone ? (
        <At x={ev.safe.x} y={632} w={KB_W}>
          <PhoneBlock phone={props.phone} />
        </At>
      ) : null}
      <At x={RIGHT.x} y={132} w={RIGHT.w}>
        <Chips filters={filters} all={found.length} chosen={chosen} />
      </At>
      <At x={RIGHT.x} y={LIST_TOP} w={RIGHT.w}>
        {!rows ? null : hits.length > 0 ? (
          <Results
            state={props.state}
            hits={hits}
            query={query}
            hidden={hidden}
            onHidden={showHidden}
            onOpen={open}
          />
        ) : (
          <div>
            <NoMatch
              query={query}
              filter={chosen}
              elsewhere={found.length}
              onShow={() => {
                if (found.length === 0) setQuery("");
                setFilter("all");
                focus.restore("kb");
              }}
            />
            <HiddenRow n={hidden} onSelect={showHidden} />
          </div>
        )}
      </At>
    </div>
  );
}

addCss(
  [
    // the query: a display, not a stop; a rule under it and a caret that blinks by opacity
    ".sr-q{display:flex;align-items:center;font-size:48px;font-weight:600;white-space:nowrap;overflow:hidden;box-shadow:inset 0 -2px 0 rgba(255,255,255,.24)}",
    ".sr-q span{min-width:0;overflow:hidden}",
    // the placeholder a size down, so a long one fits the line at the largest text size
    ".sr-q em{font-size:36px;font-style:normal;color:rgba(255,255,255,.38)}",
    "html.os-hc .sr-q em{color:#fff}",
    ".sr-q i{flex:none;width:3px;height:52px;margin:0 4px;background:" +
      ev.text +
      ";animation:sr-blink 1s steps(1) infinite}",
    "@keyframes sr-blink{50%{opacity:0}}",
    ".sr-ph{display:flex;align-items:flex-start}",
    ".sr-ph>svg{flex:none}",
    ".sr-ph-t{flex:1;min-width:0;margin-left:32px}",
    ".sr-ph-t>b{display:block;font-weight:600}",
    ".sr-ph-t>p{margin:8px 0 0;font-size:" +
      String(typeScale.secondary) +
      "px;line-height:1.35;color:" +
      ev.muted +
      "}",
    ".sr-addr{margin-top:6px;font-weight:600}",
    // the groups of an address, a narrow space apart (the same on both sides: never mirrored)
    // a group never breaks inside: a long address breaks between them
    ".os-grp>span{display:inline-block;margin:0 .07em}.os-grp{margin:0 -.07em}",
    ".sr-addr.long{font-size:" + String(typeScale.secondary) + "px}",
    "html[dir=rtl] .sr-addr{text-align:right}",
    ".sr-code{display:flex;align-items:baseline;margin-top:16px;font-size:" +
      String(typeScale.secondary) +
      "px;color:" +
      ev.muted +
      "}",
    ".sr-code b{margin-left:12px;font-size:" +
      String(typeScale.head) +
      "px;letter-spacing:.04em;color:" +
      ev.text +
      "}"
  ].join("\n")
);
