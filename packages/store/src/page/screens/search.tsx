// SPDX-License-Identifier: GPL-3.0-only
// Search: phone QR and code, the remote’s keyboard, and browse by category.
import { h, type VNode } from "preact";
import { registerScreen, type Params } from "../router";
import { phoneOf, SearchView } from "../search-view";
import { useStore } from "../state";

// A dev build is any page opened with ?dev (there is no build flag for it).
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
