// SPDX-License-Identifier: GPL-3.0-only
// What the phone page shows: the apps, one app, the bar, the question before an install, the TV, and
// the code. Nothing here decides when something moves: stage.tsx does. The look is all in css.ts.

import { Fragment, h, type ComponentChildren, type VNode } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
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
import { addStrings, isRtl, language, t } from "../page/i18n";
import { Icon, type IconName } from "../page/icons";
import { shareOf } from "../page/job-share";
import { failText, refusedBy } from "../page/install-problem";
import { searchEntries } from "../page/search-model";
import { go, SOFT } from "./motion";
import type { PhoneState } from "./net";
import { Tile } from "./tile";

addStrings({
  "phone.apps": "Apps",
  "phone.search": "Search apps",
  "phone.none": "No app matches “{query}”",
  "phone.connected": "Connected",
  "phone.yourTv": "Your TV",
  "phone.onTv": "On your TV",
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
  "phone.review": "Review",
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
  /** On its way; `words`: the step after the download, which nobody can stop. */
  | { is: "down"; share: number; words?: string }
  | { is: "wait"; words: string }
  | { is: "failed"; code: string }
  /** The TV cannot run it, and why. */
  | { is: "none"; why: string };

/** The TV's name, "Your TV" while it has none. */
export const nameOf = (state: PhoneState): string => state.tv.name || t("phone.yourTv");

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
    if (job.kind === "remove") return { is: "wait", words: "phone.remove" };
    const share = shareOf(id, job);
    // (no step is told in the first moment of a job)
    if (!job.step || job.step === "queued" || job.step === "download") return { is: "down", share };
    return { is: "down", share, words: job.step === "install" ? "phone.installing" : "phone.sign" };
  }
  if (asked.includes(id)) return { is: "down", share: 0 };
  if (state.apps.some((app) => app.entryId === id && app.status === "installed"))
    return { is: "on" };
  const why = refusedText(state.catalog?.entries.find((one) => one.id === id) ?? null);
  if (why !== null) return { is: "none", why };
  const code = refused?.id === id ? refused.code : state.failures[id];
  return code ? { is: "failed", code } : { is: "free" };
}

/** (its sign stays on its line) */
const percent = (share: number): string => String(Math.round(share * 100)) + "\u00a0%";
const downWords = (at: { share: number; words?: string }): string =>
  at.words
    ? t(at.words) + " " + percent(at.share)
    : t("phone.downPct", { n: String(Math.round(at.share * 100)) }).replace(" %", "\u00a0%");

/** The address of the app's kept icon, under this page. */
export const iconOf = (state: PhoneState, id: string): string | undefined =>
  state.icons[id] ? "icon/" + state.icons[id] : undefined;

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

/** A line whose light runs along it, for a wait that nobody can measure. */
const Running = (): VNode => (
  <div class="ln">
    <i />
  </div>
);

/** The fill takes at least `least` ms for a move, and stays at most `behind` ms behind the TV. */
const FILL = { least: 150, most: 300, behind: 400 };

/**
 * How much of the app the TV has. (As wide as its place, moved in from the start.) It goes on evenly:
 * a move takes the time between two shares, and a share that comes during one waits for its end. One
 * that took over each time would never get going, and shows its end for a frame before it starts.
 */
