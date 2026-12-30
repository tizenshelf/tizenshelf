// SPDX-License-Identifier: GPL-3.0-only
// The app page's screenshots: a strip right under the facts, three across the safe area, moved
// by Left and Right; OK shows one full screen. Only pictures the service keeps (checked against
// the catalog's pins) are listed, so nothing here loads an address the catalog named.

import { h, type VNode } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import { atRest, copyOf, pictureOk, requestArt } from "./art";
import { addCss } from "./css";
import { focus } from "./focus";
import { Focusable, focusAt } from "./focusable";
import { addStrings, isRtl, t } from "./i18n";
import { Icon } from "./icons";
import { At, Spoken } from "./kit";
import { setBarHidden } from "./rail";
import { pictureUrl, whenDecoded } from "./picture";
import { router } from "./router";
import { ev, move, type as typeScale } from "./tokens";

const W = 560;
const H = 315;
// (a focused screenshot and its ring take 15 px on each side: 10 px stay between it and the next)
const GAP = 24;
/** What a lifted screenshot reaches past its place on each side: its lift, in whole px. */
const OUT_X = 7;
const OUT_Y = 4;
const corner = (side: string, x: number): string =>
  side + ".ap-shot.f b{transform:translate(" + String(x) + "px," + String(OUT_Y) + "px)}";
const REST = "transform:scale(" + String(W / (W + 2 * OUT_X)) + ")";
/** The mark beside a badge's words: as tall as their capitals and a little more. */
const MARK = 22;

addCss(
  ".ap-shots{margin-top:33px;white-space:nowrap}" +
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
    // the whole picture, letterboxed when its shape differs: never cropped. What lifts is a second
    // copy over it and the ring of a focused card with its shadow around it, both drawn at their
    // lifted size and shown smaller. (On a dark page a dark picture's growth alone does not show.)
    // Once the remote rests (.rest, scroll.tsx), those of the one Up and Down come to are
    // layers, all but clear, so such a key draws nothing: drawn as the focus came, they held the
    // page's move back three frames. Not before, and not the others': each is one more layer to
    // put into every frame of the page's coming and going
    ".ap-shot>i{position:absolute;left:0;top:0;right:0;bottom:0;border-radius:" +
    String(ev.radius.card) +
    "px}" +
    ".rest .ap-lifts>i,.rest .ap-lifts .ap-pic>b{will-change:transform}" +
    // (a plate without its picture lifts itself)
    ".ap-shot.f>i:not(.in){transform:scale(" +
    String(ev.lift.row) +
    ")}" +
    // (its plate is its own, so that it fades with it)
    ".ap-pic img,.ap-pic canvas{background:#0d0c0b;border-radius:inherit}" +
    // (both copies at the box's own corner: neither takes room in it)
    ".ap-pic>:not(b){position:absolute;width:100%;height:100%;object-fit:contain}" +
    ".ap-shot:before,.ap-pic>.lf{left:-" +
    String(OUT_X) +
    "px;top:-" +
    String(OUT_Y) +
    "px;width:" +
    String(W + 2 * OUT_X) +
    "px;height:" +
    String(H + 2 * OUT_Y) +
    "px;opacity:0;" +
    REST +
    "}.rest .ap-lifts:before,.rest .ap-lifts .lf{opacity:.001;will-change:transform,opacity}" +
    // (it covers the picture at once, and goes once it is back at that one's size)
    ".ap-pic>.lf{transition:" +
    move("transform", ev.ms.focus) +
    ",opacity 0s linear " +
    String(ev.ms.focus) +
    "ms}" +
    ".ap-shot:before{content:'';position:absolute;z-index:-1;border-radius:" +
    String(ev.radius.card) +
    "px;box-shadow:" +
    ev.ring +
    "," +
    ev.shadow.card +
    ";transition:" +
    move("transform", ev.ms.focus) +
    "," +
    move("opacity", ev.ms.focus) +
    "}" +
    ".ap-shots .f:before,.ap-shots .f .lf{transform:none;opacity:1}.ap-shot.f .lf{transition-delay:0s}" +
    ".ap-full{background:#000 center/contain no-repeat}" +
    // waiting, a skeleton's plate (loading.tsx), still: breathing would give each plate a layer of
    // its own; gone once a copy shows (one made now fades in). A picture that failed: its words,
    // outside the box that lifts
    ".in>.os-bone{display:none}" +
    ".ap-shot>span{position:absolute;top:144px;width:100%;text-align:center}" +
    // a screenshot TizenShelf took: the mark on a dark plate in its lower start corner (a tab's
    // pill, rail.tsx), its words with the focus; on the whole screen, the plate with its words
    ".ap-bdg{height:auto;min-height:48px;padding:.1em 13px;background:rgba(13,12,11,.78);color:" +
    ev.text +
    ";font-size:" +
    String(typeScale.secondary) +
    "px;font-style:normal}.ap-bdg span{margin-left:10px}" +
    // the mark a little taller than the words' capitals (a rounded tile looks smaller than a
    // letter), its centre on theirs (they are set down .1em)
    ".ap-bdg svg{width:.8em;height:.8em;position:relative;top:-.06em}" +
    // (it goes with the lifted picture's corner)
    ".ap-pic>b{position:absolute;left:12px;bottom:12px;z-index:1;transition:" +
    move("transform", ev.ms.focus) +
    "}.ap-shot:not(.f) b span{display:none}" +
    corner("", -OUT_X) +
    corner("html[dir=rtl] ", OUT_X) +
    ".ap-fby{position:absolute;left:96px;bottom:72px}"
);

