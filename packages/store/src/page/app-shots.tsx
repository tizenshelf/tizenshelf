// SPDX-License-Identifier: GPL-3.0-only
// The app page's screenshots: a strip of three on the grid, moved by Left and Right; the focused one
// fills the media panel. Only pictures the service keeps (checked against the catalog's pins) are
// listed, so nothing here loads an address the catalog named.

import { h, type VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { BASE } from "./api";
import { addCss } from "./css";
import { focus } from "./focus";
import { Focusable } from "./focusable";
import { addStrings, isRtl, t } from "./i18n";
import { ev, move, radius, shadows, spanW } from "./tokens";

addStrings({ "app.screenshots": "Screenshots" });

const W = Math.floor(spanW(2));
const H = Math.round((W * 9) / 16);
const GUTTER = spanW(2) - W + 24;
/** Room around the strip for a thumbnail's focus ring and lift. */
const RING = 22;

addCss(
  ".os-shots{margin-top:44px}" +
    ".os-shots h4{margin:0 0 6px;font-size:26px;font-weight:700}" +
    ".os-shots-v{overflow:hidden;margin:0 -" +
    String(RING) +
    "px;padding:" +
    String(RING) +
    "px}" +
    ".os-shots-c{white-space:nowrap;transition:" +
    move("transform", ev.ms.scroll) +
    "}" +
    ".os-shot-t{display:inline-block;vertical-align:top;width:" +
    String(W) +
    "px;height:" +
    String(H) +
    "px;margin-right:" +
    String(GUTTER) +
    "px;border-radius:" +
    String(radius.l) +
    // the whole picture, letterboxed when its shape differs: never cropped
    "px;background:#0d0c0b center/contain no-repeat;box-shadow:" +
    shadows.media +
    ";transition:" +
    move("transform", ev.ms.focus) +
    "}" +
    ".os-shot-t.f{transform:scale(" +
    String(ev.lift.button) +
    ");box-shadow:" +
    ev.shadow.card +
    "}"
);

/** Where the service serves a kept picture. */
export function pictureUrl(sha256: string): string {
  return BASE + "/icon/" + sha256;
}

/** The app's screenshots in a strip; the focused one stays among the three in view. */
export function Screenshots(props: { shas: string[] }): VNode | null {
  const [first, setFirst] = useState(0);
  useEffect(
    () =>
      focus.onChange((id) => {
        const m = /^app-shot-(\d+)$/.exec(id ?? "");
        if (!m) return;
        const i = Number(m[1]);
        // keep the focused one among the three in view
        setFirst((f) => (i < f ? i : i > f + 2 ? i - 2 : f));
      }),
    []
  );
  if (props.shas.length === 0) return null;
  const shift = first * (W + GUTTER) * (isRtl() ? 1 : -1);
  return (
    <div class="os-shots">
      <h4>{t("app.screenshots")}</h4>
      <div class="os-shots-v">
        <div class="os-shots-c" style={{ transform: "translateX(" + String(shift) + "px)" }}>
          {props.shas.map((sha, i) => (
            <Focusable
              key={String(i)}
              id={"app-shot-" + String(i)}
              group="app-shots"
              class="os-shot-t"
              style={{ backgroundImage: "url(" + pictureUrl(sha) + ")" }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
