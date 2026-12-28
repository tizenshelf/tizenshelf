// SPDX-License-Identifier: GPL-3.0-only
// What the phone page shows: the TV drawn from what the store says of itself, the apps, one app, the
// question before an install, the code, and the words that come forward with the TV. Nothing here
// decides when something moves: index.tsx does. The look is all in css.ts.

import { Fragment, h, type ComponentChildren, type RefObject, type VNode } from "preact";
import { useEffect, useLayoutEffect, useReducer, useRef, useState } from "preact/hooks";
import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import { tvYear } from "@tizenshelf/core/dist/labels";
import {
  directionOf,
  refusedText,
  sizeText,
  textsOf,
  versionOf,
  versionText
} from "../page/entry-info";
import { addStrings, language, t } from "../page/i18n";
import { Icon, type IconName } from "../page/icons";
import { failText, refusedBy } from "../page/install-problem";
import { completed, searchEntries } from "../page/search-model";
import { go, SOFT } from "./motion";
import type { PhoneState, PhoneTv } from "./net";
import { Tile, useLight, useStep, type Fill } from "./tile";

addStrings({
  "phone.choose": "Choose an app for your TV",
  "phone.apps": "Apps",
  "phone.search": "Search apps",
  "phone.clear": "Clear",
  "phone.none": "No app matches “{query}”",
  "phone.connected": "Connected",
  "phone.elsewhere": "The TV shows something else",
  "phone.yourTv": "Your TV",
  "phone.onTv": "On your TV",
  "phone.install": "Install on the TV",
  "phone.down": "Downloading",
  "phone.downPct": "Downloading {n} %",
  "phone.sign": "Signing for this TV",
  "phone.installing": "Installing",
  "phone.remove": "Removing",
  "phone.next": "Next",
  "phone.stop": "Stop",
  "phone.away": "You can put the phone away.",
  "phone.remote": "Open it with the TV's remote.",
  "phone.more": "More apps",
  "phone.askTitle": "Nobody has reviewed {name}",
  "phone.askBody": "TizenShelf only scanned it. Install it only if you trust who made it.",
  "phone.wifiTitle": "{name} is open to your home network",
  "phone.wifiBody": "While it runs, any phone or computer on your Wi-Fi can connect to it.",
  "phone.madeBy": "Made by {name}",
  "phone.cancel": "Cancel",
  "phone.anyway": "Install anyway",
  "phone.failed": "Not installed",
  "phone.again": "Try again",
  "phone.lost": "The TV does not answer",
  "phone.lostBody": "Turn it on and open TizenShelf.",
  "phone.closed": "TizenShelf is closed",
  "phone.closedBody": "Open it on the TV.",
  "phone.trying": "Trying again",
  "phone.code": "Type the code on your TV",
  "phone.codeBody": "The TV shows it next to the address.",
  "phone.badCode": "That code is not right. Check the TV.",
  "phone.locked": "Too many wrong codes",
  "phone.lockedBody": "You can try again in {time}.",
  "phone.ended": "Scan the code again",
  "phone.endedBody": "This phone was disconnected on the TV.",
  "phone.wrongAddress": "This is not the address on your TV",
  "phone.wrongAddressBody": "Type all of it, with the six digits at the end.",
  "phone.version": "Version",
  "phone.size": "Size",
  "phone.needs": "You need",
  "phone.runsOn": "Runs on",
  "phone.tvYear": "{year} TVs and newer",
  "phone.need.own-server": "Your own media server",
  "phone.need.gaming-pc": "A gaming PC at home",
  "phone.need.account": "An account with the service",
  "phone.need.subscription": "A paid subscription",
  "phone.need.gamepad": "A gamepad",
  "phone.need.keyboard": "A keyboard",
  "phone.now": "In progress",
  "phone.disconnect": "Disconnect this phone",
  "phone.close": "Close",
  "phone.back": "Back"
});

/** Where an app stands, for this phone. */
export type Standing =
  | { is: "free" }
  | { is: "on" }
  | { is: "next" }
  | { is: "down"; share: number }
  | { is: "wait"; words: string }
  | { is: "failed"; code: string }
  /** The TV cannot run it, and why. */
  | { is: "none"; why: string };

