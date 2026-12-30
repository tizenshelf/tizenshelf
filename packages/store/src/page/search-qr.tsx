// SPDX-License-Identifier: GPL-3.0-only
// The QR codes: the service works out the path of the modules (POST /qr); drawn on a light plate.

import { h, type VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import type { PhoneLink } from "./api";
import { sharedStore } from "./state";
import { ev } from "./tokens";

/** The codes worked out so far, by their text: shown again, one is there at once. */
const codes: Record<string, { d: string; n: number } | undefined> = {};

/** What the phone's code holds: the phone page's address with its pairing code. */
export const phoneText = (p: PhoneLink): string => p.url + "#" + p.code;

/** Asks the service for the code of `text`; `done` once it is there. */
export function keepQr(text: string, done?: () => void): void {
  const api = sharedStore().view().api;
  if (codes[text]) {
    if (done) done();
    return;
  }
  if (!api) return;
  api.qr(text).then(
    (code) => {
      codes[text] = code;
      if (done) done();
    },
    () => undefined
  );
}

/** The code of `text`, once the service has worked it out. */
export function useQr(text: string): { d: string; n: number } | undefined {
  const [, drawn] = useState(0);
  useEffect(() => {
    let live = true;
    if (codes[text]) return;
    keepQr(text, () => {
      if (live) drawn((n) => n + 1);
    });
    return () => {
      live = false;
    };
  }, [text]);
  return codes[text];
}

/**
 * `size` px plate, quiet zone of 4 modules inside it. The modules are worked out after the screen's
 * first frame (tens of milliseconds on a TV), not in it: until then the plate is empty.
 */
export function Qr(props: { text: string; size: number; radius?: number }): VNode {
  const q = useQr(props.text);
  const pad = 4;
  const box = (q ? q.n : 0) + pad * 2;
  return (
    <svg
      width={props.size}
      height={props.size}
      viewBox={"0 0 " + String(box) + " " + String(box)}
      shape-rendering="crispEdges"
      style={{
        display: "block",
        borderRadius: props.radius ?? ev.radius.card,
        background: ev.text
      }}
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
