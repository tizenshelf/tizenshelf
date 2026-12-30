// SPDX-License-Identifier: GPL-3.0-only
// The logo mark: an ink bag on an ivory tile (bag.ts).

import { h, type VNode } from "preact";
import { Icon } from "./icons";

export function Mark(props: { size?: number }): VNode {
  return <Icon name="mark" size={props.size ?? 64} class="os-mark" />;
}
