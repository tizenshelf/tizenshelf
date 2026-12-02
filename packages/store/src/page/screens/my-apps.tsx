// My apps: the board of installed apps with live progress, update rules and Undo update.
// Written for TizenShelf (GPL-3.0).
import { h, type VNode } from "preact";
import { Board } from "../board-view";
import { registerScreen } from "../router";
import { useStore } from "../state";

function MyApps(): VNode | null {
  const store = useStore();
  if (!store.state) return null;
  return <Board state={store.state} jobs={store.jobs} api={store.api} />;
}

registerScreen({
  name: "my-apps",
  parent: "home",
  rail: "my-apps",
  render: function () {
    return <MyApps />;
  }
});
