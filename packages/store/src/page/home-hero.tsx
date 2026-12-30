// SPDX-License-Identifier: GPL-3.0-only
// The lines beside the large picture (room.tsx), the same on Home and on an app's page: the app's
// name and its one-line summary, whose last line always ends at the same height, the buttons under
// them and one line of status. On Home they follow the focus along the shelf: the words go while it
// moves and the new app's come once it rests.

import { h, type ComponentChildren, type VNode } from "preact";
import { useRef } from "preact/hooks";
import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import type { Api, StoreState } from "./api";
import { SELF_ID } from "./board-model";
import {
  actionFor,
  asksFirst,
  installedApp,
  isPreview,
  listed,
  refusedText,
  directionOf,
  textsOf,
  type Action
} from "./entry-info";
import { addCss, tall } from "./css";
import { t } from "./i18n";
import { Icon, type IconName } from "./icons";
import { At, Button, Spoken } from "./kit";
import { failTitle, notInstalled, refusal } from "./install-problem";
import { router } from "./router";
import { ev, move } from "./tokens";
import type { Failure, StoreView } from "./state";
import { Moves } from "./row-moves";
import {
  JobLine,
  jobOf,
  jobShare,
  stepWords,
  useJobControl,
  useLanded,
  usePace
} from "./app-progress";

/** Names longer than this many characters are set smaller (96 px fits about 17 in 1000 px). */
const LONG_NAME = 16;

/** Where the words end, the buttons start and the status stands; the room under them is the screen's. */
export const LINES = { words: 442, buttons: 456, status: 547, below: 628 };

addCss(
  // the words grow upwards from their last line, so a long name never meets the buttons. The
  // stylesheet alone decides: nothing is measured while the focus moves along the shelf
  ".hm-tx{position:absolute;left:0;right:0;bottom:0;max-width:1100px}" +
    // (each on its own: words that fade as one are drawn into a picture of their own first)
    ".hm-tx h2,.hm-tx p{will-change:opacity;transition:" +
    move("opacity", ev.ms.text, ev.fadeEase) +
    "}" +
    ".hm-tx.out h2,.hm-tx.out p,.hm-st.out{opacity:0;transition-duration:90ms}" +
    // (set tight, and in rem: a name this large does not grow with the text, or it meets the top bar)
    ".hm-tx h2{margin:0;font-size:6rem;letter-spacing:-.035em;line-height:1.04;-webkit-line-clamp:2;word-wrap:break-word;will-change:opacity,transform}" +
    ".hm-tx h2.os-clamp{" +
    tall() +
    "}.hm-tx p.os-clamp{" +
    tall("12px") +
    "}" +
    // a long name takes two lines: set smaller, with one line of summary under it, so the words
    // stay under the top bar at the largest text size too
    ".hm-tx h2.l{font-size:4.25rem}" +
    ".hm-tx h2.l~p{-webkit-line-clamp:1}" +
    // two lines at most (the app page has the rest), ending in an ellipsis
    ".hm-tx p.ln{position:relative;visibility:hidden}.hm-ln,.hm-tx p.bk>bdi{animation:mv-in 220ms ease-out backwards}.hm-ln{visibility:visible;position:absolute;left:0;right:0;top:0;padding-top:.4em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}" +
    ".hm-tx p{margin:12px 0 0;max-width:29em;line-height:1.35;-webkit-line-clamp:2;color:" +
    ev.text2 +
    "}" +
    ".os-acts{display:flex}" +
    // (room for a lifted button: 12 px clear of the next one)
    ".os-acts>*+*{margin-left:28px}" +
    // the status: what is true now, in one line of its own, its ink 12 px clear of the lifted button
    // over it. (Home has just the room for that over the row's heading; an app's page has more, and
    // Arabic's marks need it at the largest text)
    ".hm-st{display:flex;align-items:center;min-height:32px;font-size:24px;line-height:1.1;font-weight:600;white-space:nowrap;color:" +
    ev.mutedLit +
    ";will-change:opacity;transition:" +
    move("opacity", ev.ms.text, ev.fadeEase) +
    "}" +
    ".ap .hm-st,.tg-pg .hm-st{margin-top:calc(.42em - 10px)}" +
    ".hm-st>span{display:flex;align-items:center;flex:none}" +
    ".hm-st>.x{flex:0 1 auto;min-width:0}.hm-st>.x>bdi{min-width:0;overflow:hidden;text-overflow:ellipsis;" +
    tall() +
    "}" +
    ".hm-st svg{flex:none;margin-right:9px;position:relative;top:-2px}" +
    ".hm-st .w{color:" +
    ev.attention +
    "}.hm-st .ok{color:" +
    ev.text +
    "}"
);