/** The TV's name, "Your TV" while it has none. */
export const nameOf = (state: PhoneState | null): string => state?.tv.name || t("phone.yourTv");

/** The TV shows another app, or a screen of the store that a phone does not follow. */
export const away = (state: PhoneState | null): boolean => state?.tv.page === "other";

/** The last install that the TV did not take from this phone, and why. */
export interface Refused {
  id: string;
  code: string;
}

/** `asked`: the apps this phone asked for, whose job the TV has not named yet. */
export function standingOf(
  state: PhoneState,
  id: string,
  asked: string[] = [],
  refused: Refused | null = null
): Standing {
  const job = state.queue.find((one) => one.entryId === id);
  if (job) {
    // (alone in the queue it starts at once)
    if (job.state !== "running")
      return state.queue.some((one) => one.state === "running")
        ? { is: "next" }
        : { is: "down", share: 0 };
    if (job.step === "download") return { is: "down", share: (job.percent ?? 0) / 100 };
    if (job.kind === "remove") return { is: "wait", words: "phone.remove" };
    return { is: "wait", words: job.step === "install" ? "phone.installing" : "phone.sign" };
  }
  if (asked.includes(id)) return { is: "down", share: 0 };
  if (state.apps.some((app) => app.entryId === id && app.status === "installed"))
    return { is: "on" };
  const why = refusedText(state.catalog?.entries.find((one) => one.id === id) ?? null);
  if (why !== null) return { is: "none", why };
  const code = refused?.id === id ? refused.code : state.failures[id];
  return code ? { is: "failed", code } : { is: "free" };
}

const fillOf = (standing: Standing): Fill => ({
  dark: standing.is === "down" || standing.is === "next" || standing.is === "failed",
  share: standing.is === "down" ? standing.share : 0
});
const percent = (share: number): string => String(Math.round(share * 100));

/** The address of the app's kept icon, under this page. */
const iconOf = (state: PhoneState | null, id: string): string | undefined =>
  state?.icons[id] ? "icon/" + state.icons[id] : undefined;

/** Words with their mark. */
function Marked(props: {
  icon: IconName;
  size?: number;
  amber?: boolean;
  children: ComponentChildren;
}): VNode {
  return (
    <span class={"tk" + (props.amber ? " am" : "")}>
      <Icon name={props.icon} size={props.size ?? 20} />
      <span>{props.children}</span>
    </span>
  );
}

/** Shows the view of `is`; when that changes, the new one fades in over the last. */
export function Cross(props: {
  is: string;
  ms: number;
  class?: string;
  children: ComponentChildren;
}): VNode {
  const { is, ms, children } = props;
  const now = useRef({ is, children });
  const last = useRef<{ is: string; children: ComponentChildren } | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const [, again] = useReducer((n: number) => n + 1, 0);
  if (now.current.is !== is) last.current = ms > 0 ? now.current : null;
  now.current = { is, children };
  useLayoutEffect(() => {
    if (!last.current) return;
    go(top.current, { o: 1 }, ms, { ease: SOFT, from: { o: 0 } });
    const timer = setTimeout(() => {
      last.current = null;
      again(0);
    }, ms);
    return () => {
      clearTimeout(timer);
    };
  }, [is]);
  return (
    <Fragment>
      {last.current ? (
        <div class={props.class} key={last.current.is} inert aria-hidden="true">
          {last.current.children}
        </div>
      ) : null}
      <div class={props.class} key={is} ref={top}>
        {children}
      </div>
    </Fragment>
  );
}

/** A line whose light runs along it, for a wait that nobody can measure. */
const Running = (): VNode => (
  <div class="ln">
    <i class="ru" />
  </div>
);

function Bar(props: { share: number }): VNode {
  const bar = useRef<HTMLElement>(null);
  const ms = useStep(props.share);
  useLayoutEffect(() => {
    // (a bar as wide as its line, moved in from the start: a scale would bend its round end)
    const line = bar.current?.parentElement;
    if (!line) return;
    // (the drawn TV is left to right in every language)
    const way = getComputedStyle(line).direction === "rtl" ? 1 : -1;
    go(bar.current, { x: way * line.offsetWidth * (1 - props.share) }, ms, {
      ease: "linear",
      real: true
    });
  }, [props.share]);
  return (
    <div class="ln">
      <i ref={bar} />
    </div>
  );
}

