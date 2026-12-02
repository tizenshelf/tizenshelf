// The app page body, placed on the grid like round 3's frame.
// Written for TizenShelf (GPL-3.0).

import { h, type VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import type { StoreState } from "./api";
import { CommunityConfirm, ReportView } from "./app-extra";
import { About, AccessList, Facts, RouteLine } from "./app-parts";
import { Screenshots } from "./app-shots";
import { asCommunity } from "./community";
import { actionFor, artColor, installedApp, sourceOf, textsOf, versionOf } from "./entry-info";
import { addCss } from "./css";
import { ArtPanel } from "./home-hero";
import { addStrings, t } from "./i18n";
import { Ambient, AppIcon, At, Button, FitText, MetaLine } from "./kit";
import { router } from "./router";
import { ScrollArea } from "./scroll";
import type { StoreView } from "./state";
import { FRAME, colX, colors, hang, spanW } from "./tokens";

addStrings({
  "app.by": "by {author}",
  "app.kind.wgt": "App, packed by its author",
  "app.kind.tizenbrew-app": "App for TizenBrew",
  "app.kind.tizenbrew-mods": "Mod for TizenBrew",
  "app.kind.tizenbrew-service": "Background service for TizenBrew"
});

addCss(
  ".os-idn{display:flex;align-items:center}" +
    ".os-idn .os-appicon{flex:none}.os-idn>div{min-width:0}" +
    ".os-idn>*+*{margin-left:40px}" +
    ".os-idn h2{margin:0 0 4px;font-size:104px;font-weight:900;letter-spacing:-.04em;line-height:1.15;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}" +
    ".os-idn .by{font-size:26px;line-height:1.35;color:" +
    colors.muted +
    "}" +
    ".os-idn .by>div{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}" +
    // three lines at most; a longer summary ends in an ellipsis
    ".os-desc{margin:0;font-size:31px;line-height:1.4;color:" +
    colors.text2 +
    ";overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3}" +
    // the column keeps the approved frame's rows (meta at y 318, buttons at 530, facts at 650,
    // route at 830) while content is of normal length
    ".os-app-meta{margin-top:38px}" +
    ".os-desc{margin-top:20px;min-height:130px}" +
    ".os-idn~.os-acts{margin-top:28px}" +
    ".os-idn~.os-facts{margin:44px -28px 0}" +
    ".os-idn~.os-route{margin-top:19px}"
);

export function AppParts(props: {
  entry: CatalogEntry;
  state: StoreState;
  store: StoreView;
}): VNode {
  const e = props.entry;
  // "confirm" is the community warning before an install, "report" the QR of the report form.
  const [view, setView] = useState<"main" | "confirm" | "report">("main");
  // the screenshot the media panel shows: the focused one in the strip, the first until then
  const [shown, setShown] = useState(0);
  const shots = props.state.screenshots?.[e.id] ?? [];
  useEffect(() => {
    if (view === "main") return;
    return router.pushBack(() => {
      setView("main");
      return true;
    });
  }, [view]);
  const installed = installedApp(props.state, e.id);
  const action = actionFor(props.state, e.id);
  const api = props.store.api;
  const primary = (): void => {
    // The service opens it (a DevTools site mod through its own service, in one launch).
    if (api && action === "open") void api.open(e.id);
    else if (action === "busy") router.push("my-apps");
    else if (api && action === "install") {
      if (asCommunity(e)) setView("confirm");
      else void api.install(e.id);
    } else if (api && action === "update") void api.update(e.id);
  };
  const src = sourceOf(e);
  if (view === "confirm") {
    return (
      <CommunityConfirm
        entry={e}
        onCancel={() => {
          setView("main");
        }}
        onInstall={() => {
          setView("main");
          if (api) void api.install(e.id);
        }}
      />
    );
  }
  if (view === "report") {
    return (
      <ReportView
        entry={e}
        version={installed ? installed.version : versionOf(e)}
        onClose={() => {
          setView("main");
        }}
      />
    );
  }
  const left = colX(0);
  const right = colX(7);
  const acc = hang(right, spanW(5), 28);
  return (
    <div>
      <Ambient color={artColor(e)} variant="app" />
      {/* the left column flows; when a long name, summary or route makes it taller than the
          screen, Down scrolls it before focus moves on */}
      <At x={left} y={96} w={spanW(6)} grid>
        <ScrollArea max={FRAME.h - FRAME.safeY - 96} bleed={40}>
          <div class="os-idn">
            <AppIcon id={e.id} name={e.name} size={184} />
            <div>
              <FitText tag="h2" text={e.name} min={0.55} lines={2} />
              {/* one line each; the route line below has the source in full */}
              <div class="by" data-trunc="1">
                <div>{t("app.by", { author: e.author.name })}</div>
                <div>{src.place}</div>
              </div>
            </div>
          </div>
          <div class="os-app-meta">
            <MetaLine category={e.category} badge={e.badge} items={[t("app.kind." + e.kind)]} />
          </div>
          <div class="os-desc" data-trunc="1">
            <bdi>{textsOf(e).summary}</bdi>
          </div>
          <div class="os-acts">
            <Button
              id="app-primary"
              group="app-actions"
              initial
              icon={action === "open" ? "play" : action === "busy" ? "apps" : "down"}
              label={t(action === "busy" ? "common.seeProgress" : "common." + action)}
              onSelect={primary}
            />
            <Button
              id="app-report-btn"
              group="app-actions"
              kind="secondary"
              label={t("app.report")}
              onSelect={() => {
                setView("report");
              }}
            />
          </div>
          <Facts entry={e} />
          <RouteLine entry={e} installedAt={installed?.installedAt} />
          <Screenshots shas={shots} onShow={setShown} />
          <About entry={e} />
        </ScrollArea>
      </At>
      <ArtPanel entry={e} x={right} y={96} w={spanW(5)} h={376.5} shot={shots[shown] ?? shots[0]} />
      <AccessList entry={e} x={acc.x} y={528} w={acc.w} max={FRAME.h - FRAME.safeY - 528} />
    </div>
  );
}
