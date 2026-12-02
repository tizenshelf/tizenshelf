// The Home hero: featured app (meta line, name at 128 px, one line, Install and Details) and the
// media panel on the right (the app's icon on its colour until the catalog carries screenshots).
// Written for TizenShelf (GPL-3.0).

import { h, type VNode } from "preact";
import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import type { StoreState } from "./api";
import { actionFor, artColor, installedApp, textsOf } from "./entry-info";
import { addCss } from "./css";
import { addStrings, t } from "./i18n";
import { AppIcon, At, Button, FitText, MetaLine, Panel } from "./kit";
import { router } from "./router";
import { Ambient } from "./kit";
import { pictureUrl } from "./app-shots";
import { colX, colors, spanW, type as typeScale } from "./tokens";
import type { StoreView } from "./state";

addStrings({ "home.by": "by {author}" });

addCss(
  ".os-hero h2{margin:0;font-size:" +
    String(typeScale.hero) +
    "px;font-weight:900;letter-spacing:-.04em;line-height:1.3;text-shadow:0 6px 30px rgba(0,4,16,.55);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}" +
    // two lines at most (the app page has the rest), ending in an ellipsis
    ".os-hero p{margin:0;max-width:760px;overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;font-size:32px;line-height:1.35;color:" +
    colors.text2 +
    "}" +
    ".os-acts{display:flex}.os-acts>*+*{margin-left:22px}" +
    ".os-hero .os-acts{margin-top:30px}" +
    ".os-shot{display:flex;align-items:center;justify-content:center;overflow:hidden}"
);

/** The featured app: the first verified or reviewed app not installed yet, else the first entry. */
export function featured(state: StoreState): CatalogEntry | null {
  const all = state.catalog ? state.catalog.entries : [];
  const trusted = all.filter((e) => e.badge !== "community");
  const fresh = trusted.find((e) => !installedApp(state, e.id));
  if (fresh) return fresh;
  return trusted.length > 0 ? trusted[0] : all.length > 0 ? all[0] : null;
}

export function ArtPanel(props: {
  entry: CatalogEntry;
  x: number;
  y: number;
  w: number;
  h: number;
  /** A kept screenshot's hash: it fills the panel instead of the icon on the art colour. */
  shot?: string;
}): VNode {
  const rgb = artColor(props.entry);
  if (props.shot) {
    return (
      <Panel
        x={props.x}
        y={props.y}
        w={props.w}
        h={props.h}
        step={3}
        grid
        class="os-shot"
        style={{
          background: colors.raised + " url(" + pictureUrl(props.shot) + ") center/cover no-repeat"
        }}
      />
    );
  }
  return (
    <Panel
      x={props.x}
      y={props.y}
      w={props.w}
      h={props.h}
      step={3}
      grid
      class="os-shot"
      style={{
        background: "linear-gradient(155deg,rgba(" + rgb + ",.55)," + colors.raised + " 75%)",
        overflow: "hidden"
      }}
    >
      <AppIcon id={props.entry.id} name={props.entry.name} size={Math.round(props.h * 0.5)} />
    </Panel>
  );
}

export function Hero(props: { entry: CatalogEntry; state: StoreState; store: StoreView }): VNode {
  const entry = props.entry;
  const action = actionFor(props.state, entry.id);
  const api = props.store.api;
  const primary = (): void => {
    if (api && action === "open") void api.open(entry.id);
    else if (action === "busy") router.push("my-apps");
    else if (api && action === "install") void api.install(entry.id);
    else if (api && action === "update") void api.update(entry.id);
  };
  return (
    <div class="os-hero">
      <Ambient color={artColor(entry)} variant="home" />
      <ArtPanel
        entry={entry}
        x={colX(6)}
        y={84}
        w={spanW(6)}
        h={454}
        shot={props.state.screenshots?.[entry.id]?.[0]}
      />
      <At x={colX(0)} y={150} w={spanW(6)} grid class="os-hero">
        <MetaLine
          category={entry.category}
          badge={entry.badge}
          items={[t("home.by", { author: entry.author.name })]}
        />
        <FitText tag="h2" text={entry.name} min={0.6} lines={1} />
        <p data-trunc="1">
          <bdi>{textsOf(entry).summary}</bdi>
        </p>
        <div class="os-acts">
          <Button
            id="home-primary"
            group="home-actions"
            initial
            icon={action === "open" ? "play" : action === "busy" ? "apps" : "down"}
            label={t(action === "busy" ? "common.seeProgress" : "common." + action)}
            onSelect={primary}
          />
          <Button
            id="home-details"
            group="home-actions"
            kind="secondary"
            label={t("common.details")}
            onSelect={() => {
              router.push("app", { id: entry.id });
            }}
          />
        </div>
      </At>
    </div>
  );
}