// ---- the TV ----

const SHELF = 6;

/** What is on the drawn TV: the app in front, the apps in the row, the letters in Search. */
function sceneOf(
  state: PhoneState | null,
  tv: PhoneTv | null
): {
  key: string;
  app: CatalogEntry | null;
  row: CatalogEntry[];
  letters: string | null;
} {
  const entries = searchEntries(state?.catalog?.entries ?? [], "");
  const searching = tv === null || tv.page === "search";
  const letters = searching ? (tv?.letters ?? "") : null;
  const found = letters ? searchEntries(entries, letters) : entries;
  const app = letters
    ? ((found as (CatalogEntry | undefined)[])[0] ?? null)
    : searching
      ? null
      : (entries.find((entry) => entry.id === tv.app) ?? null);
  const at = app ? found.indexOf(app) : 0;
  return {
    key: searching ? "search " + (letters ?? "") : tv.page + " " + (app?.id ?? ""),
    app,
    row: found.slice(Math.max(0, at - SHELF + 1)).slice(0, SHELF),
    letters
  };
}

function Scene(props: {
  state: PhoneState | null;
  scene: ReturnType<typeof sceneOf>;
  standing: (id: string) => Standing;
  joined: boolean;
}): VNode {
  const { app, row, letters } = props.scene;
  const src = (entry: CatalogEntry): string | undefined => iconOf(props.state, entry.id);
  const standing: Standing = app ? props.standing(app.id) : { is: "free" };
  const typed = app && letters ? completed(app.name, letters) : null;
  return (
    <div class="on">
      {app ? <Light entry={app} src={src(app)} /> : null}
      <b class="nm">
        {letters === null ? (
          (app?.name ?? "TizenShelf")
        ) : (
          <Fragment>
            {typed ? typed[0] : letters}
            <s />
            <u>{typed ? typed[1] : letters ? "" : t("rail.search")}</u>
          </Fragment>
        )}
      </b>
      {standing.is === "down" ? <Bar share={standing.share} /> : null}
      <div class="top">
        {app ? (
          <Tile entry={app} src={src(app)} fill={fillOf(standing)} />
        ) : (
          <Glyph phone={props.joined} />
        )}
      </div>
      <div class="row">
        {row.map((entry) => (
          <div class={letters === null && entry === app ? "in" : ""} key={entry.id}>
            <Tile entry={entry} src={src(entry)} fill={fillOf(props.standing(entry.id))} />
          </div>
        ))}
      </div>
    </div>
  );
}

/** In the TV's Search: the code to scan, and a phone in its place once one is in. */
const Glyph = (props: { phone: boolean }): VNode =>
  props.phone ? (
    <Icon name="phone" size={24} class="ph" />
  ) : (
    <svg class="qr" viewBox="0 0 29 29" aria-hidden="true">
      <path d="M0 0h29v29H0z" fill="#f5f5f7" />
      <path
        d="M4 4h7v7H4zM18 4h7v7h-7zM4 18h7v7H4zM13 4h3v2h-3zM14 8h2v4h-2zM4 13h4v2H4zM10 13h3v3h-3zM15 14h5v2h-5zM22 13h3v3h-3zM13 18h3v3h-3zM18 18h2v4h-2zM22 19h3v2h-3zM14 23h4v2h-4zM21 23h4v2h-4z"
        fill="#0d0c0b"
      />
      <path d="M5.500 5.500h4v4h-4zM19.500 5.500h4v4h-4zM5.500 19.500h4v4h-4z" fill="#f5f5f7" />
      <path d="M6.500 6.500h2v2h-2zM20.500 6.500h2v2h-2zM6.500 20.500h2v2h-2z" fill="#0d0c0b" />
    </svg>
  );

function Light(props: { entry: CatalogEntry; src: string | undefined }): VNode {
  return <div class="wash" style={{ "--c": useLight(props.entry, props.src) }} />;
}

