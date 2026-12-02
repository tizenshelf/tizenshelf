// Home: the featured app, the status strip and the Verified picks row (round 3, direction A).
// Written for TizenShelf (GPL-3.0).

import { h, type VNode } from "preact";
import { Hero, featured } from "../home-hero";
import { StatusStrip } from "../home-strip";
import { picksOf, VerifiedRow } from "../home-tiles";
import { CommunityCard } from "../community";
import { communityOf, entries } from "../entry-info";
import { registerScreen, router } from "../router";
import { sharedStore, useStore } from "../state";
import { addStrings, t } from "../i18n";
import { Button, Empty } from "../kit";
import { RunLine, useShown } from "../loading";
import { useState } from "preact/hooks";

addStrings({
  "home.emptyTitle": "No apps to show yet",
  "home.emptyLead":
    "TizenShelf has no catalog of apps yet. It downloads one when the TV is online: check the connection, then try again.",
  "home.refreshing": "Downloading the catalog…"
});

function Home(): VNode | null {
  const store = useStore(sharedStore());
  // Check again downloads the catalog: the line says so until it answers (a failure is the notice)
  const [refreshing, setRefreshing] = useState(false);
  const shown = useShown(refreshing);
  const state = store.state;
  if (!state) return null;
  const hero = featured(state);
  if (!hero) {
    const status =
      shown === "shown" ? (
        <div class="os-ld os-empty-st">
          <RunLine width={120} />
          <span>{t("home.refreshing")}</span>
        </div>
      ) : null;
    return (
      <Empty title={t("home.emptyTitle")} lead={t("home.emptyLead")} status={status}>
        <Button
          id="home-retry"
          group="home-actions"
          initial
          icon="refresh"
          label={t("settings.health.again")}
          onSelect={() => {
            const api = store.api;
            if (!api || refreshing) return;
            setRefreshing(true);
            const done = (): void => {
              setRefreshing(false);
            };
            api.refreshCatalog().then(done, done);
          }}
        />
        <Button
          id="home-health"
          group="home-actions"
          kind="secondary"
          label={t("settings.health")}
          onSelect={() => {
            router.go("settings", { pane: "health" });
          }}
        />
      </Empty>
    );
  }
  const community = communityOf(state).length;
  const picks = picksOf(entries(state));
  return (
    <div>
      <Hero entry={hero} state={state} store={store} />
      <StatusStrip state={state} jobs={store.jobs} y={618} />
      <VerifiedRow entries={picks.entries} tier={picks.tier} y={734} narrow={community > 0} />
      {community > 0 ? (
        <CommunityCard
          count={community}
          y={796}
          onOpen={() => {
            router.push("search", { line: "community" });
          }}
        />
      ) : null}
    </div>
  );
}

registerScreen({
  name: "home",
  rail: "home",
  render: function () {
    return <Home />;
  }
});
