// SPDX-License-Identifier: GPL-3.0-only
// A phone that came in: for three seconds it stands, drawn, in the place of the code that it
// scanned, with a tick; then the code is back for the next person, and the top bar names the phones
// that are there.

import { h, type VNode } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import type { PhoneLink } from "./api";
import { ArtCanvas } from "./art";
import { addCss } from "./css";
import { addStrings, t } from "./i18n";
import { Icon } from "./icons";
import { At, Spoken } from "./kit";
import { ev } from "./tokens";

addStrings({
  "link.scan": "Scan with your phone",
  "link.android": "Android phone",
  "link.iphone": "iPhone",
  "link.ipad": "iPad",
  "link.phone": "Phone"
});

/** How long the drawn phone stands, and how long it takes to go. */
const MS = { stands: 3050, goes: 160 };
/** Until when the last one stands: the bar names it only then. */
let standsUntil = 0;

/** The names of the phones, each kind once and whole in a line of either direction. */
export function phoneNames(kinds: string[]): string {
  return kinds
    .filter((kind, i) => kinds.indexOf(kind) === i)
    .map((kind) => t("link." + (["android", "iphone", "ipad"].includes(kind) ? kind : "phone")))
    .map((name) => "\u2068" + name + "\u2069")
    .join(", ");
}

/** "in" for as long as the phone that scanned the code just now is shown, "out" while it goes. */
export type Joined = "" | "in" | "out";
export function useJoined(phone: PhoneLink | null): Joined {
  const paired = phone?.paired ?? 0;
  const known = useRef(paired);
  const [joined, setJoined] = useState<Joined>("");
  // (a layout effect: PhonesHere reads `standsUntil` in an effect of the same draw)
  useLayoutEffect(() => {
    const came = paired > known.current;
    known.current = paired;
    if (!came) return undefined;
    standsUntil = Date.now() + MS.stands;
    setJoined("in");
    const goes = setTimeout(() => {
      setJoined("out");
    }, MS.stands);
    const gone = setTimeout(() => {
      setJoined("");
    }, MS.stands + MS.goes);
    return () => {
      clearTimeout(goes);
      clearTimeout(gone);
      setJoined("");
    };
  }, [paired]);
  return joined;
}

/** The phone in the middle of a square of `size` px, its name under it: it shows the store's apps. */
export function PhoneIn(props: {
  x: number;
  y: number;
  size: number;
  joined: Joined;
  device: string;
  apps: CatalogEntry[];
}): VNode | null {
  if (props.joined === "") return null;
  const k = props.size / ev.tile;
  const name = phoneNames([props.device]);
  return (
    <At x={props.x} y={props.y} w={props.size} class={"pi" + (props.joined === "out" ? " go" : "")}>
      <div class="pi-k" style={k === 1 ? undefined : { transform: "scale(" + String(k) + ")" }}>
        <div class="pi-b">
          <i />
          {props.apps.slice(0, 6).map((e, i) => (
            <span key={e.id} style={{ left: 18 + (i % 2) * 82, top: 76 + Math.floor(i / 2) * 92 }}>
              <ArtCanvas entry={e} kind="card" />
            </span>
          ))}
        </div>
        <div class="pi-t">
          <Icon name="check" size={40} />
        </div>
        <p>{name}</p>
      </div>
      <Spoken text={name} end />
    </At>
  );
}

/** The phones that have their page open, at the end of the top bar. */
export function PhonesHere(props: { kinds: string[] }): VNode | null {
  // (the one that came just now is named once its picture goes)
  const [wait, setWait] = useState<number | null>(null);
  useEffect(() => {
    setWait(Math.max(0, standsUntil - Date.now()));
  }, []);
  if (wait === null) return null;
  return (
    <At
      x={1440}
      y={48}
      w={1920 - 1440 - ev.safe.x}
      class="os-phones"
      style={{ animationDelay: String(wait) + "ms" }}
    >
      <Icon name="phone" size={30} />
      <span data-trunc="1">{phoneNames(props.kinds)}</span>
    </At>
  );
}

const SCALE = String(74 / ev.card.w);
addCss(
  [
    "@keyframes pi-in{from{opacity:0}to{opacity:1}}",
    "@keyframes pi-up{from{transform:translateY(28px)}to{transform:none}}",
    "@keyframes pi-tick{from{transform:scale(.7)}to{transform:none}}",
    ".pi{animation:pi-in 200ms " + ev.fadeEase + " both,pi-up 460ms " + ev.ease + " both}",
    ".pi.go{animation:none;opacity:0;transition:opacity " +
      String(MS.goes) +
      "ms " +
      ev.fadeEase +
      "}",
    // (drawn for a square of 400 px, whatever its place has)
    ".pi-k{position:relative;width:" + String(ev.tile) + "px;transform-origin:0 0}",
    "html[dir=rtl] .pi-k{transform-origin:100% 0}",
    ".pi-b{position:relative;direction:ltr;width:192px;height:392px;margin:0 auto;border-radius:32px;background:#000;box-shadow:inset 0 0 0 5px #4a4644}",
    // the TV at the top of the phone's page
    ".pi-b>i{position:absolute;left:18px;top:24px;width:60px;height:34px;border-radius:5px;box-shadow:inset 0 0 0 2px rgba(255,255,255,.45)}",
    ".pi-b>span{position:absolute;width:74px;height:74px;overflow:hidden;border-radius:6px}",
    ".pi-b .os-art-w{transform:scale(" + SCALE + ");transform-origin:0 0}",
    ".pi-t{position:absolute;left:162px;top:350px;width:76px;height:76px;box-sizing:border-box;padding:18px;border-radius:38px;background:" +
      ev.text +
      ";color:" +
      ev.ink +
      ";box-shadow:0 10px 30px rgba(0,0,0,.6);animation:pi-in 160ms " +
      ev.fadeEase +
      " both,pi-tick 320ms " +
      ev.ease +
      " both}",
    ".pi p{margin:0 -100px;padding-top:40px;font-weight:600;line-height:1.2;text-align:center}",
    "@media (prefers-reduced-motion:reduce){.pi,.pi-t{animation:pi-in 160ms " +
      ev.fadeEase +
      " both}}",
    ".os-phones{display:flex;align-items:center;justify-content:flex-end;height:72px;font-size:24px;font-weight:600;white-space:nowrap;color:" +
      ev.mutedLit +
      ";animation:pi-in 240ms " +
      ev.fadeEase +
      " both}",
    ".os-phones svg{flex:none;margin-right:10px}",
    ".os-phones span{min-width:0;padding-top:4px;overflow:hidden;text-overflow:ellipsis}"
  ].join("\n")
);
