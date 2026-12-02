// The phone QR: modules drawn as one SVG path on a light plate (qr.ts).
// Written for TizenShelf (GPL-3.0).

import { h, type VNode } from "preact";
import { qrModules } from "./qr";
import { colors, radius } from "./tokens";

/** The SVG path of the dark modules of `text`, and the module count per side. */
export function qrPath(text: string): { d: string; n: number } {
  const m = qrModules(text);
  const n = m.length;
  let d = "";
  for (let y = 0; y < n; y += 1) {
    for (let x = 0; x < n; x += 1) {
      if (m[y][x]) d += "M" + String(x) + " " + String(y) + "h1v1h-1z";
    }
  }
  return { d: d, n: n };
}

/** `size` px plate, quiet zone of 4 modules inside it. */
export function Qr(props: { text: string; size: number }): VNode {
  const q = qrPath(props.text);
  const pad = 4;
  const box = q.n + pad * 2;
  return (
    <svg
      width={props.size}
      height={props.size}
      viewBox={"0 0 " + String(box) + " " + String(box)}
      shape-rendering="crispEdges"
      style={{ display: "block", borderRadius: radius.m, background: colors.text }}
    >
      <path
        transform={"translate(" + String(pad) + " " + String(pad) + ")"}
        d={q.d}
        fill={colors.onPlate}
      />
    </svg>
  );
}
