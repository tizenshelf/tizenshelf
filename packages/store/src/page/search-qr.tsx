// SPDX-License-Identifier: GPL-3.0-only
// The phone QR: modules drawn as one SVG path on a light plate (qr.ts).

import { h, type VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { qrModules } from "./qr";
import { ev } from "./tokens";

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

/** The last code drawn: Search opened again shows it at once. */
let kept: { text: string; d: string; n: number } | null = null;

/**
 * `size` px plate, quiet zone of 4 modules inside it. The modules are worked out after the screen's
 * first frame (tens of milliseconds on a TV), not in it: until then the plate is empty.
 */
export function Qr(props: { text: string; size: number }): VNode {
  const q = kept?.text === props.text ? kept : null;
  const [, drawn] = useState(0);
  useEffect(() => {
    if (kept?.text === props.text) return undefined;
    // (a task of its own, not one more part of the screen's first effects)
    const later = setTimeout(() => {
      kept = { text: props.text, ...qrPath(props.text) };
      drawn((n) => n + 1);
    }, 0);
    return () => {
      clearTimeout(later);
    };
  }, [props.text]);
  const pad = 4;
  const box = (q ? q.n : 0) + pad * 2;
  return (
    <svg
      width={props.size}
      height={props.size}
      viewBox={"0 0 " + String(box) + " " + String(box)}
      shape-rendering="crispEdges"
      style={{ display: "block", borderRadius: ev.radius.card, background: ev.text }}
    >
      {q ? (
        <path
          transform={"translate(" + String(pad) + " " + String(pad) + ")"}
          d={q.d}
          fill={ev.ink}
        />
      ) : null}
    </svg>
  );
}