/** The small TV. It is drawn from the store's words about itself, never from a picture of its screen. */
export function DrawnTv(props: {
  state: PhoneState | null;
  /** The TV is off, or the store is closed or behind something else. */
  off: boolean;
  joined: boolean;
  standing: (id: string) => Standing;
}): VNode {
  const scene = sceneOf(props.state, props.state?.tv ?? null);
  return (
    <div class="tv" aria-hidden="true">
      <Cross
        is={props.off ? "off" : scene.key + (scene.app ? "" : props.joined ? " in" : " code")}
        ms={scene.letters ? 160 : 260}
        class="scr"
      >
        {props.off ? null : (
          <Scene
            state={props.state}
            scene={scene}
            standing={props.standing}
            joined={props.joined}
          />
        )}
      </Cross>
    </div>
  );
}

/** Beside the TV: its name, and what it does. */
export function Head(props: { state: PhoneState | null; open: string | null }): VNode {
  // the job, but not the one whose page is open: that page says it
  const job = props.state?.queue.find(
    (one) => one.state === "running" && one.entryId !== props.open
  );
  const name = props.state?.catalog?.entries.find((entry) => entry.id === job?.entryId)?.name;
  return (
    <p>
      <bdi>{nameOf(props.state)}</bdi>
      <span>
        <Cross is={job && name ? job.entryId : String(away(props.state))} ms={200}>
          {job && name ? (
            <Fragment>
              <bdi>{name}</bdi>{" "}
              {job.step === "download" ? <bdi>{percent((job.percent ?? 0) / 100)} %</bdi> : null}
            </Fragment>
          ) : (
            t(away(props.state) ? "phone.elsewhere" : "phone.connected")
          )}
        </Cross>
      </span>
    </p>
  );
}

// ---- all apps ----

function Under(props: { entry: CatalogEntry; standing: Standing }): VNode {
  const { standing, entry } = props;
  switch (standing.is) {
    case "on":
      return <Marked icon="check">{t("phone.onTv")}</Marked>;
    case "next":
      return <span class="tk">{t("phone.next")}</span>;
    case "down":
      return <span class="tk">{t("phone.downPct", { n: percent(standing.share) })}</span>;
    case "wait":
      return <span class="tk">{t(standing.words)}</span>;
    default:
      return (
        <Fragment>
          {t(entry.badge === "community" ? "common.community" : "common.reviewed")}
        </Fragment>
      );
  }
}

/** What the list shows: the query it answers, and its apps. */
interface Found {
  query: string;
  entries: CatalogEntry[];
  /** Nothing matched: all apps are there, under words that say so. */
  none: boolean;
}
export function find(entries: CatalogEntry[], query: string): Found {
  const found = searchEntries(entries, query, (category) => t("common." + category));
  const none = query.trim() !== "" && found.length === 0;
  return { query: query.trim(), entries: none ? searchEntries(entries, "") : found, none };
}
const titled = (found: Found): string => (found.none ? found.query : found.query === "" ? " " : "");

/** The place of an app in the list. */
export const placeOf = (list: HTMLElement | null, id: string): HTMLElement | null =>
  Array.from(list?.querySelectorAll<HTMLElement>(".ap") ?? []).find(
    (one) => one.dataset.id === id
  ) ?? null;

/**
 * The tiles. What a letter changes is gone at once, and the apps that are left come up in their new
 * places: nothing slides past anything else.
 */
