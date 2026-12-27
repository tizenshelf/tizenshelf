// SPDX-License-Identifier: GPL-3.0-only
// App page (Evening): identity, summary, actions, the fact ribbon, access and checks, screenshots,
// the app's own words (app-view.tsx).

import { h, type VNode } from "preact";
import { AppParts } from "../app-view";
import { registerScreen, router, screenFor, type Params } from "../router";
import { addStrings, t } from "../i18n";
import { Button, Empty } from "../kit";
import { sharedStore, useStore } from "../state";
import { entryById } from "../entry-info";
import { setRoom } from "../room";
import { useLayoutEffect } from "preact/hooks";

addStrings({
  "app.goneTitle": "This app is no longer listed",
  "app.goneLead":
    "The catalog does not have it any more. If it is installed, it keeps working and stays in My apps."
});

function AppPage(props: { params: Params }): VNode | null {
  const store = useStore(sharedStore());
  const entry = entryById(store.state, props.params.id);
  useLayoutEffect(() => {
    if (!entry) setRoom({ picture: null });
  }, [entry === null]);
  if (!store.state) return null;
  if (!entry) {
    return (
      <Empty title={t("app.goneTitle")} lead={t("app.goneLead")}>
        <Button
          id="app-gone-home"
          initial
          label={t("rail.home")}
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
  return (
    <AppParts
      entry={entry}
      state={store.state}
      store={store}
      staged
      ask={props.params.ask === "1"}
    />
  );
}

registerScreen({
  name: "app",
  parent: "home",
  rail: "home",
  room: true,
  still: true,
  render: function (params) {
    // an app that waits, or comes from a computer, has its page in Testing
    const tried = /^(try_\d+$|try_tv-|dev-)/.test(params.id) ? screenFor("testing") : null;
    return tried ? tried.render(params) : <AppPage params={params} />;
  }
});
