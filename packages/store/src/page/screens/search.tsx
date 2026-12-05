// SPDX-License-Identifier: GPL-3.0-only
// Search: phone QR and code, the remote’s keyboard, and browse by category.
import { h, type VNode } from "preact";
import { registerScreen, type Params } from "../router";
import { phoneOf, SearchView } from "../search-view";
import { useStore } from "../state";

// ponytail: a dev build is any page opened with ?dev; swap for a build flag when Plan 5 ships.
const dev = typeof location !== "undefined" && /[?&]dev(&|$)/.test(location.search);

function Search(props: { params: Params }): VNode | null {
  const store = useStore();
  if (!store.state) return null;
  const { line, q } = props.params;
  return (
    <SearchView
      state={store.state}
      phone={phoneOf(store.state)}
      dev={dev}
      start={line || q ? { line: line, query: q } : undefined}
    />
  );
}

registerScreen({
  name: "search",
  parent: "home",
  rail: "search",
  render: function (params) {
    return <Search params={params} />;
  }
});
