// SPDX-License-Identifier: GPL-3.0-only
// The app page body (Evening): icon and name, who made it, the summary and the actions; the fact
// ribbon; what it can access and how it got here; then screenshots and the app's own words. It is
// one page that scrolls under the top bar, over the app's art blurred into a backdrop.

import { h, type VNode } from "preact";
import { useEffect, useLayoutEffect, useState } from "preact/hooks";
import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import type { StoreState } from "./api";
import { CommunityConfirm, ReportView } from "./app-extra";
import { About, ChecksPanel, ReachPanel, Ribbon } from "./app-parts";
import { setBackdrop } from "./art";
import { Screenshots } from "./app-shots";
import { asCommunity } from "./community";
import { actionFor, installedApp, textsOf, versionOf } from "./entry-info";
import { addCss } from "./css";
import { flipArrive, flipLeave } from "./flip";
import { Focusable } from "./focusable";
import { addStrings, t } from "./i18n";
import { Icon } from "./icons";
import { AppIcon, At, Button } from "./kit";
import { router } from "./router";
import { ScrollArea } from "./scroll";
import type { StoreView } from "./state";
import { DoneNote, jobOf, stepLabel, useJustDone } from "./app-progress";
import { Problem, Withdrawn } from "./install-problem";
import { FRAME, ev } from "./tokens";

addStrings({
  "app.kind.wgt": "App, packed by its author",
  "app.kind.tizenbrew-app": "App for TizenBrew",
  "app.kind.tizenbrew-mods": "Mod for TizenBrew",
  "app.kind.tizenbrew-service": "Background service for TizenBrew"
});

/** The page scrolls inside the safe area: it starts there, the header 156 px down the frame. */
const PAGE_TOP = FRAME.safeY;

addCss(
  ".ap{padding:" +
    String(156 - PAGE_TOP) +
    "px " +
    String(ev.safe.x) +
    "px 24px}" +
    ".ap-hd{display:flex;align-items:flex-start}" +
    ".ap-hd>.os-appicon{flex:none;margin:4px 64px 0 0;box-shadow:" +
    ev.shadow.icon +
    "!important}" +
    "html[dir=rtl] .ap-hd>.os-appicon{margin:4px 0 0 64px}" +
    ".ap-tx{flex:1 1 auto;min-width:0;max-width:1100px}" +
    // two lines at most, by the stylesheet alone: no measuring while the page opens
    ".ap-tx h2{margin:0 0 12px;font-size:84px;font-weight:700;letter-spacing:-.03em;line-height:1.1;overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;word-wrap:break-word}" +
    ".ap-tx .dev{margin:0 0 22px;font-size:28px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:" +
    ev.muted +
    "}" +
    // two lines at most; the description under the panels has the rest
    ".ap-tx .tag{margin:0;font-size:32px;line-height:1.35;overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;color:" +
    ev.text2 +
    "}" +
    ".ap-tx .os-acts{margin-top:32px}" +
    // the one rarer action: a round "more" button after Install, as tvOS keeps its own
    ".ap-more{width:78px;min-width:0;padding:0}" +
    // the screenshots and the app's own words, under the panels, in the same voice
    ".ap .os-shots,.ap .os-about{margin-top:56px}" +
    ".ap .os-shots h4,.ap .os-about h4{font-size:28px;font-weight:700}" +
    ".ap .os-about dt{color:" +
    ev.muted +
    "}" +
    ".ap .os-about p{color:" +
    ev.text2 +
    "}"
);

