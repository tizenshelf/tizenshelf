// SPDX-License-Identifier: GPL-3.0-only
// Search: a keyboard for the remote over the apps it finds. With Testing on it finds the apps there
// too, after the store's own; opened from Testing ("find") it finds nothing else.
import { h, type VNode } from "preact";
import { useMemo } from "preact/hooks";
import { registerScreen, type Params } from "../router";
import { SearchView } from "../search-view";
import { useStore, type StoreView } from "../state";
import type { StoreState } from "../state-types";
import { useTesting } from "../testing-data";
import { searchable } from "../testing-model";

interface Props {
  params: Params;
  only?: boolean;
}
const startOf = ({ q, at, by }: Params) => ({ query: q, at: at, phone: by === "phone" });

function WithTesting(props: Props & { view: StoreView; state: StoreState }): VNode {
  const { lists } = useTesting(props.view);
  // (the same list for as long as the answer is: the view works its row out again for a new one)
  const tests = useMemo(() => searchable(lists), [lists]);
  return (
    <SearchView state={props.state} start={startOf(props.params)} tests={tests} only={props.only} />
  );
}

function Search(props: Props): VNode | null {
  const view = useStore();
  if (!view.state) return null;
  return view.state.settings.testing ? (
    <WithTesting {...props} view={view} state={view.state} />
  ) : (
    <SearchView state={view.state} start={startOf(props.params)} />
  );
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
registerScreen({
  name: "find",
  parent: "testing",
  rail: "testing",
  room: true,
  still: true,
  render: function (params) {
    return <Search params={params} only />;
  }
});