/**
 * The apps Home has a large place for: not one this TV cannot run, nor the store itself, which is
 * open already, unless there is no other.
 */
export function offered(state: StoreState | null): CatalogEntry[] {
  const all = listed(state);
  const fit = all.filter((e) => actionFor(state, e.id) !== "none");
  const others = fit.filter((e) => e.id !== SELF_ID);
  return others.length > 0 ? others : fit.length > 0 ? fit : all;
}

/**
 * The featured app: a reviewed app with art prepared for the store,
 * one not installed yet first; without any, the first reviewed app not installed, else the first
 * reviewed app, else the first entry. An icon alone is never shown first while such art exists.
 */
export function featured(state: StoreState): CatalogEntry | null {
  const all = offered(state);
  const trusted = all.filter((e) => e.badge !== "community");
  const fresh = trusted.filter((e) => !installedApp(state, e.id));
  const art = (e: CatalogEntry): boolean => !!e.art?.hero;
  const pick = [fresh.filter(art), trusted.filter(art), fresh, trusted, all].filter(
    (list) => list.length > 0
  );
  return pick.length > 0 ? pick[0][0] : null;
}

/**
 * The app Home showed first when it opened (`held`), while the TV can still have it: an install
 * from Home does not move it out of its place. A new featured app comes the next time Home opens.
 */
export function heldFeatured(state: StoreState, held: string): CatalogEntry | null {
  const kept = held ? listed(state).find((e) => e.id === held) : undefined;
  return kept && actionFor(state, held) !== "none" ? kept : featured(state);
}

/** The name and the summary, with what an app's page says between them (who made it). */
export function Words(props: {
  entry: CatalogEntry;
  /** They fade out while the focus moves on. */
  out?: boolean;
  /** One line in the place of the summary, which keeps its room: nothing above it moves. */
  line?: string | null;
  children?: ComponentChildren;
}): VNode {
  const e = props.entry;
  // (the summary comes back after a line stood in its place)
  const had = useRef(false);
  if (props.line) had.current = true;
  return (
    <div class={"hm-tx" + (props.out ? " out" : "")} data-app={e.id}>
      <h2 class={"os-clamp" + (e.name.length > LONG_NAME ? " l" : "")} data-trunc="1">
        <bdi>{e.name}</bdi>
      </h2>
      {props.children}
      <p class={"os-clamp" + (props.line ? " ln" : had.current ? " bk" : "")} data-trunc="1">
        <bdi dir={directionOf(textsOf(e).summary)}>{textsOf(e).summary}</bdi>
        {props.line ? <span class="hm-ln">{props.line}</span> : null}
      </p>
    </div>
  );
}

/** A part of the status line: a sign and its words; `w` in the attention colour, `ok` in white. */
export interface StatusPart {
  icon?: IconName;
  tone?: "w" | "ok";
  text: string;
}

/** The status line; a part that does not fit gives way at its end. */
export function Status(props: { parts: StatusPart[]; out?: boolean }): VNode {
  const last = props.parts.length - 1;
  return (
    <div class={"hm-st" + (props.out ? " out" : "")}>
      {props.parts.map((p, i) => [
        i > 0 ? <i key={"s" + String(i)} class="os-sep" /> : null,
        <span
          key={String(i)}
          class={[p.tone ?? "", i === last ? "x" : ""].join(" ").trim()}
          data-trunc={i === last ? "1" : undefined}
        >
          {p.icon ? <Icon name={p.icon} size={26} /> : null}
          <bdi>{p.text}</bdi>
        </span>
      ])}
    </div>
  );
}

/** How the app was checked. */
export function checkedPart(e: CatalogEntry): StatusPart {
  if (isPreview(e)) return { icon: "warn", tone: "w", text: t("preview.not") };
  if (e.badge === "verified") return { icon: "shieldok", tone: "ok", text: t("common.verified") };
  return e.badge === "reviewed"
    ? { icon: "shield", text: t("common.reviewed") }
    : { text: t("common.community") };
}

/** What is true of the app now: why it cannot be had, that it is there, or how it was checked. */
function heroStatus(
  state: StoreState,
  entry: CatalogEntry,
  refused: boolean,
  failed: Failure | undefined
): StatusPart {
  const warn = (text: string): StatusPart => ({ icon: "warn", tone: "w", text: text });
  const installed = installedApp(state, entry.id);
  const needs = installed ? null : refusedText(entry);
  if (needs !== null) return warn(needs);
  if (refused) return warn(t("tv.not"));
  if (failed) return warn(failTitle(failed, installed !== null));
  return installed?.status === "installed"
    ? { icon: "check", tone: "ok", text: t("common.installed") }
    : checkedPart(entry);
}

