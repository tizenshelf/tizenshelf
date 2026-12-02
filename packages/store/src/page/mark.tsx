// The Drop-in logo mark (yellow tile, navy open shelf, square landing in it).
// Written for TizenShelf (GPL-3.0).

import { h, type VNode } from "preact";
import { Icon } from "./icons";

export function Mark(props: { size?: number }): VNode {
  return <Icon name="mark" size={props.size ?? 64} class="os-mark" />;
}