function Share(props: { share: number }): VNode {
  const fill = useRef<HTMLElement>(null);
  const it = useRef({
    share: props.share,
    to: props.share,
    told: 0,
    step: 0,
    waits: 0,
    moves: false
  });
  const move = (ms: number): void => {
    const now = it.current;
    now.to = now.share;
    now.waits = 0;
    now.moves = true;
    go(fill.current, { across: (isRtl() ? 1 : -1) * (1 - now.to) }, ms, {
      ease: "linear",
      real: true,
      end: () => {
        now.moves = false;
        if (now.share !== now.to)
          move(Math.min(now.step, FILL.behind - (performance.now() - now.waits)));
      }
    });
  };
  useLayoutEffect(() => {
    const now = it.current;
    const at = performance.now();
    now.step = Math.min(FILL.most, Math.max(FILL.least, at - now.told));
    now.told = at;
    now.share = props.share;
    // (the first one, and one that falls, a new job: there at once)
    if (props.share <= now.to) move(0);
    else if (!now.moves) move(now.step);
    else now.waits = now.waits || at;
  }, [props.share]);
  return <i ref={fill} />;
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
      return <span class="tk">{downWords(standing)}</span>;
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
export function Row(props: {
  state: PhoneState;
  entry: CatalogEntry;
  standing: Standing;
  onOpen: (id: string) => void;
}): VNode {
  const { entry } = props;
  return (
    <div class="ap" data-id={entry.id}>
      <button
        type="button"
        onClick={() => {
          props.onOpen(entry.id);
        }}
      >
        <div class="dim">
          <Tile entry={entry} src={iconOf(props.state, entry.id)} />
        </div>
        <span>
          <b dir="auto">{entry.name}</b>
          <small>
            <Under entry={entry} standing={props.standing} />
          </small>
        </span>
      </button>
    </div>
  );
}

/** What a search finds. */
export function Results(props: {
  state: PhoneState;
  query: string;
  standing: (id: string) => Standing;
  onOpen: (id: string) => void;
}): VNode {
  const found = find(props.state.catalog?.entries ?? [], props.query);
  const only = found.entries.length === 1 && !found.none ? textsOf(found.entries[0]).summary : "";
  return (
    <Fragment>
      {found.none ? <h1>{t("phone.none", { query: found.query })}</h1> : null}
      {found.entries.map((entry) => (
        <Row
          key={entry.id}
          state={props.state}
          entry={entry}
          standing={props.standing(entry.id)}
          onOpen={props.onOpen}
        />
      ))}
      {/* the only match says what it is */}
      {only ? <p dir={directionOf(only)}>{only}</p> : null}
    </Fragment>
  );
}

// ---- one app ----

/** What there is to say of the app now; its author while there is nothing. */
function Saying(props: { entry: CatalogEntry; standing: Standing }): VNode {
  const { entry, standing } = props;
  switch (standing.is) {
    case "on":
    case "free":
      return <Fragment>{entry.author.name}</Fragment>;
    case "none":
      return (
        <Marked icon="warn" amber>
          {standing.why}
        </Marked>
      );
    case "failed":
      return (
        <Marked icon="warn" amber>
          {refusedBy(standing.code) ? t("tv.title") : failText(standing.code)}
        </Marked>
      );
    default:
      return <Fragment>{t("phone.away")}</Fragment>;
  }
}

export function AppPage(props: {
  entry: CatalogEntry;
  state: PhoneState;
  standing: Standing;
  /** Nothing moves any more: the screenshots may come. */
  still: boolean;
}): VNode {
  const { entry, state, standing } = props;
  const year = tvYear(entry.minTizen);
  const facts: [string, string][] = [
    ["phone.review", t(entry.badge === "community" ? "common.community" : "common.reviewed")],
    ["phone.version", versionText(versionOf(entry))],
    ["phone.size", sizeText(entry.artifact.size)]
  ];
  if (entry.requires?.length)
    facts.push(["phone.needs", entry.requires.map((need) => t("phone.need." + need)).join(", ")]);
  if (year) facts.push(["phone.runsOn", t("phone.tvYear", { year })]);
  const author = standing.is === "on" || standing.is === "free";
  const shots = (state.screenshots as Record<string, string[] | undefined>)[entry.id] ?? [];
  return (
    <Fragment>
      <Tile entry={entry} src={iconOf(state, entry.id)} wide />
      <div class="tx">
        <h1 dir="auto" tabIndex={-1}>
          {entry.name}
        </h1>
        <p class={author ? "by" : "by sa"} dir="auto" role="status">
          <Saying entry={entry} standing={standing} />
        </p>
        <p class="su" dir={directionOf(textsOf(entry).summary)}>
          {textsOf(entry).summary}
        </p>
      </div>
      {shots.length > 0 ? (
        <div class="sh">
          {shots.map((hash) => (
            <div key={hash}>{props.still ? <Shot hash={hash} /> : null}</div>
          ))}
        </div>
      ) : null}
      <dl class="fa">
        {facts.map(([key, value]) => (
          <div key={key}>
            <dt>{t(key)}</dt>
            <dd dir="auto">{value}</dd>
          </div>
        ))}
      </dl>
    </Fragment>
  );
}

const Shot = (props: { hash: string }): VNode => (
  <img
    src={"icon/" + props.hash}
    alt=""
    loading="lazy"
    decoding="async"
    style={{ opacity: 0 }}
    onLoad={(event) => {
      go(event.currentTarget, { o: 1 }, 160, { ease: SOFT, from: { o: 0 } });
    }}
  />
);

// ---- the bar ----

export const BackButton = (props: { onBack: () => void }): VNode => (
  <button type="button" class="p r" aria-label={t("phone.back")} onClick={props.onBack}>
    <Icon name="chevron" size={24} class="bk" />
  </button>
);

/** The apps, the TV, and the search. */
export function Tabs(props: {
  name: string;
  /** Your TV is in front. */
  tv: boolean;
  onApps: () => void;
  onTv: () => void;
  onFind: () => void;
}): VNode {
  const mark = useRef<HTMLElement>(null);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    go(mark.current, { across: props.tv ? (isRtl() ? -1 : 1) : 0 }, mounted.current ? 220 : 0);
    mounted.current = true;
  }, [props.tv]);
  const tab = (words: string, on: boolean, press: () => void): VNode => (
    <button
      type="button"
      class={on ? "on" : ""}
      aria-current={on ? "page" : undefined}
      onClick={press}
    >
      <bdi>{words}</bdi>
    </button>
  );
  return (
    <Fragment>
      <i ref={mark} />
      {tab(t("phone.apps"), !props.tv, props.onApps)}
      {tab(props.name.replace(/^Samsung /, ""), props.tv, props.onTv)}
      <button type="button" class="fi" aria-label={t("phone.search")} onClick={props.onFind}>
        <Icon name="search" size={22} />
      </button>
    </Fragment>
  );
}

