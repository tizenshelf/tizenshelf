// SPDX-License-Identifier: GPL-3.0-only
// Search: a keyboard for the remote over the apps it finds.
import { h, type VNode } from "preact";
import { registerScreen, type Params } from "../router";
import { SearchView } from "../search-view";
import { useStore } from "../state";

function Search(props: { params: Params }): VNode | null {
  const store = useStore();
  if (!store.state) return null;
  const { q, at, by } = props.params;
  return <SearchView state={store.state} start={{ query: q, at: at, phone: by === "phone" }} />;
}

registerScreen({
  name: "search",
  parent: "home",
  rail: "search",
  room: true,
  still: true,
  render: function (params) {
    return <Search params={params} />;
  }
});