export function Browse(props: {
  state: PhoneState;
  query: string;
  standing: (id: string) => Standing;
  onOpen: (id: string) => void;
}): VNode {
  const { state } = props;
  const entries = state.catalog?.entries ?? [];
  const wanted = find(entries, props.query);
  const [shown, setShown] = useState(wanted);
  const grid = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const came = useRef<string[]>([]);
  const moved = (from: Found, to: Found): string[] => {
    const all = titled(from) !== titled(to);
    return from.entries
      .map((entry) => entry.id)
      .filter((id, i) => all || to.entries.at(i)?.id !== id);
  };
  const box = (id: string): HTMLElement | null => placeOf(grid.current, id);
  const key = titled(wanted) + "/" + wanted.entries.map((entry) => entry.id).join();
  const mounted = useRef(false);
  useLayoutEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      return;
    }
    const still = shown.entries.filter((entry) => !moved(shown, wanted).includes(entry.id));
    // (one that was leaving and stays after all comes back)
    shown.entries.forEach((entry) => {
      go(box(entry.id), { o: still.includes(entry) ? 1 : 0 }, 80, { ease: SOFT });
    });
    go(title.current, { o: titled(shown) === titled(wanted) ? 1 : 0 }, 80, { ease: SOFT });
    const timer = setTimeout(() => {
      came.current = wanted.entries
        .filter((entry) => !still.includes(entry))
        .map((entry) => entry.id);
      setShown(wanted);
    }, 80);
    return () => {
      clearTimeout(timer);
    };
  }, [key]);
  useLayoutEffect(() => {
    came.current.forEach((id) => {
      go(box(id), { o: 1 }, 180, { ease: SOFT, from: { o: 0 } });
    });
    if (came.current.length > 0) go(title.current, { o: 1 }, 180, { ease: SOFT, from: { o: 0 } });
    came.current = [];
  }, [shown]);
  const got = state.mine.some((id) => props.standing(id).is === "on");
  return (
    <Fragment>
      {titled(shown) ? (
        <h1 ref={title}>
          {shown.none
            ? t("phone.none", { query: shown.query })
            : t(got ? "phone.apps" : "phone.choose")}
        </h1>
      ) : null}
      <div class="gr" ref={grid}>
        {shown.entries.map((old) => {
          const entry = entries.find((one) => one.id === old.id) ?? old;
          const standing = props.standing(entry.id);
          return (
            <div class="ap" key={entry.id} data-id={entry.id}>
              <button
                type="button"
                onClick={() => {
                  props.onOpen(entry.id);
                }}
              >
                <Tile
                  entry={entry}
                  src={iconOf(state, entry.id)}
                  fill={fillOf(standing.is === "failed" ? { is: "free" } : standing)}
                />
                <b dir="auto">{entry.name}</b>
                <small>
                  <Under entry={entry} standing={standing} />
                </small>
              </button>
            </div>
          );
        })}
        {/* the only match says what it is, beside its tile or under it */}
        {shown.query && shown.entries.length === 1 && !shown.none ? (
          <p class="nf" dir={directionOf(textsOf(shown.entries[0]).summary)}>
            {textsOf(shown.entries[0]).summary}
          </p>
        ) : null}
      </div>
    </Fragment>
  );
}

export function SearchField(props: {
  query: string;
  onQuery: (query: string) => void;
  onTyping: (typing: boolean) => void;
}): VNode {
  const input = useRef<HTMLInputElement>(null);
  return (
    <label class="se">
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
        value={props.query}
        placeholder={t("phone.search")}
        aria-label={t("phone.search")}
        onFocus={() => {
          // the TV opens its Search
          props.onQuery(props.query);
          props.onTyping(true);
        }}
        onBlur={() => {
          props.onTyping(false);
        }}
        onInput={(event) => {
          props.onQuery(event.currentTarget.value);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
        }}
      />
      {props.query ? (
        <button
          type="button"
          aria-label={t("phone.clear")}
          onClick={() => {
            // (the focus sends the field's words again: first it, then none)
            input.current?.focus();
            props.onQuery("");
          }}
        >
          <Icon name="cross" size={20} />
        </button>
      ) : null}
    </label>
  );
}

// ---- one app ----

/** How bright the light of the app's page is: low while its tile is dark, all of it when it is there. */
const lightOf = (standing: Standing): number =>
  standing.is === "down"
    ? 0.3 + 0.4 * standing.share
    : standing.is === "next"
      ? 0.3
      : standing.is === "wait"
        ? 0.7
        : standing.is === "failed"
          ? 0.12
          : 1;

