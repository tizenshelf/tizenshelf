// SPDX-License-Identifier: GPL-3.0-only
// The app page's screenshots: a strip right under the facts, three and a peek of the fourth, moved
// by Left and Right; OK shows one full screen. Only pictures the service keeps (checked against
// the catalog's pins) are listed, so nothing here loads an address the catalog named.

import { h, type VNode } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import { BASE } from "./api";
import { copyOf, pictureOk, requestArt } from "./art";
import { addCss } from "./css";
import { focus } from "./focus";
import { Focusable, focusAt } from "./focusable";
import { isRtl } from "./i18n";
import { At } from "./kit";
import { setBarHidden } from "./rail";
import { router } from "./router";
import { ev, move } from "./tokens";

const W = 560;
const H = 315;
// (a focused screenshot and its ring take 15 px on each side: 10 px stay between it and the next)
const GAP = 25;

addCss(
  ".ap-shots{margin-top:40px;white-space:nowrap}" +
    // (a layer of its own from the start, as the page and its rows of buttons: app-view.tsx)
    ".ap-shots-c{will-change:transform;transition:" +
    move("transform", ev.ms.scroll) +
    "}" +
    ".ap-shot{position:relative;display:inline-block;vertical-align:top;width:" +
    String(W) +
    "px;height:" +
    String(H) +
    "px;margin-right:" +
    String(GAP) +
    "px;z-index:0}" +
    // the whole picture, letterboxed when its shape differs: never cropped. The picture lifts with
    // the ring of a focused card and its shadow around it: drawn once, they only fade in. (On a
    // dark page a dark picture's growth alone does not show.)
    ".ap-shot>i{position:absolute;left:0;top:0;right:0;bottom:0;border-radius:" +
    String(ev.radius.card) +
    "px;overflow:hidden;background:#0d0c0b;transition:" +
    move("transform", ev.ms.focus) +
    "}" +
    // (both copies at the box's own corner: neither takes room in it)
    ".ap-pic>*{position:absolute;width:100%;height:100%;object-fit:contain}" +
    ".ap-pic>.lf{opacity:0}.ap-shot.f .lf{opacity:1}" +
    ".ap-shot:before{content:'';position:absolute;z-index:-1;left:0;top:0;right:0;bottom:0;border-radius:" +
    String(ev.radius.card) +
    "px;box-shadow:" +
    ev.ring +
    "," +
    ev.shadow.card +
    ";opacity:0;transition:" +
    move("transform", ev.ms.focus) +
    "," +
    move("opacity", ev.ms.focus) +
    "}" +
    ".ap-shot.f>i,.ap-shot.f:before{transform:scale(" +
    String(ev.lift.row) +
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
 * A screenshot in the strip: copies of it at the strip's sizes, which the store keeps once they
 * are made, so that the page never decodes and scales the whole screen it was taken from (three
 * of them took a TV a few hundred ms at every visit). There are two: one at the size at rest,
 * shown pixel for pixel, and over it once the screenshot is focused a larger one, since the
 * lifted picture is scaled and a copy scaled up by a few per cent is soft. The first time each
 * is made while the remote rests and shown from its canvas; later it is an image that joins the
 * page once decoded. A picture that will not load leaves its plate.
 */
function ShotPic(props: { entry: CatalogEntry; sha: string; id: string }): VNode {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    let live = true;
    const shown: HTMLElement[] = [];
    const box = ref.current;
    const want = (kind: "shot" | "lift"): void => {
      const show = (el: HTMLElement): void => {
        if (!live || !box) return;
        shown.push(el);
        // (the focused copy lies over the other)
        if (kind === "lift") el.className = "lf";
        box.insertBefore(el, kind === "lift" ? null : box.firstChild);
      };
      requestArt(props.entry, kind, props.sha, (art) => {
        if (!live || !pictureOk(props.sha)) return;
        if (typeof art === "string") {
          const img = document.createElement("img");
          img.alt = "";
          img.src = art;
          whenDecoded(img, () => {
            show(img);
          });
        } else {
          show(copyOf(art));
        }
      });
    };
    want("shot");
    // the larger copy only for a screenshot that gets the focus, and from then on
    let lifted = false;
    const off = focus.onChange((id) => {
      if (id !== props.id || lifted) return;
      lifted = true;
      want("lift");
    });
    return () => {
      live = false;
      off();
      shown.forEach((el) => {
        if (el.parentNode) el.parentNode.removeChild(el);
      });
    };
  }, [props.entry.id, props.sha]);
  return <i ref={ref} class="ap-pic" />;
}

/** The app's screenshots in a strip; the focused one stays among the three in view. */
export function Screenshots(props: {
  entry: CatalogEntry;
  shas: string[];
  onOpen: (index: number) => void;
}): VNode | null {
  const firstFor = (id: string | null, f: number): number => {
    const m = /^app-shot-(\d+)$/.exec(id ?? "");
    if (!m) return f;
    const i = Number(m[1]);
    return i < f ? i : i > f + 2 ? i - 2 : f;
  };
  // (back from a screenshot on the whole screen: the strip is drawn where it is in view)
  const [first, setFirst] = useState(() => firstFor(focusAt(), 0));
  useEffect(() => {
    const follow = (id: string | null): void => {
      setFirst((f) => firstFor(id, f));
    };
    // (a screenshot may have the focus already: the strip is drawn before it listens)
    follow(focus.current());
    return focus.onChange(follow);
  }, []);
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
            <ShotPic entry={props.entry} sha={sha} id={"app-shot-" + String(i)} />
          </Focusable>
        ))}
      </div>
    </div>
  );
}

/** One screenshot on the whole screen: Left and Right go through them, Back closes. */
export function FullShot(props: { shas: string[]; index: number; onClose: () => void }): VNode {
  const [at, setAt] = useState(props.index);
  useLayoutEffect(() => {
    setBarHidden(true);
    const stop = router.pushBack(() => (props.onClose(), true));
    const onKey = (e: KeyboardEvent): void => {
      if (e.keyCode < 37 || e.keyCode > 40) return;
      // along the reading direction: Right is the next one in English, the one before in Arabic
      // (Up and Down stay: there is nothing to see above the picture)
      const step = e.keyCode % 2 === 0 ? 0 : (e.keyCode === 39) !== isRtl() ? 1 : -1;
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