addStrings({
  "shots.ours": "Taken by TizenShelf",
  "shots.oursFull": "Taken by TizenShelf on a test TV, not by the makers",
  "shots.failed": "This picture did not load",
  "shots.label": "Screenshot {n} of {count}"
});

/** What Voice Guide says for screenshot `i` of `count`. */
export const shotLabel = (i: number, count: number): string =>
  t("shots.label", { n: String(i + 1), count: String(count) });

/** The screenshot `sha` of the app was taken by TizenShelf, not by its makers. */
const ours = (entry: CatalogEntry, sha: string): boolean =>
  entry.screenshots?.some((s) => s.sha256 === sha && s.by === "tizenshelf") === true;

/** The mark on its plate, with `words` beside it (shown or not by the place it is in). */
function Badge(props: { words: string; class?: string }): VNode {
  return (
    <b class={"os-tab ap-bdg" + (props.class ? " " + props.class : "")}>
      <Icon name="mark" size={MARK} />
      <span>{props.words}</span>
    </b>
  );
}

/**
 * A screenshot in the strip: copies of it at the strip's sizes, which the store keeps once they
 * are made, so that the page never decodes and scales the whole screen it was taken from (three
 * of them took a TV a few hundred ms at every visit). At rest one at the size shown, pixel for
 * pixel. Over it lies the one that lifts: the same copy at first, then a larger one, since a copy
 * scaled up by a few per cent is soft. The first time each is made while the remote rests and
 * shown from its canvas; later it is an image that joins the page once decoded. A picture that
 * will not load leaves its plate.
 */
function ShotPic(props: {
  entry: CatalogEntry;
  sha: string;
  id: string;
  /** The first a key comes to: its larger copy is there before the focus. */
  next: boolean;
  badge: boolean;
}): VNode {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    let live = true;
    let shown: HTMLElement[] = [];
    let lift: HTMLElement | null = null;
    const box = ref.current;
    const show = (el: HTMLElement, lifts: boolean, made?: boolean): void => {
      if (!live || !box) return;
      shown.push(el);
      box.className = "ap-pic in";
      // (the copy that lifts lies over the other) A copy made now comes late and fades in over
      // its plate. A kept one is there while the page still comes in, and shows at once: fading,
      // each is a layer of its own, and three of them drawn with the moving page took a frame
      // more than its time
      el.className = lifts ? "lf" : made ? "os-ld-in" : "";
      box.insertBefore(el, lifts ? null : box.firstChild);
      if (!lifts) return;
      if (lift) {
        box.removeChild(lift);
        shown = shown.filter((x) => x !== lift);
      }
      lift = el;
    };
    const want = (kind: "shot" | "lift"): void => {
      requestArt(props.entry, kind, props.sha, (art) => {
        if (!live || !pictureOk(props.sha)) return;
        const give = (make: () => HTMLElement, made?: boolean): void => {
          if (kind === "shot") show(make(), false, made);
          if (kind === "lift" || !lift) show(make(), true);
        };
        if (typeof art !== "string") {
          give(() => copyOf(art), true);
          return;
        }
        const image = (): HTMLImageElement => {
          const img = document.createElement("img");
          img.alt = "";
          img.src = art;
          return img;
        };
        const first = image();
        whenDecoded(first, () => {
          give(() => (first.parentNode ? image() : first));
        });
      });
    };
    want("shot");
    // the larger copy only for a screenshot that gets the focus, and only once the remote rests:
    // it is decoded and drawn, which a glide has no time for
    let stop: (() => void) | undefined;
    const ask = (): void => {
      stop ??= atRest(() => {
        want("lift");
      });
    };
    if (props.next) ask();
    const off = focus.onChange((id) => {
      if (id === props.id) ask();
    });
    return () => {
      live = false;
      off();
      stop?.();
      shown.forEach((el) => {
        if (el.parentNode) el.parentNode.removeChild(el);
      });
    };
  }, [props.entry.id, props.sha]);
  return (
    <i ref={ref} class="ap-pic">
      <s class="os-bone" />
      {props.badge ? <Badge words={t("shots.ours")} /> : null}
    </i>
  );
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
            class={"ap-shot" + (i === first ? " ap-lifts" : "")}
            label={shotLabel(i, props.shas.length)}
            onSelect={() => {
              props.onOpen(i);
            }}
          >
            {pictureOk(sha) ? (
              <ShotPic
                entry={props.entry}
                sha={sha}
                id={"app-shot-" + String(i)}
                next={i === first}
                // (on the three in view only: the fourth peeks, cut by the screen's edge)
                badge={i >= first && i <= first + 2 && ours(props.entry, sha)}
              />
            ) : (
              [
                <i key="i" class="ap-pic">
                  <s class="os-bone" />
                </i>,
                <span key="s" class="os-label">
                  {t("shots.failed")}
                </span>
              ]
            )}
          </Focusable>
        ))}
      </div>
    </div>
  );
}

/** One screenshot on the whole screen: Left and Right go through them, Back closes. */
export function FullShot(props: {
  entry: CatalogEntry;
  shas: string[];
  index: number;
  onClose: () => void;
}): VNode {
  const [at, setAt] = useState(props.index);
  useLayoutEffect(() => {
    setBarHidden("always");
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
        label={shotLabel(at, props.shas.length)}
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          width: 1920,
          height: 1080,
          backgroundImage: "url(" + pictureUrl(props.shas[at]) + ")"
        }}
      />
      {ours(props.entry, props.shas[at]) ? (
        <Badge words={t("shots.oursFull")} class="ap-fby" />
      ) : null}
      {/* the arrows change the picture, not the focus: Voice Guide hears which one shows */}
      <Spoken text={shotLabel(at, props.shas.length)} />
    </At>
  );
}