/** Installs or updates it. An app that asks first does so from its page, after the question. */
function getApp(
  props: { entry: CatalogEntry; state: StoreState; store: StoreView },
  action: Action,
  failed: boolean
): void {
  const { entry, state, store } = props;
  const update = action === "update";
  if (update ? installedApp(state, entry.id)?.otherKey : asksFirst(entry)) {
    router.push("app", { id: entry.id, ask: "1" });
    return;
  }
  if (!store.api) return;
  if (failed) store.dismiss(entry.id);
  void (update ? store.api.update(entry.id) : store.api.install(entry.id));
}

/** Open beside Update, as on the app's own page. (The store itself is open.) */
const openToo = (entry: CatalogEntry, action: Action, api: Api | null): VNode | null =>
  action === "update" && entry.id !== SELF_ID ? (
    <Button
      key="open"
      id="home-open"
      group="home-actions"
      kind="secondary"
      label={t("common.open")}
      onSelect={() => void api?.open(entry.id)}
    />
  ) : null;

export function Hero(props: {
  entry: CatalogEntry;
  state: StoreState;
  store: StoreView;
  /** The words are out while the focus moves along the shelf. */
  out?: boolean;
  /** Which showing of Home this is: what changed since the last one is there at once. */
  visit?: number;
}): VNode {
  const entry = props.entry;
  const action = actionFor(props.state, entry.id);
  const api = props.store.api;
  const job = jobOf(props.store, entry.id);
  // its install or update failed: as on the app page, the button tries again and the status says so
  const failure = props.store.failed?.[entry.id];
  const failed = (action === "install" || action === "update") && notInstalled(failure);
  const seen = entry.id + "|" + String(props.visit);
  const landed = useLanded(seen, action === "busy", installedApp(props.state, entry.id));
  const busy = action === "busy" || landed;
  const control = useJobControl(entry.id, job, api?.cancel);
  const ms = usePace(jobShare(job));
  // the TV takes no installs: no button that must fail, but the way to the step that ends that
  const refused = !busy && refusal(props.state) !== null;
  const none = action === "none";
  const toStep = refused && action !== "open" && !none;
  const allow = (): void => {
    router.push("tv");
  };
  const primary = (): void => {
    if (api && action === "open" && !landed) void api.open(entry.id);
    else if (busy) control.press();
    else getApp(props, action, failed);
  };
  const label = busy
    ? control.label
    : t(toStep ? "tv.allow" : failed ? "start.retry" : "common." + action);
  const fromPhone =
    busy && props.state.queue.some((j) => j.entryId === entry.id && j.reason === "phone");
  const state = heroStatus(props.state, entry, refused, failed ? failure : undefined);
  return (
    <div class="hm-hero">
      <At x={ev.safe.x} y={0} w={1100} h={LINES.words}>
        <Words entry={entry} out={props.out} />
      </At>
      <At x={ev.safe.x} y={LINES.buttons} w={1200}>
        <Moves
          class="os-acts"
          drawn={[String(busy), label, control.stop ? "stop" : "", String(refused), action].join(
            "|"
          )}
          of={String(props.visit)}
        >
          {busy ? (
            <JobLine key="line" job={job} asks={control.stop !== null} ms={ms} landed={landed} />
          ) : null}
          {none ? null : (
            <Button
              key="go"
              id="home-primary"
              group="home-actions"
              initial
              label={label}
              onSelect={toStep ? allow : primary}
            />
          )}
          {landed ? null : openToo(entry, action, api)}
          <Button
            key="more"
            id="home-details"
            group="home-actions"
            initial={none}
            kind="secondary"
            label={control.stop ? t("app.stop") : t("common.details")}
            onSelect={
              control.stop ??
              (() => {
                router.push("app", { id: entry.id });
              })
            }
          />
          {refused && action === "open" ? (
            <Button
              key="tv"
              id="home-tv"
              group="home-actions"
              kind="secondary"
              label={t("tv.allow")}
              onSelect={allow}
            />
          ) : null}
          <Spoken text={busy ? stepWords(job) : ""} />
        </Moves>
      </At>
      <At x={ev.safe.x} y={LINES.status} w={1300}>
        <Moves class="" drawn={String(fromPhone) + state.text} of={seen}>
          <Status
            parts={
              fromPhone
                ? [{ icon: "phone", text: t("box.fromPhone") }]
                : [state, { text: t("common." + entry.category) }]
            }
            out={props.out}
          />
        </Moves>
      </At>
    </div>
  );
}
