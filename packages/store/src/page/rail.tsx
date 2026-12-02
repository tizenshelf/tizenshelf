// The 136 px icon rail: mark on top, Home / Search / My apps (update count) / Settings, phone status.
// Written for TizenShelf (GPL-3.0).

import { h, type VNode } from "preact";
import { Focusable } from "./focusable";
import { t } from "./i18n";
import { Icon, type IconName } from "./icons";
import { Mark } from "./mark";
import { router, type RailItem } from "./router";
import { At } from "./kit";

const ITEMS: { id: RailItem; icon: IconName; key: string }[] = [
  { id: "home", icon: "home", key: "rail.home" },
  { id: "search", icon: "search", key: "rail.search" },
  { id: "my-apps", icon: "apps", key: "rail.myApps" },
  { id: "settings", icon: "gear", key: "rail.settings" }
];

export function Rail(props: {
  selected?: RailItem;
  updates: number;
  phonePaired?: boolean;
}): VNode {
  return (
    <At x={0} y={0} w={136} h={1080} class="os-rail">
      <At x={36} y={54}>
        <Mark size={64} />
      </At>
      {ITEMS.map((item, i) => (
        <At key={item.id} x={36} y={379 + i * 86}>
          <Focusable
            id={"rail-" + item.id}
            group="rail"
            remembered={props.selected === item.id}
            class={"os-rail-item" + (props.selected === item.id ? " on" : "")}
            onSelect={() => {
              router.go(item.id);
            }}
          >
            <span aria-label={t(item.key)} class="os-rail-ic">
              <Icon name={item.icon} size={30} />
            </span>
            {/* icons alone are a guess from the couch: the focused item says where it leads */}
            <span class="os-rail-tip" data-layer="1">
              {t(item.key)}
            </span>
            {item.id === "my-apps" && props.updates > 0 ? (
              <span class="os-rail-badge" data-layer="1">
                <em>{props.updates}</em>
              </span>
            ) : null}
          </Focusable>
        </At>
      ))}
      {props.phonePaired ? (
        <At x={36} y={962} class="os-rail-phone">
          <Icon name="phone" size={30} />
        </At>
      ) : null}
    </At>
  );
}
