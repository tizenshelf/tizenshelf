// SPDX-License-Identifier: GPL-3.0-only
// My apps: the installed apps, what each is doing or waiting for, and their actions (board-view.tsx).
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
