// SPDX-License-Identifier: GPL-3.0-only
// The app page's screenshots: a strip right under the facts, three and a peek of the fourth, moved
// by Left and Right; OK shows one full screen. Only pictures the service keeps (checked against
// the catalog's pins) are listed, so nothing here loads an address the catalog named.

import { h, type VNode } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { BASE } from "./api";
import { addCss } from "./css";
import { focus } from "./focus";
import { Focusable } from "./focusable";
import { isRtl } from "./i18n";
import { At } from "./kit";
import { setBarHidden } from "./rail";
import { router } from "./router";
import { ev, move } from "./tokens";

const W = 560;
const H = 315;
const GAP = 24;

addCss(
  ".ap-shots{margin-top:40px;white-space:nowrap}" +
    ".ap-shots-c{transition:" +
    move("transform", ev.ms.scroll) +
    "}" +
    ".ap-shot{position:relative;display:inline-block;vertical-align:top;width:" +
    String(W) +
    "px;height:" +
    String(H) +
    "px;margin-right:" +
    String(GAP) +
    "px;z-index:0}" +
    // the whole picture, letterboxed when its shape differs: never cropped. The picture and its
    // shadow lift together; the shadow is drawn once and only fades in.
    ".ap-shot>i{position:absolute;left:0;top:0;right:0;bottom:0;border-radius:" +
    String(ev.radius.card) +
    "px;overflow:hidden;background:#0d0c0b;transition:" +
    move("transform", ev.ms.focus) +
    "}" +
    ".ap-pic>img{display:block;width:100%;height:100%;object-fit:contain}" +
    ".ap-shot:before{content:'';position:absolute;z-index:-1;left:0;top:0;right:0;bottom:0;border-radius:" +
    String(ev.radius.card) +
    "px;box-shadow:" +
    ev.shadow.card +
    ";opacity:0;transition:" +
    move("transform", ev.ms.focus) +
    "," +
    move("opacity", ev.ms.focus) +
    "}" +
    ".ap-shot.f>i,.ap-shot.f:before{transform:scale(" +
    String(ev.lift.button) +
    ")}" +
    ".ap-shot.f:before{opacity:1}" +
    ".ap-full{background:#000 center/contain no-repeat}"
);

/** Where the service serves a kept picture. */
export function pictureUrl(sha256: string): string {
  return BASE + "/icon/" + sha256;
}

/**
 * Calls `show` once `img` (its address set) is decoded: off the page's thread before it is shown
 * where the engine can (decode(), Chromium 64 and later), so no frame waits on a decode; else
 * once it is loaded. A loaded picture the engine would not decode ahead is shown all the same
 * (decoded in its frame, as a background was); a broken one never is.
 */
export function whenDecoded(img: HTMLImageElement, show: () => void): void {
  const loaded = (): boolean => img.complete && img.naturalWidth > 0;
  if (typeof (img as Partial<HTMLImageElement>).decode === "function")
    img.decode().then(show, () => {
      if (loaded()) show();
    });
  // (loaded already: no load event comes again)
  else if (loaded()) show();
  else img.onload = show;
}

/**
 * A screenshot in the strip: an image element that joins the page once decoded, so the app page
 * comes in without a frame decoding its pictures (a screenshot is a whole screen, decoded in the
 * commit as a box's background).
 */
function ShotPic(props: { sha: string }): VNode {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    let live = true;
    const box = ref.current;
    const img = document.createElement("img");
    img.alt = "";
    img.src = pictureUrl(props.sha);
    whenDecoded(img, () => {
      if (live && box) box.appendChild(img);
    });
    return () => {
      live = false;
      if (img.parentNode) img.parentNode.removeChild(img);
    };
  }, [props.sha]);
  return <i ref={ref} class="ap-pic" />;
}

/** The app's screenshots in a strip; the focused one stays among the three in view. */
export function Screenshots(props: {
  shas: string[];
  onOpen: (index: number) => void;
}): VNode | null {
  const [first, setFirst] = useState(0);
  useEffect(
    () =>
      focus.onChange((id) => {
        const m = /^app-shot-(\d+)$/.exec(id ?? "");
        if (!m) return;
        const i = Number(m[1]);
        setFirst((f) => (i < f ? i : i > f + 2 ? i - 2 : f));
      }),
    []
  );
  if (props.shas.length === 0) return null;
  const shift = first * (W + GAP) * (isRtl() ? 1 : -1);
  return (
    <div class="ap-shots">
      <div class="ap-shots-c" style={{ transform: "translateX(" + String(shift) + "px)" }}>
        {props.shas.map((sha, i) => (
          <Focusable
            key={String(i)}
            id={"app-shot-" + String(i)}
            group="app-shots"
            class="ap-shot"
            onSelect={() => {
              props.onOpen(i);
            }}
          >
            <ShotPic sha={sha} />
          </Focusable>
        ))}
      </div>
    </div>
  );
}

/** One screenshot on the whole screen: Left and Right go through them, Back closes. */
export function FullShot(props: { shas: string[]; index: number; onClose: () => void }): VNode {
  const [at, setAt] = useState(props.index);
  useEffect(() => {
    setBarHidden(true);
    const stop = router.pushBack(() => (props.onClose(), true));
    const onKey = (e: KeyboardEvent): void => {
      if (e.keyCode !== 37 && e.keyCode !== 39) return;
      // along the reading direction: Right is the next one in English, the one before in Arabic
      const step = (e.keyCode === 39) !== isRtl() ? 1 : -1;
      setAt((i) => Math.max(0, Math.min(props.shas.length - 1, i + step)));
      e.stopPropagation();
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      stop();
      setBarHidden(false);
    };
  }, []);
  return (
    <At x={0} y={0} w={1920} h={1080} layer>
      <Focusable
        id="app-shot-full"
        group="app-full"
        initial
        class="ap-full"
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          width: 1920,
          height: 1080,
          backgroundImage: "url(" + pictureUrl(props.shas[at]) + ")"
        }}
      />
    </At>
  );
}
