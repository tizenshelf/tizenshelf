// App page: identity, description, actions, facts, the route line, media, access list (round 3).
// Written for TizenShelf (GPL-3.0).

import { h, type VNode } from "preact";
import { AppParts } from "../app-view";
import { registerScreen, router, type Params } from "../router";
import { addStrings, t } from "../i18n";
import { Button, Empty } from "../kit";
import { sharedStore, useStore } from "../state";
import { entryById } from "../entry-info";

addStrings({
  "app.goneTitle": "This app is no longer listed",
  "app.goneLead":
    "The catalog does not have it any more. If it is installed, it keeps working and stays in My apps."
});

function AppPage(props: { params: Params }): VNode | null {
  const store = useStore(sharedStore());
  const entry = entryById(store.state, props.params.id);
  if (!store.state) return null;
  if (!entry) {
    return (
      <Empty title={t("app.goneTitle")} lead={t("app.goneLead")}>
        <Button
          id="app-gone-home"
          initial
          label={t("firstrun.home")}
          onSelect={() => {
            router.go("home");
          }}
        />
        <Button
          id="app-gone-mine"
          kind="secondary"
          label={t("rail.myApps")}
          onSelect={() => {
            router.go("my-apps");
          }}
        />
      </Empty>
    );
  }
  return <AppParts entry={entry} state={store.state} store={store} />;
}

registerScreen({
  name: "app",
  parent: "home",
  rail: "home",
  render: function (params) {
    return <AppPage params={params} />;
  }
});