export function AppPage(props: {
  entry: CatalogEntry;
  state: PhoneState;
  standing: Standing;
  /** The light's own box: opening the page fades it in, its share is inside. */
  light: RefObject<HTMLDivElement>;
}): VNode {
  const { entry, state, standing } = props;
  const src = iconOf(state, entry.id);
  const share = useRef<HTMLDivElement>(null);
  const bright = lightOf(standing);
  const was = useRef(bright);
  useLayoutEffect(() => {
    const ms =
      was.current === bright
        ? 0
        : standing.is === "on"
          ? 700
          : standing.is === "down" && standing.share > 0
            ? 190
            : 420;
    go(share.current, { o: bright }, ms, { ease: ms === 190 ? "linear" : SOFT });
    was.current = bright;
  }, [bright]);
  const year = tvYear(entry.minTizen);
  const facts: [string, string][] = [
    ["phone.version", versionText(versionOf(entry))],
    ["phone.size", sizeText(entry.artifact.size)]
  ];
  if (entry.requires?.length)
    facts.push(["phone.needs", entry.requires.map((need) => t("phone.need." + need)).join(", ")]);
  if (year) facts.push(["phone.runsOn", t("phone.tvYear", { year })]);
  return (
    <Fragment>
      <div ref={props.light} class="lt">
        <div ref={share} class="lt">
          <Light entry={entry} src={src} />
        </div>
      </div>
      <div class="big">
        <Tile entry={entry} src={src} fill={fillOf(standing)} />
      </div>
      <div class="tx">
        <h1 dir="auto" tabIndex={-1}>
          {entry.name}
        </h1>
        <p class="by" dir="auto">
          {entry.author.name}
        </p>
        <p class="su" dir={directionOf(textsOf(entry).summary)}>
          {textsOf(entry).summary}
        </p>
        <div>
          <Shots
            hashes={(state.screenshots as Record<string, string[] | undefined>)[entry.id] ?? []}
          />
          <dl class="fa">
            {facts.map(([key, value]) => (
              <div key={key}>
                <dt>{t(key)}</dt>
                <dd dir="auto">{value}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </Fragment>
  );
}

const Shots = (props: { hashes: string[] }): VNode | null =>
  props.hashes.length === 0 ? null : (
    <div class="sh">
      {props.hashes.map((hash) => (
        <img key={hash} src={"icon/" + hash} alt="" loading="lazy" decoding="async" />
      ))}
    </div>
  );

/** The bottom of an app's page: what is true now, and under it the one thing to press. */
export function AppBar(props: {
  entry: CatalogEntry;
  standing: Standing;
  /** This phone started the download, so it may stop it. */
  mine: boolean;
  onBack: () => void;
  onInstall: () => void;
  onStop: () => void;
}): VNode {
  const { entry, standing, onBack } = props;
  const since = useRef(0);
  const stoppable = standing.is === "down" && props.mine;
  useEffect(() => {
    if (stoppable) since.current = performance.now();
  }, [stoppable]);
  const back = (
    <button type="button" class="bn sq" aria-label={t("phone.back")} onClick={onBack}>
      <Icon name="chevron" size={24} class="bk" />
    </button>
  );
  const more = (white: boolean): VNode => (
    <button type="button" class={"bn " + (white ? "wh" : "g")} onClick={onBack}>
      {t("phone.more")}
    </button>
  );
  const install = (words: string): VNode => (
    <button type="button" class="bn wh" onClick={props.onInstall}>
      {t(words)}
    </button>
  );
  const view = (status: VNode, row: ComponentChildren): VNode => (
    <Fragment>
      <div class="sta" role="status">
        {status}
      </div>
      <div class="bb">{row}</div>
    </Fragment>
  );
  const at = (): VNode => {
    switch (standing.is) {
      case "on":
        return view(
          <Fragment>
            <div class="lg">
              <Marked icon="check">{t("phone.onTv")}</Marked>
            </div>
            <small>{t("phone.remote")}</small>
          </Fragment>,
          more(true)
        );
      case "failed":
        return view(
          <Fragment>
            <div class="lg">
              <Marked icon="warn" amber>
                {t("phone.failed")}
              </Marked>
            </div>
            <small>{refusedBy(standing.code) ? t("tv.title") : failText(standing.code)}</small>
          </Fragment>,
          [back, install("phone.again")]
        );
      case "none":
        return view(
          <Marked icon="warn" amber>
            {standing.why}
          </Marked>,
          more(true)
        );
      case "free":
        return view(
          entry.badge === "community" ? (
            <Marked icon="warn" amber>
              {t("common.community")}
            </Marked>
          ) : (
            <Marked icon="shield">{t("common.reviewed")}</Marked>
          ),
          [back, install("phone.install")]
        );
      default: {
        const words =
          standing.is === "down"
            ? "phone.down"
            : standing.is === "next"
              ? "phone.next"
              : standing.words;
        return view(
          <Fragment>
            <div class="pr">
              <span>{t(words)}</span>
              {/* (not said aloud: a hundred numbers) */}
              {standing.is === "down" ? (
                <span aria-hidden="true">{percent(standing.share)} %</span>
              ) : null}
            </div>
            {standing.is === "down" ? (
              <Bar share={standing.share} />
            ) : standing.is === "next" ? (
              <div class="ln" />
            ) : (
              <Running />
            )}
            <small>{t("phone.away")}</small>
          </Fragment>,
          stoppable
            ? [
                back,
                <button
                  type="button"
                  class="bn g"
                  onClick={() => {
                    // (it takes the place of "Install": a second touch there does not stop it)
                    if (performance.now() - since.current > 1000) props.onStop();
                  }}
                >
                  {t("phone.stop")}
                </button>
              ]
            : more(false)
        );
      }
    }
  };
  // the progress takes the button's place in one frame; how it ended fades in over it
  const ended = standing.is === "on" || standing.is === "failed";
  return (
    <Cross
      is={ended || standing.is === "free" || standing.is === "none" ? standing.is : "busy"}
      ms={ended ? 160 : 0}
      class="bt ap1"
    >
      {at()}
    </Cross>
  );
}

/** The question before an app that nobody reviewed, or one that is open to the network. */
export function Question(props: {
  entry: CatalogEntry;
  state: PhoneState;
  onNo: () => void;
  onYes: () => void;
}): VNode {
  const { entry } = props;
  const name = { name: entry.name };
  const community = entry.badge === "community";
  const open = entry.effects?.includes("listens");
  const no = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    no.current?.focus({ preventScroll: true });
  }, []);
  return (
    <Fragment>
      <div class="tp">
        <div>
          <Tile
            entry={entry}
            src={iconOf(props.state, entry.id)}
            fill={{ dark: false, share: 0 }}
          />
        </div>
        <h2 id="ask">{t(community ? "phone.askTitle" : "phone.wifiTitle", name)}</h2>
      </div>
      {community ? <p>{t("phone.askBody")}</p> : null}
      {open ? <p>{t("phone.wifiBody")}</p> : null}
      <p class="by" dir="auto">
        {t("phone.madeBy", { name: entry.author.name })}
      </p>
      <div class="bb">
        <button type="button" class="bn" ref={no} onClick={props.onNo}>
          {t("phone.cancel")}
        </button>
        <button type="button" class="bn" onClick={props.onYes}>
          {t("phone.anyway")}
        </button>
      </div>
    </Fragment>
  );
}

// ---- the words under the TV when it comes forward ----

export type Front = "wait" | "joined" | "lost" | "closed" | "tv";

export function Words(props: { is: Front; name: string }): VNode {
  if (props.is === "wait") return <Running />;
  if (props.is === "joined" || props.is === "tv") {
    const [first, second] =
      props.is === "tv" ? [props.name, t("phone.connected")] : [t("phone.connected"), props.name];
    return (
      <Fragment>
        <h1>
          <bdi>{first}</bdi>
        </h1>
        <p>
          <bdi>{second}</bdi>
        </p>
      </Fragment>
    );
  }
  return (
    <Fragment>
      <h1>{t("phone." + props.is)}</h1>
      <p>{t("phone." + props.is + "Body")}</p>
      <Running />
      <p class="tr">{t("phone.trying")}</p>
    </Fragment>
  );
}

/** Your TV: what it does now, and what is on it. */
export function TvLists(props: { state: PhoneState; standing: (id: string) => Standing }): VNode {
  const { state } = props;
  const row = (id: string, words: string): VNode | null => {
    const entry = state.catalog?.entries.find((one) => one.id === id);
    if (!entry) return null;
    return (
      <li key={id}>
        <div>
          <Tile entry={entry} src={iconOf(state, id)} fill={fillOf(props.standing(id))} />
        </div>
        <b>
          <bdi>{entry.name}</bdi>
          <small>{words}</small>
        </b>
      </li>
    );
  };
  const words = (id: string): string => {
    const standing = props.standing(id);
    return standing.is === "down"
      ? t("phone.downPct", { n: percent(standing.share) })
      : t(standing.is === "wait" ? standing.words : "phone.next");
  };
  return (
    <Fragment>
      {state.queue.length > 0 ? <h2>{t("phone.now")}</h2> : null}
      <ul>{state.queue.map((job) => row(job.entryId, words(job.entryId)))}</ul>
      {state.apps.length > 0 ? <h2>{t("phone.onTv")}</h2> : null}
      <ul>{state.apps.map((app) => row(app.entryId, versionText(app.version)))}</ul>
    </Fragment>
  );
}

// ---- before the phone is in ----

export function CodePage(props: {
  wrong: string;
  busy: boolean;
  onCode: (code: string) => void;
}): VNode {
  // a wrong code stays to be compared with the TV's, until something is typed
  const [code, setCode] = useState(props.wrong);
  const [fresh, setFresh] = useState(props.wrong === "");
  useEffect(() => {
    if (props.wrong) setFresh(false);
  }, [props.wrong, props.busy]);
  const wrong = props.wrong !== "" && !fresh && !props.busy;
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
  }, []);
  return (
    <Fragment>
      <h1>{t("phone.code")}</h1>
      <p>{t("phone.codeBody")}</p>
      <label class="cd">
        <input
          ref={input}
          type="text"
          value={code}
          maxLength={8}
          autocapitalize="characters"
          autocomplete="off"
          autocorrect="off"
          spellcheck={false}
          aria-label={t("phone.code")}
          aria-invalid={wrong}
          onInput={(event) => {
            const typed = event.currentTarget.value.toUpperCase().replace(/[^A-Z0-9]/g, "");
            const next = (wrong ? typed.replace(code, "") : typed).slice(0, 4);
            event.currentTarget.value = next;
            setFresh(true);
            setCode(next);
            if (next.length === 4 && next !== code) props.onCode(next);
          }}
        />
        {[0, 1, 2, 3].map((i) => (
          <span key={i} class={i === code.length ? "on" : ""} aria-hidden="true">
            {code.charAt(i)}
          </span>
        ))}
      </label>
      <p class="er" role="alert">
        {wrong ? (
          <Marked icon="warn" amber>
            {t("phone.badCode")}
          </Marked>
        ) : null}
      </p>
    </Fragment>
  );
}