/** The TV does not answer, or the store is closed on it. */
export const Away = (props: { is: "lost" | "closed" }): VNode => (
  <div class="ok come" role="status">
    <Icon name="warn" size={24} />
    <div>
      {t("phone." + props.is)}
      <small>{t("phone." + props.is + "Body")}</small>
    </div>
  </div>
);

/** An app's bar: the way back, and what is true now or the one thing to press. */
export function AppBar(props: {
  entry: CatalogEntry;
  standing: Standing;
  /** This phone started the download, so it may stop it. */
  mine: boolean;
  onBack: () => void;
  onInstall: () => void;
  onStop: () => void;
}): VNode {
  const { standing } = props;
  const since = useRef(0);
  const stoppable = standing.is === "down" && !standing.words && props.mine;
  useEffect(() => {
    if (stoppable) since.current = performance.now();
  }, [stoppable]);
  const first = useRef(standing.is);
  const install = (words: string): VNode => (
    <button type="button" class="p w" onClick={props.onInstall}>
      {t(words)}
    </button>
  );
  const at = (): VNode => {
    switch (standing.is) {
      case "on":
        return (
          // (it fades in where an install ended, not on an app that was there)
          <div class={first.current === "on" ? "ok" : "ok come"} role="status">
            <Icon name="check" size={24} />
            <div>
              {t("phone.onTv")}
              <small>{t("phone.remote")}</small>
            </div>
          </div>
        );
      case "failed":
        return install("phone.again");
      case "none":
        return (
          <button type="button" class="p g" onClick={props.onBack}>
            {t("phone.more")}
          </button>
        );
      case "free":
        return install("common.install");
      case "down":
        return (
          <div class="go">
            <Share share={standing.share} />
            {/* (the numbers are not said aloud: there are a hundred) */}
            {standing.words ? (
              <span>
                <bdi role="status">{t(standing.words)}</bdi>
                <bdi aria-hidden="true">{" " + percent(standing.share)}</bdi>
              </span>
            ) : (
              <span aria-hidden="true">{downWords(standing)}</span>
            )}
            {stoppable ? (
              <button
                type="button"
                onClick={() => {
                  // (it takes the place of "Install": a second touch there does not stop it)
                  if (performance.now() - since.current > 1000) props.onStop();
                }}
              >
                {t("phone.stop")}
              </button>
            ) : null}
          </div>
        );
      default:
        return (
          <div class="go wt">
            <span role="status">{t(standing.is === "next" ? "phone.next" : standing.words)}</span>
            {standing.is === "wait" ? <Running /> : null}
          </div>
        );
    }
  };
  return (
    <Fragment>
      <BackButton onBack={props.onBack} />
      {at()}
    </Fragment>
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
          <Tile entry={entry} src={iconOf(props.state, entry.id)} />
        </div>
        <h2 id="ask">{t(community ? "phone.askTitle" : "phone.wifiTitle", name)}</h2>
      </div>
      {community ? <p>{t("phone.askBody")}</p> : null}
      {open ? <p>{t("phone.wifiBody")}</p> : null}
      <p class="by" dir="auto">
        {t("phone.madeBy", { name: entry.author.name })}
      </p>
      <div class="bb">
        <button type="button" class="p" ref={no} onClick={props.onNo}>
          {t("phone.cancel")}
        </button>
        <button type="button" class="p" onClick={props.onYes}>
          {t("phone.anyway")}
        </button>
      </div>
    </Fragment>
  );
}