export function AppParts(props: {
  entry: CatalogEntry;
  state: StoreState;
  store: StoreView;
  /** Draw the header first and the rest a frame later: opening the page then fits in a frame. */
  staged?: boolean;
}): VNode {
  const e = props.entry;
  const [rest, setRest] = useState(props.staged !== true);
  // the icon comes from the tile it was opened from, and goes back to it
  useLayoutEffect(() => {
    flipArrive(e.id, document.querySelector(".ap-hd .os-appicon"));
    return () => {
      flipLeave(e.id);
    };
  }, [e.id]);
  useEffect(() => {
    setRest(true);
  }, []);
  // "confirm" is the community warning before an install, "report" the QR of the report form.
  const [view, setView] = useState<"main" | "confirm" | "report">("main");
  // the backdrop is the app's soft field (a screenshot is never blurred: they show whole, in the
  // strip), so the text over it stays legible
  const shots = props.state.screenshots?.[e.id] ?? [];
  useEffect(() => {
    setBackdrop(e, "soft");
  }, [e.id]);
  useEffect(() => {
    if (view === "main") return;
    return router.pushBack(() => {
      setView("main");
      return true;
    });
  }, [view]);
  const installed = installedApp(props.state, e.id);
  const action = actionFor(props.state, e.id);
  const job = jobOf(props.store, e.id);
  const busy = action === "busy";
  const justDone = useJustDone(busy, installed !== null);
  const api = props.store.api;
  // the TV refuses the store's connection: the first Install says why instead of failing; a
  // second one tries anyway (the check may be older than the TV's last restart)
  const [explain, setExplain] = useState(false);
  const failed = props.store.failed?.[e.id];
  const problem = busy ? undefined : (failed ?? (explain ? "SDB_UNREACHABLE" : undefined));
  const primary = (): void => {
    if (
      (action === "install" || action === "update") &&
      props.state.health?.tv === false &&
      !explain
    ) {
      setExplain(true);
      return;
    }
    // The service opens it (a DevTools site mod through its own service, in one launch).
    if (api && action === "open") void api.open(e.id);
    else if (action === "busy") router.push("my-apps");
    else if (api && action === "install") {
      if (asCommunity(e)) setView("confirm");
      else void api.install(e.id);
    } else if (api && action === "update") void api.update(e.id);
  };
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
  return (
    <div>
      {justDone ? <DoneNote entry={e} /> : null}
      <At x={0} y={PAGE_TOP} w={1920}>
        {/* one page: Down past the panels scrolls it, and the top bar goes with it */}
        <ScrollArea max={ev.safe.bottom - PAGE_TOP} page>
          <div class="ap">
            <div class="ap-hd">
              <AppIcon id={e.id} name={e.name} size={264} />
              <div class="ap-tx">
                <h2 data-trunc="1">
                  <bdi>{e.name}</bdi>
                </h2>
                {/* who made it (when the catalog confirmed it: a community app's "author" is only
                  where it comes from, shown under Checks) and what it is */}
                <div class="dev" data-trunc="1">
                  {e.author.confirmed
                    ? [<bdi key="a">{e.author.name}</bdi>, <i key="s" class="os-sep" />]
                    : null}
                  {t("app.kind." + e.kind)}
                </div>
                <div class="tag" data-trunc="1">
                  <bdi>{textsOf(e).summary}</bdi>
                </div>
                <div class="os-acts">
                  <Button
                    id="app-primary"
                    group="app-actions"
                    initial
                    label={busy ? stepLabel(job) : t("common." + action)}
                    onSelect={primary}
                  />
                  <Focusable
                    id="app-report-btn"
                    group="app-actions"
                    class="os-btn ap-more"
                    onSelect={() => {
                      setView("report");
                    }}
                  >
                    <Icon name="dots" size={34} />
                  </Focusable>
                </div>
                {installed?.withdrawn ? (
                  <Withdrawn reason={installed.withdrawn} canUpdate={action === "update"} />
                ) : null}
                {problem ? (
                  <Problem code={problem}>
                    {failed ? (
                      <Button
                        id="app-problem-ok"
                        group="app-actions"
                        kind="secondary"
                        label={t("fail.dismiss")}
                        onSelect={() => {
                          props.store.dismiss(e.id);
                        }}
                      />
                    ) : null}
                  </Problem>
                ) : null}
              </div>
            </div>
            <Ribbon entry={e} version={installed?.version} />
            {rest
              ? [
                  <div key="p" class="ap-pans">
                    <ReachPanel entry={e} />
                    <ChecksPanel entry={e} installedAt={installed?.installedAt} />
                  </div>,
                  <Screenshots key="s" shas={shots} />,
                  <About key="a" entry={e} />
                ]
              : null}
          </div>
        </ScrollArea>
      </At>
    </div>
  );
}
