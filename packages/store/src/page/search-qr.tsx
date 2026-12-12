// SPDX-License-Identifier: GPL-3.0-only
// The QR codes: the service works out the path of the modules (POST /qr); drawn on a light plate.

import { h, type VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import type { PhoneLink } from "./api";
import { keysRest } from "./art";
import { sharedStore } from "./state";
import { ev } from "./tokens";
import { WARM_AFTER_MS } from "./warm-text";

/** The codes worked out so far, by their text: Search shows the phone's at once. */
const codes: Record<string, { d: string; n: number } | undefined> = {};

/** What the phone's code holds: the phone page's address with its pairing code. */
export const phoneText = (p: PhoneLink): string => p.url + "#" + p.code;

/** Asks the service for the code of `text` (Home calls it while it rests); `done` once it is there. */
export function keepQr(text: string, done?: () => void): void {
  const api = sharedStore().view().api;
  if (codes[text] || !api) return;
  api.qr(text).then(
    (code) => {
      codes[text] = code;
      if (done) done();
    },
    () => undefined
  );
}

/**
 * Home: works out the code of the phone page once the remote has rested (tens of milliseconds on
 * a TV), so Search opens with it.
 */
export function useKeptQr(phone: PhoneLink | null | undefined): void {
  const text = phone ? phoneText(phone) : "";
  useEffect(() => {
    if (!text) return undefined;
    const step = (): void => {
      const wait = keysRest();
      if (wait > 0) timer = setTimeout(step, wait);
      else keepQr(text);
    };
    let timer = setTimeout(step, WARM_AFTER_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [text]);
}

/**
 * `size` px plate, quiet zone of 4 modules inside it. The modules are worked out after the screen's
 * first frame (tens of milliseconds on a TV), not in it: until then the plate is empty.
 */
export function Qr(props: { text: string; size: number }): VNode {
  const q = codes[props.text];
  const [, drawn] = useState(0);
  useEffect(() => {
    let live = true;
    keepQr(props.text, () => {
      if (live) drawn((n) => n + 1);
    });
    return () => {
      live = false;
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