/** The rest of the minute after too many wrong codes, counted down; then the TV is asked again. */
export function LockedPage(props: { seconds: number; onOver: () => void }): VNode {
  const [left, setLeft] = useState(props.seconds);
  useEffect(() => {
    const until = Date.now() + props.seconds * 1000;
    const timer = setInterval(() => {
      const rest = Math.ceil((until - Date.now()) / 1000);
      setLeft(Math.max(1, rest));
      if (rest > 0) return;
      clearInterval(timer);
      props.onOver();
    }, 1000);
    return () => {
      clearInterval(timer);
    };
  }, []);
  const time = new Intl.NumberFormat(language(), {
    style: "unit",
    unit: "second",
    unitDisplay: "long"
  }).format(left);
  return (
    <Fragment>
      <h1>{t("phone.locked")}</h1>
      <p>{t("phone.lockedBody", { time })}</p>
    </Fragment>
  );
}

/** For an address typed wrong: it asks the TV nothing. */
export const WrongAddressPage = (): VNode => (
  <Fragment>
    <h1>{t("phone.wrongAddress")}</h1>
    <p>{t("phone.wrongAddressBody")}</p>
  </Fragment>
);

/** `here`: this phone disconnected itself, so nobody did it on the TV. */
export const EndedPage = (props: { here: boolean }): VNode => (
  <Fragment>
    <h1>{t("phone.ended")}</h1>
    {props.here ? null : <p>{t("phone.endedBody")}</p>}
  </Fragment>
);
