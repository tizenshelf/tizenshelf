// SPDX-License-Identifier: GPL-3.0-only
// Search: a QR and a short code for typing on the phone (results appear here), or the remote's
// own keyboard, and browse by category. The address shown is the TV's IP, not a name that may not
// resolve. Left column: spanW(6) from the grid's left; right column from column 6.

import { h, type VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import type { StoreState } from "./api";
import { CommunityLine } from "./community";
import { addCss } from "./css";
import { focus } from "./focus";
import { Focusable } from "./focusable";
import { addStrings, t } from "./i18n";
import { Icon } from "./icons";
import { At, FitText, Label, Panel } from "./kit";
import { router } from "./router";
import { Keyboard, KB_W } from "./search-keyboard";
import { communityOf } from "./entry-info";
import { inLine, searchEntries } from "./search-model";
import { Qr } from "./search-qr";
import { Hits, Lines } from "./search-results";
import { GRID, TOP, colX, ev, hang, spanW, type as typeScale } from "./tokens";

addStrings({
  "search.title": "Search from your phone",
  "search.titleRemote": "Search",
  "search.titleKeys": "Search with the remote",
  "search.scan": "Scan, then type on your phone.",
  "search.noCamera": "No camera? Open",
  "search.enter": "and enter this code:",
  "search.codeNote": "The code changes each time. Pairing ends when you close TizenShelf.",
  "search.remote": "Type with the remote",
  "search.soon": "Phone page coming soon",
  "search.placeholder": "Type an app name"
});

/**
 * The address to type, without the scheme: the TV's address, then the page's random path on a
 * line of its own (a long IPv4 address and the path together are wider than the column beside
 * the QR). A line that still does not fit breaks anywhere, never past its box.
 */
export function addressLines(url: string): VNode[] {
  const bare = url.replace(/^https?:\/\//, "");
  const cut = bare.indexOf("/");
  const lines = cut < 0 ? [bare] : [bare.slice(0, cut), bare.slice(cut)];
  return lines.map((line) => <span key={line}>{line}</span>);
}

/** What the service tells the page about its phone page; null when it offers none. */
export interface PhoneLink {
  /** The phone page's address with its random path (the QR adds #code). */
  url: string;
  /** Four characters. */
  code: string;
}
export function phoneOf(state: StoreState): PhoneLink | null {
  const link = state.phone;
  if (!link) return null;
  // The service sends the URL and the code; the page shows the URL without its scheme.
  return { url: link.url, code: link.code };
}

export function SearchView(props: {
  state: StoreState;
  phone: PhoneLink | null;
  /** Dev builds say the phone page is coming; release builds just leave it out. */
  dev?: boolean;
  /** Fixtures and tests. */
  start?: { query?: string; keyboard?: boolean; line?: string };
}): VNode {
  const s = props.start ?? {};
  const [query, setQuery] = useState(s.query ?? "");
  const [kb, setKb] = useState(s.keyboard === true);
  const [line, setLine] = useState<string | null>(s.line ?? null);
  const entries = props.state.catalog ? props.state.catalog.entries : [];
  const community = communityOf(props.state);
  const hits =
    query !== ""
      ? searchEntries(entries.concat(community), query)
      : line === "community"
        ? community
        : line
          ? inLine(entries, line)
          : null;
  useEffect(() => {
    if (!kb && line === null) return;
    return router.pushBack(() => {
      if (kb) setKb(false);
      else setLine(null);
      return true;
    });
  }, [kb, line]);
  useEffect(() => {
    if (kb) focus.set("kb-q");
    else focus.set("remote");
  }, [kb]);
  const open = (id: string): void => {
    router.push("app", { id: id });
  };
  const phone = props.phone;
  const remoteY = phone ? 790 : TOP + 134;
  const field = hang(colX(0), KB_W, 24);
  const browse = (
    <Lines
      entries={entries}
      onPick={(l) => {
        setLine(l);
      }}
    />
  );
  // hits come from a query or a category; a query that finds nothing offers the categories
  const right =
    hits === null ? (
      <div>
        <h3 class="sr-h">{t("search.categories")}</h3>
        {browse}
        {community.length > 0 ? (
          <CommunityLine
            count={community.length}
            onPick={() => {
              setLine("community");
            }}
          />
        ) : null}
      </div>
    ) : hits.length === 0 && query !== "" ? (
      <div>
        <h3 class="sr-h" data-trunc="1">
          {t("search.nothing", { q: query })}
        </h3>
        {browse}
      </div>
    ) : (
      <div>
        {/* the person's own words: a long query ends in an ellipsis, the hits show it whole */}
        <h3 class="sr-h" data-trunc="1">
          {query !== "" ? t("search.results", { q: query }) : t("common." + String(line))}
        </h3>
        <Hits hits={hits} onOpen={open} />
      </div>
    );
  return (
    <div>
      <At x={colX(0)} y={TOP} w={spanW(6)} grid>
        <FitText
          tag="div"
          class="sr-title"
          text={kb ? t("search.titleKeys") : phone ? t("search.title") : t("search.titleRemote")}
          min={0.6}
          lines={1}
        />
      </At>
      {kb ? (
        <div>
          <Panel
            x={field.x}
            y={TOP + 100}
            w={field.w}
            h={88}
            class="sr-field"
            style={{ borderRadius: ev.radius.card }}
          >
            {query !== "" ? <span>{query}</span> : <em>{t("search.placeholder")}</em>}
            <i />
          </Panel>
          <At x={colX(0) - 24} y={TOP + 220}>
            <Keyboard
              value={query}
              onChange={setQuery}
              onDone={() => {
                setKb(false);
              }}
            />
          </At>
        </div>
      ) : (
        <div>
          {phone ? (
            <div>
              {/* the lead, then the QR and the typed alternative side by side, in one flow */}
              <At x={colX(0)} y={TOP + 100} w={spanW(6)} grid>
                <div class="sr-lead">{t("search.scan")}</div>
                <div class="sr-pair">
                  <Qr text={phone.url + "#" + phone.code} size={Math.round(spanW(3))} />
                  <div class="sr-alt">
                    <p>{t("search.noCamera")}</p>
                    <div class="sr-addr">{addressLines(phone.url)}</div>
                    <p>{t("search.enter")}</p>
                    <div class="sr-code">
                      {phone.code.split("").map((c, i) => (
                        <b key={i}>{c}</b>
                      ))}
                    </div>
                    <div class="sr-note">{t("search.codeNote")}</div>
                  </div>
                </div>
              </At>
            </div>
          ) : props.dev ? (
            <At x={colX(0)} y={TOP + 240} class="sr-soon" grid>
              <Icon name="phone" size={34} />
              <span>{t("search.soon")}</span>
            </At>
          ) : null}
          <At x={colX(0)} y={remoteY} w={spanW(6)}>
            <Focusable
              id="remote"
              group="left"
              initial
              class="os-btn pri"
              onSelect={() => {
                setKb(true);
              }}
            >
              <Icon name="remote" size={30} />
              <Label text={t("search.remote")} />
            </Focusable>
          </At>
        </div>
      )}
      <At x={colX(6)} y={TOP} w={spanW(6)} class="sr-right">
        {right}
      </At>
    </div>
  );
}

addCss(
  [
    // the screen title's one recipe (My apps and Settings set theirs the same way)
    ".sr-title{font-size:" +
      String(typeScale.title) +
      "px;font-weight:700;letter-spacing:-.03em;line-height:1.1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
    ".sr-lead{font-size:" + String(typeScale.body) + "px;color:" + ev.text2 + ";line-height:1.3}",
    ".sr-pair{display:flex;align-items:flex-start;margin-top:32px}",
    ".sr-pair>*{flex:none}",
    ".sr-alt{flex:1;min-width:0;margin-left:" + String(GRID.gutter) + "px}",
    // a secondary line: at body size the address, the code and its note no longer fit
    ".sr-alt p{margin:0;font-size:" +
      String(typeScale.secondary) +
      "px;color:" +
      ev.text2 +
      ";line-height:1.35}",
    // body size: the address is two lines, and the code and its note must still fit under it
    ".sr-addr{font-size:" +
      String(typeScale.body) +
      "px;font-weight:700;margin:4px 0 22px;word-break:break-all;color:" +
      ev.text +
      "}",
    ".sr-addr span{display:block}",
    ".sr-code{display:flex;margin:12px 0 0}",
    ".sr-code>*+*{margin-left:12px}",
    // six characters in the 414 px beside the QR
    ".sr-code b{width:58px;height:88px;border-radius:" +
      String(ev.radius.button) +
      "px;background:" +
      ev.fill +
      ";display:flex;align-items:center;justify-content:center;font-size:48px;font-weight:700}",
    ".sr-note{font-size:" +
      String(typeScale.secondary) +
      "px;color:" +
      ev.muted +
      ";margin-top:22px;line-height:1.4}",
    ".sr-soon{display:flex;align-items:center;font-size:" +
      String(typeScale.body) +
      "px;color:" +
      ev.muted +
      "}",
    ".sr-soon>*+*{margin-left:14px}",
    ".sr-h{margin:0 0 16px;font-size:" +
      String(typeScale.body) +
      "px;font-weight:600;color:" +
      ev.muted +
      ";white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
    ".sr-field{display:flex;align-items:center;padding:0 24px;font-size:40px;font-weight:700;overflow:hidden}",
    ".sr-field em{font-style:normal;color:" + ev.muted + ";font-weight:600}",
    ".sr-field i{display:block;width:4px;height:48px;margin-left:6px;background:" + ev.text + "}"
  ].join("\n")
);
