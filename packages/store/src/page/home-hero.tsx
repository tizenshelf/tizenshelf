// SPDX-License-Identifier: GPL-3.0-only
// The Home hero: the shown app's name, its one-line summary and a meta line (category, how it was
// checked, author) over its key art (the backdrop), with Install (or Open, Update, See progress)
// and Details under it. The shown app follows focus along the shelf; its words fade out while
// focus moves and back in once it rests.

import { h, type VNode } from "preact";
import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import type { StoreState } from "./api";
import { actionFor, asksFirst, installedApp, isPreview, listed, textsOf } from "./entry-info";
import { addCss } from "./css";
import { t } from "./i18n";
import { Icon } from "./icons";
import { AppIcon, At, Button, Spoken } from "./kit";
import { notInstalled } from "./install-problem";
import { router } from "./router";
import { ev, move } from "./tokens";
import type { StoreView } from "./state";
import { JobBar, jobOf, stepLabel, stepWords } from "./app-progress";

/** Names longer than this many characters are set smaller (96 px fits about 17 in 1000 px). */
const LONG_NAME = 16;
/** The same beside the icon, in the 872 px left of it. */
const LONG_NAME_ICON = 13;

/** Where the hero's words end and its buttons start. */
const HERO = { textBottom: 446, buttons: 474 };

addCss(
  ".hm-tx{will-change:opacity;transition:" +
    move("opacity", ev.ms.text, ev.fadeEase) +
    "}" +
    ".hm-tx.out{opacity:0}" +
    // two lines at most, growing upwards; a long name is set smaller. The stylesheet alone decides:
    // nothing is measured while focus moves along the shelf
    // with key art the icon stands beside the name (without, the art is the icon)
    ".hm-ttl{display:flex;align-items:center;margin:0 0 18px}" +
    ".hm-ttl>.os-appicon{flex:none;margin-right:32px}" +
    ".hm-tx .hm-ttl>h2{flex:1;min-width:0;margin:0}" +
    // (set tight: at the largest text size the name still starts clear under the top bar)
    ".hm-tx h2{margin:0 0 12px;font-size:96px;letter-spacing:-.035em;line-height:1.04;-webkit-line-clamp:2;word-wrap:break-word}" +
    // a long name takes two lines: set smaller, with one line of summary under it, so the words
    // stay under the top bar at the largest text size too
    ".hm-tx h2.l{font-size:68px}" +
    ".hm-tx h2.l+p{-webkit-line-clamp:1}" +
    // two lines at most (the app page has the rest), ending in an ellipsis
    ".hm-tx p{margin:0 0 12px;max-width:30em;-webkit-line-clamp:2;color:" +
    ev.text2 +
    "}" +
    ".os-acts{display:flex}.os-acts>*+*{margin-left:22px}" +
    // while it installs the words change with the percent: a width that holds them
    ".os-acts>.hm-busy{min-width:440px}" +
    // (room for a lifted button: 12 px clear of the next one, as on the app page)
    ".ev .os-acts>*+*{margin-left:28px}" +
    // the meta line: words with small dots between them, no badges
    // (brighter than other muted words: it stands on the app's wash, not on the dark ground)
    ".hm-meta{display:flex;align-items:center;font-size:24px;font-weight:600;white-space:nowrap;color:" +
    ev.meta +
    "}" +
    ".hm-meta>span{display:flex;align-items:center;flex:none}" +
    ".hm-meta>.x{display:block;flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis}" +
    ".hm-meta svg{margin-right:8px}" +
    // a job for the app failed: the app page's title of it, in the attention colour
    ".hm-fail{display:flex;align-items:center;margin-top:16px;font-size:24px;font-weight:600;color:" +
    ev.attention +
    "}" +
    ".hm-fail svg{flex:none;margin-right:10px}" +
    ".hm-meta i{flex:none;width:5px;height:5px;margin:0 14px;border-radius:50%;background:" +
    ev.meta +
    "}" +
    ".hm-meta .ok{color:" +
    ev.passed +
    "}"
);

/**
 * The featured app: a reviewed app with art prepared for the store,
 * one not installed yet first; without any, the first reviewed app not installed, else the first
 * reviewed app, else the first entry. An icon alone is never shown first while such art exists.
 */
export function featured(state: StoreState): CatalogEntry | null {
  const all = listed(state);
  const trusted = all.filter((e) => e.badge !== "community");
  const fresh = trusted.filter((e) => !installedApp(state, e.id));
  const art = (e: CatalogEntry): boolean => !!e.art?.hero;
  const pick = [fresh.filter(art), trusted.filter(art), fresh, trusted, all].filter(
    (list) => list.length > 0
  );
  return pick.length > 0 ? pick[0][0] : null;
}

