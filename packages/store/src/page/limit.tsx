// SPDX-License-Identifier: GPL-3.0-only
// What the TV itself cannot do, said where it matters: a sign, what it is about, and what to do. Never
// in the look of a warning, and it takes no focus.

import { h, type VNode } from "preact";
import { tizenMajor } from "./address";
import { addCss } from "./css";
import { addStrings, t } from "./i18n";
import { Icon, type IconName } from "./icons";
import { ev, type as typeScale } from "./tokens";

addStrings({
  "limit.restart": "After the TV restarts",
  "limit.restartHow": "Open TizenShelf once, and automatic updates go on.",
  "limit.restartOpen": "Open TizenShelf once.",
  "limit.self": "Updates itself",
  "limit.selfHow": "Only while TizenShelf is open."
});

function Limit(props: { icon: IconName; head: string; text: string }): VNode {
  return (
    <div class="os-lim">
      <i>
        <Icon name={props.icon} size={32} />
      </i>
      <div>
        <b>{props.head}</b>
        <span>{props.text}</span>
      </div>
    </div>
  );
}

/**
 * Up to Tizen 6.5 an app cannot start the store's service: after a restart only the store does.
 * `short`: beside the choice "Automatic", which says the rest.
 */
export function RestartLimit(props: { short?: boolean }): VNode | null {
  const tizen = tizenMajor();
  if (tizen === 0 || tizen >= 7) return null;
  return (
    <Limit
      icon="power"
      head={t("limit.restart")}
      text={t(props.short ? "limit.restartOpen" : "limit.restartHow")}
    />
  );
}

export const SelfLimit = (): VNode => (
  <Limit icon="refresh" head={t("limit.self")} text={t("limit.selfHow")} />
);

addCss(
  ".os-lim{display:flex;align-items:center;max-width:1100px;font-size:" +
    String(typeScale.secondary) +
    "px;line-height:1.4;color:" +
    ev.muted +
    "}" +
    // (a ring that shows from the couch)
    ".os-lim i{flex:none;display:flex;align-items:center;justify-content:center;width:72px;height:72px;margin-right:24px;border-radius:50%;box-shadow:inset 0 0 0 2px rgba(255,255,255,.3);color:" +
    ev.text +
    "}" +
    ".os-lim>div{min-width:0}" +
    ".os-lim b{display:block;font-weight:600;color:" +
    ev.text +
    "}"
);
