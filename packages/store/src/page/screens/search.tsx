// SPDX-License-Identifier: GPL-3.0-only
// Search: the remote's keyboard and the phone's code beside every app the query leaves.
import { h, type VNode } from "preact";
import { registerScreen, type Params } from "../router";
import { phoneOf, SearchView } from "../search-view";
import { useStore } from "../state";

function Search(props: { params: Params }): VNode | null {
  const store = useStore();
  if (!store.state) return null;
  const { q, filter, at } = props.params;
  return (
    <SearchView
      state={store.state}
      phone={phoneOf(store.state)}
      start={{ query: q, filter: filter, at: at }}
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
