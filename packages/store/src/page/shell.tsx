// <Shell>: the rail plus the routed screen, or the animated "Starting TizenShelf..." splash while the
// service is not answering or has no data to show yet (splash.tsx; never a blank or empty screen,
// never a reload).
// Screens are looked up in the registry (router.ts); a screen is rendered with the route's params
// and sits in the content area (x 184..1824 on the grid; the Shell does not wrap it).
// Written for TizenShelf (GPL-3.0).

import { h, type VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { focus } from "./focus";
import { addCss } from "./css";
import { applyLanguage, stringsPending, t } from "./i18n";
import { Icon } from "./icons";
import { colors, radius } from "./tokens";
import { At, Button } from "./kit";
import { Mark } from "./mark";
import { Rail } from "./rail";
import { router, screenFor } from "./router";
import { Splash } from "./splash";
import { sharedStore, useStore, type Store } from "./state";

addCss(
  ".os-notice{display:flex;align-items:center;padding:0 28px;border-radius:" +
    String(radius.m) +
    "px;background:" +
    colors.warnPlate +
    ";color:" +
    colors.warn +
    ";font-size:28px;font-weight:700}.os-notice svg{margin-right:16px}"
);

function Notice(props: { code: string }): VNode {
  const key = "notice." + props.code;
  const text = t(key) === key ? t("notice.failed") : t(key);
  return (
    <At x={184} y={984} w={1200} h={72} class="os-notice">
      <Icon name="warn" size={30} />
      {text}
    </At>
  );
}

/** A start that cannot finish: what happened, the one thing to do, and OK to look again. */
export type StartProblem = "impostor" | "port" | "silent";

export function StartScreen(props: { problem?: StartProblem; onRetry?: () => void }): VNode {
  const key = props.problem ? "start." + props.problem : "start";
  return (
    <At x={0} y={0} w={1920} h={1080} class="os-start">
      <Mark size={128} />
      <h1>{t(key + ".title")}</h1>
      <p>{t(key + ".body")}</p>
      {props.problem ? (
        <div class="os-acts">
          <Button
            id="start-retry"
            initial
            icon="refresh"
            label={t("start.retry")}
            onSelect={props.onRetry}
          />
        </div>
      ) : null}
    </At>
  );
}

export function Shell(props: { store?: Store }): VNode {
  const source = props.store ?? sharedStore();
  const store = useStore(source);
  // The saved language ("auto" = the TV's) applies before anything below renders.
  applyLanguage(store.state ? store.state.settings.language : "auto");
  const [route, setRoute] = useState(router.current());
  useEffect(() => {
    // Back lands on the item that was focused when the screen was left, not on its initial one.
    const saved: Record<string, string> = {};
    const keyOf = (r: { name: string; params: object }): string =>
      r.name + JSON.stringify(r.params);
    let last = router.current();
    return router.subscribe(() => {
      const here = focus.current();
      if (here) saved[keyOf(last)] = here;
      // A new screen starts with a clean focus map; its initial item takes focus.
      focus.clear();
      last = router.current();
      setRoute(last);
      const back = saved[keyOf(last)];
      // The screen's items register a frame after it draws: try until the item is there.
      let tries = 0;
      const restore = (): void => {
        if (back && !focus.set(back) && (tries += 1) < 20) setTimeout(restore, 25);
      };
      setTimeout(restore, 0);
    });
  }, []);
  const screen = screenFor(route.name);
  const updates = store.state
    ? store.state.apps.filter((app) => app.updateVersion !== null).length
    : 0;
  const phonePaired = Boolean(store.state?.phone?.paired);
  return (
    <div class="os-frame">
      {store.status === "impostor" || store.status === "port" || store.status === "silent" ? (
        <StartScreen
          problem={store.status}
          onRetry={() => {
            source.retry();
          }}
        />
      ) : store.status !== "ready" ||
        !store.state ||
        store.state.catalogLoading === true ||
        stringsPending() ? (
        // Never an empty frame: the splash stays until the first real data can render.
        <Splash />
      ) : (
        <div>
          {screen ? screen.render(route.params) : null}
          {store.notice ? <Notice code={store.notice} /> : null}
          <Rail selected={screen?.rail} updates={updates} phonePaired={phonePaired} />
        </div>
      )}
    </div>
  );
}