/**
 * The app Home showed first when it opened (`held`), while the catalog still has it: an install
 * from Home does not move it out of its place. A new featured app comes the next time Home opens.
 */
export function heldFeatured(state: StoreState, held: string): CatalogEntry | null {
  const kept = held ? listed(state).find((e) => e.id === held) : undefined;
  return kept ?? featured(state);
}

/** "Video · Reviewed · reisxd": what it is, how it was checked, who made it. */
export function MetaWords(props: { entry: CatalogEntry; author?: boolean }): VNode {
  const e = props.entry;
  const checked = isPreview(e) ? (
    <span class="w">
      <Icon name="warn" size={26} />
      {t("preview.not")}
    </span>
  ) : e.badge === "verified" ? (
    <span class="ok">
      <Icon name="shieldok" size={26} />
      {t("common.verified")}
    </span>
  ) : e.badge === "reviewed" ? (
    <span>
      <Icon name="shield" size={26} />
      {t("common.reviewed")}
    </span>
  ) : (
    <span>{t("common.community")}</span>
  );
  return (
    <div class="hm-meta">
      <span>{t("common." + e.category)}</span>
      <i />
      {checked}
      {props.author === false || !e.author.confirmed
        ? null
        : [
            <i key="d" />,
            // the author gives way first: an ellipsis (the app page has it in full)
            <span key="a" class="x" data-trunc="1">
              <bdi>{e.author.name}</bdi>
            </span>
          ]}
    </div>
  );
}

export function Hero(props: {
  entry: CatalogEntry;
  state: StoreState;
  store: StoreView;
  /** The words are fading out while focus moves along the shelf. */
  out?: boolean;
  /** The backdrop is the app's key art, not its icon: the icon stands beside the name. */
  art?: boolean;
}): VNode {
  const entry = props.entry;
  const action = actionFor(props.state, entry.id);
  const api = props.store.api;
  const job = jobOf(props.store, entry.id);
  // its install or update failed: as on the app page, the button tries again and a line says so
  const failed =
    (action === "install" || action === "update") && notInstalled(props.store.failed?.[entry.id]);
  const primary = (): void => {
    if (failed) props.store.dismiss(entry.id);
    if (api && action === "open") void api.open(entry.id);
    else if (action === "busy") {
      // (a second press of the same Install opens nothing)
      if (!job?.asked) router.push("my-apps");
    }
    // an app that asks first installs only from its page, after the question
    else if (action === "install" && asksFirst(entry))
      router.push("app", { id: entry.id, ask: "1" });
    else if (action === "update" && installedApp(props.state, entry.id)?.otherKey)
      router.push("app", { id: entry.id, ask: "1" });
    else if (api && action === "install") void api.install(entry.id);
    else if (api && action === "update") void api.update(entry.id);
  };
  const title = (
    <h2
      class={
        "os-clamp" + (entry.name.length > (props.art ? LONG_NAME_ICON : LONG_NAME) ? " l" : "")
      }
      data-trunc="1"
    >
      <bdi>{entry.name}</bdi>
    </h2>
  );
  return (
    <div class="hm-hero">
      {/* the words grow upwards from just above the buttons, so a long name never meets them */}
      <At
        x={ev.safe.x}
        y={0}
        w={1000}
        class={"hm-tx" + (props.out ? " out" : "")}
        style={{ top: "auto", bottom: 1080 - HERO.textBottom }}
      >
        {props.art ? (
          <div class="hm-ttl">
            <AppIcon id={entry.id} name={entry.name} size={96} />
            {title}
          </div>
        ) : (
          title
        )}
        <p class="os-clamp" data-trunc="1">
          <bdi>{textsOf(entry).summary}</bdi>
        </p>
        <MetaWords entry={entry} />
        {failed ? (
          <div class="hm-fail">
            <Icon name="warn" size={28} />
            <span>{t("fail.title")}</span>
          </div>
        ) : null}
      </At>
      <At x={ev.safe.x} y={HERO.buttons} w={1728} class="os-acts">
        <Button
          id="home-primary"
          group="home-actions"
          initial
          class={action === "busy" ? " hm-busy" : ""}
          label={
            action === "busy" ? stepLabel(job) : failed ? t("start.retry") : t("common." + action)
          }
          onSelect={primary}
        >
          {action === "busy" ? <JobBar job={job} /> : null}
        </Button>
        <Spoken text={action === "busy" ? stepWords(job) : ""} />
        <Button
          id="home-details"
          group="home-actions"
          kind="secondary"
          label={t("common.details")}
          onSelect={() => {
            router.push("app", { id: entry.id });
          }}
        />
      </At>
    </div>
  );
}