// ---- while there are no apps to show ----

/** Why there are none: the TV has not answered yet, does not answer, or its store is closed. */
export type Front = "wait" | "lost" | "closed";

export const Words = (props: { is: Front }): VNode => (
  <div class="fw" role="status">
    {props.is === "wait" ? (
      <Running />
    ) : (
      <Fragment>
        <h1>{t("phone." + props.is)}</h1>
        <p>{t("phone." + props.is + "Body")}</p>
        <Running />
        <p class="tr">{t("phone.trying")}</p>
      </Fragment>
    )}
  </div>
);

// ---- your TV ----

/** What the TV does now, what is on it, and the way out. */
export function TvPage(props: {
  state: PhoneState;
  standing: (id: string) => Standing;
  /** It answers. */
  here: boolean;
  onLeave: () => void;
}): VNode {
  const { state } = props;
  const row = (id: string, words: string): VNode | null => {
    const entry = state.catalog?.entries.find((one) => one.id === id);
    if (!entry) return null;
    return (
      <li key={id}>
        <div class="dim">
          <Tile entry={entry} src={iconOf(state, id)} />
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
      ? downWords(standing)
      : t(standing.is === "wait" ? standing.words : "phone.next");
  };
  return (
    <Fragment>
      <h1>
        <bdi>{nameOf(state)}</bdi>
      </h1>
      {props.here ? <p class="co2">{t("phone.connected")}</p> : null}
      {state.queue.length > 0 ? <h2>{t("phone.now")}</h2> : null}
      <ul>{state.queue.map((job) => row(job.entryId, words(job.entryId)))}</ul>
      {state.apps.length > 0 ? <h2>{t("phone.onTv")}</h2> : null}
      <ul>{state.apps.map((app) => row(app.entryId, versionText(app.version)))}</ul>
      <button type="button" onClick={props.onLeave}>
        {t("phone.disconnect")}
      </button>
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
