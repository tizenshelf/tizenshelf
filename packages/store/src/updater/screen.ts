// SPDX-License-Identifier: GPL-3.0-only
// The update screen: the mark in the middle with its square lifted out, the words under it, and
// the splash's shelf filling with six tiles. A tile lands when a step has really ended; the next
// one hovers, so a long step still moves.
//
// The store's page, the updater app and the new store's page draw it one after the other, each
// going on where the last one stopped: everything stands at fixed places of the 1920x1080 frame,
// the splash's own. Plain DOM and one style element, so it runs wherever it is loaded. Only
// transform and opacity move.

/* eslint-disable @typescript-eslint/restrict-plus-operands -- px sizes join into CSS text */
import { ev, shadows, type } from "../page/tokens";

export const TILES = ["#ffd3a8", "#ffb07a", "#ff8a4c", "#f06a3a", "#e5532e", "#c4432a"];
const EASE = ev.ease;
/** The mark's place in the middle: its left, top and size. */
const MARK = { x: 896, y: 386, size: 128 };
// Tiles that landed while another was on its way follow it this far apart.
const LAND_MS = 300;
const TEXT_MS = 200;
// A key held down as the buttons come does nothing until no key has come for this long.
const REST_MS = 500;

export const CSS = [
  '@font-face{font-family:"Overpass";src:url(overpass.woff2) format("woff2");font-weight:400 900}',
  ".up,.up *{box-sizing:border-box}",
  ".up{position:fixed;left:0;top:0;width:1920px;height:1080px;z-index:99;overflow:hidden;transform-origin:0 0;color:" +
    ev.text +
    ";font:" +
    type.body +
    "px/1.4 " +
    ev.family +
    "}",
  ".up-full{position:absolute;left:0;top:0;width:1920px;height:1080px}",
  ".up-bg{background:" + ev.ground + ";transition:opacity 260ms " + ev.fadeEase + "}",
  ".up-bg.off{opacity:0}",
  // the TV's own change of app ends on black: the picture comes out of it
  ".up-cut{background:#000;animation:up-out 260ms " + ev.fadeEase + " both}",
  ".up-mark{position:absolute;left:896px;top:386px;width:128px;height:128px;transition:transform 640ms " +
    EASE +
    ",opacity 260ms}",
  ".up-in{position:relative;width:128px;height:128px}",
  ".up-own>*,.up-icon{position:absolute;left:0;top:0}",
  ".up-own,.up-icon{transition:opacity 260ms}",
  ".up-tile{width:128px;height:128px;border-radius:30px;background:linear-gradient(135deg,#ffc58a,#ff8a4c 55%,#e5532e)}",
  ".up-own>.up-sq{left:49px;top:30px;width:30px;height:30px;transition:transform 520ms " +
    EASE +
    "}",
  ".up-sq b{display:block;width:30px;height:30px;border-radius:8px;background:#fff}",
  ".up-sq.up-lift{transform:translateY(-78px)}",
  ".up-sq.up-lift b{animation:up-bob 1200ms ease-in-out 520ms infinite alternate}",
  ".up-beat{animation:up-beat 620ms " + EASE + "}",
  ".up-icon{width:128px;height:128px;border-radius:29px;opacity:0}",
  ".up-icon.on{opacity:1}",
  ".up-own.off{opacity:0}",
  ".up-x{position:absolute;left:96px;width:1728px;text-align:center;opacity:0;transition:opacity " +
    TEXT_MS +
    "ms " +
    ev.fadeEase +
    "}",
  ".up-x.on{opacity:1}",
  ".up-t{top:558px;height:87px;font-size:" +
    type.title +
    "px;line-height:75px;font-weight:700;letter-spacing:-.03em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
  ".up-p{top:649px;color:" + ev.muted + "}",
  ".up-n{top:916px;font-size:" + type.secondary + "px;color:" + ev.muted + "}",
  ".up-row{position:absolute;left:708px;top:800px;width:504px;height:52px;transition:opacity 260ms}",
  ".up-row.off{opacity:0}",
  ".up-line{position:absolute;left:0;top:48px;width:504px;height:4px;border-radius:2px;background:" +
    ev.hair +
    ";transform:scaleX(0);transition:transform 640ms " +
    EASE +
    "}",
  ".up-line.on{transform:none}",
  ".up-row i{position:absolute;top:0;width:48px;height:48px;opacity:0;transform:translateY(-64px);transition:transform 480ms " +
    EASE +
    ",opacity 300ms}",
  ".up-row i b{display:block;width:48px;height:48px;border-radius:11px;box-shadow:" +
    shadows.icon +
    "}",
  ".up-row i.wait{opacity:.5;transform:translateY(-26px)}",
  ".up-row i.wait b{animation:up-hover 900ms ease-in-out infinite alternate}",
  ".up-row i.on{opacity:1;transform:none}",
  ".up-row i b.up-hop{animation:up-hop 460ms cubic-bezier(.3,0,.3,1) both}",
  ".up-still *{transition:none!important}",
  ".up-btns{position:absolute;left:96px;top:780px;width:1728px;text-align:center;opacity:0;transform:translateY(16px);transition:opacity 260ms,transform 360ms " +
    EASE +
    "}",
  ".up-btns.on{opacity:1;transform:none}",
  ".up-btn{position:relative;z-index:0;display:inline-block;height:78px;min-width:220px;max-width:840px;margin:0 16px;padding:0 48px;line-height:82px;font-weight:600;white-space:nowrap;letter-spacing:-.01em}",
  ".up-btn:before,.up-btn:after{content:'';position:absolute;z-index:-1;left:0;top:0;right:0;bottom:0;border-radius:" +
    ev.radius.button +
    "px;transition:transform 240ms " +
    EASE +
    "}",
  ".up-btn:before{box-shadow:" + ev.shadow.button + ";opacity:0}",
  ".up-btn:after{background:" + ev.fill + "}",
  ".up-btn.f{color:" + ev.ink + "}",
  ".up-btn.f:before,.up-btn.f:after{transform:scale(" + ev.lift.button + ")}",
  ".up-btn.f:before{opacity:1}",
  ".up-btn.f:after{background:" + ev.text + "}",
  "@keyframes up-bob{0%{transform:none}100%{transform:translateY(-12px)}}",
  "@keyframes up-hover{0%{transform:none}100%{transform:translateY(-10px)}}",
  "@keyframes up-hop{0%{transform:none}40%{transform:translateY(-22px)}100%{transform:none}}",
  "@keyframes up-beat{0%{transform:none}35%{transform:scale(1.09)}100%{transform:none}}",
  "@keyframes up-out{0%{opacity:1}100%{opacity:0}}",
  "@media (prefers-reduced-motion:reduce){" +
    ".up-mark,.up-sq,.up-line,.up-row i,.up-btns{transition-property:opacity!important}" +
    ".up-sq.up-lift b,.up-row i.wait b,.up-row i b.up-hop,.up-beat{animation:none}" +
    ".up-row i,.up-row i.wait,.up-btns{transform:none}}"
].join("");

/** A square of the frame: where the store's top bar has the mark. */
export interface Spot {
  x: number;
  y: number;
  size: number;
}

export interface ScreenOptions {
  title: string;
  line: string;
  /** A small line at the bottom, or none. */
  note?: string;
  /** How many tiles stand on the shelf already. */
  landed: number;
  rightToLeft: boolean;
  /** The mark comes from here, over the page it leaves; without it the picture is there at once. */
  from?: Spot | null;
  /** An app's update: the mark stays whole, until the app's icon (`icon()`) takes its place. */
  app?: boolean;
  /** Built out of sight, ready: it comes in at start(). */
  hold?: boolean;
}

export interface UpdateScreen {
  /** A held screen comes in. */
  start(): void;
  /** The step's words. */
  line(text: string): void;
  title(text: string): void;
  /** The app's icon, in the mark's place once it has loaded. */
  icon(address: string): void;
  /** This many steps have ended. */
  tiles(count: number): void;
  /** The last tile, then the picture's one celebration; `then` runs when it has been seen. */
  done(title: string | null, line: string | null, then: () => void): void;
  /** What went wrong, and what to do about it: the first button has the focus. */
  fail(line: string, title: string, buttons: { label: string; act: () => void }[]): void;
  /** Goes back to the page under it, the mark to its place there. */
  leave(to: Spot | null, then?: () => void): void;
  remove(): void;
}

function add(parent: HTMLElement, name: string, tag = "div"): HTMLElement {
  const element = document.createElement(tag);
  element.className = name;
  parent.appendChild(element);
  return element;
}

// A looping part stops where it is and glides home, so nothing jumps.
function settle(element: HTMLElement): void {
  element.style.transform = window.getComputedStyle(element).transform;
  element.style.animation = "none";
  element.getBoundingClientRect();
  element.style.transition = "transform 420ms " + EASE;
  element.style.transform = "none";
}

function at(spot: Spot): string {
  const half = MARK.size / 2;
  return (
    "translate(" +
    (spot.x + spot.size / 2 - MARK.x - half) +
    "px," +
    (spot.y + spot.size / 2 - MARK.y - half) +
    "px) scale(" +
    spot.size / MARK.size +
    ")"
  );
}

/** Puts the styles in. Done a moment before the screen, so the page's restyle is not in its first frame. */
export function prepare(): void {
  if (document.getElementById("up-style")) return;
  const style = document.createElement("style");
  style.id = "up-style";
  style.textContent = CSS;
  document.head.appendChild(style);
}

export function createScreen(options: ScreenOptions): UpdateScreen {
  prepare();
  const from = options.from ?? null;
  const root = document.createElement("div");
  root.className = "up up-still";
  root.dir = options.rightToLeft ? "rtl" : "ltr";
  const k = Math.min(window.innerWidth / 1920, window.innerHeight / 1080);
  if (k > 0 && k !== 1) root.style.transform = "scale(" + k + ")";
  const ground = add(root, "up-full up-bg" + (from ? " off" : ""));
  const mark = add(root, "up-mark");
  const inner = add(mark, "up-in");
  const own = add(inner, "up-own");
  add(own, "up-tile");
  const shelf = add(own, "up-shelf");
  shelf.innerHTML =
    '<svg width="128" height="128" viewBox="0 0 64 64" style="display:block"><path d="M16 30v10a7 7 0 0 0 7 7h18a7 7 0 0 0 7-7V30" fill="none" stroke="#fff" stroke-width="5.5" stroke-linecap="round"/></svg>';
  const square = add(own, "up-sq");
  const bob = add(square, "", "b");
  const title = add(root, "up-x up-t");
  const line = add(root, "up-x up-p");
  const note = add(root, "up-x up-n");
  const row = add(root, "up-row");
  const rule = add(row, "up-line");
  const tiles = TILES.map((color, i) => {
    const tile = add(row, i < options.landed ? "on" : "", "i");
    tile.style.left = 48 + (options.rightToLeft ? 5 - i : i) * 72 + "px";
    add(tile, "", "b").style.background = color;
    return tile;
  });
  const buttons = add(root, "up-btns");
  title.textContent = options.title;
  line.textContent = options.line;
  note.textContent = options.note ?? "";

  // The page the screen comes over, once hidden, is neither drawn nor rendered again until the screen
  // leaves: the TV puts one picture together a frame, not two. (A page starting under a screen that
  // was there at once is left to render, so it is ready when the screen leaves.)
  const page = document.getElementById("root");
  const cover = (on: boolean): void => {
    const flag = window as { __osCovered?: boolean };
    if (!page || on === Boolean(flag.__osCovered)) return;
    page.style.setProperty("content-visibility", on ? "hidden" : "");
    flag.__osCovered = on;
    if (!on) window.dispatchEvent(new Event("uncovered"));
  };
  let gone = false;
  const timers: ReturnType<typeof setTimeout>[] = [];
  const later = (ms: number, fn: () => void): void => {
    timers.push(setTimeout(fn, ms));
  };
  // Words change by going out and coming in; only the last ones asked for come in.
  const wording = (element: HTMLElement): ((text: string) => void) => {
    let wanted = element.textContent;
    return (text) => {
      if (wanted === text) return;
      wanted = text;
      element.classList.remove("on");
      later(TEXT_MS, () => {
        element.textContent = wanted;
        element.classList.add("on");
      });
    };
  };
  const setTitle = wording(title);
  const setLine = wording(line);

  // ---- the shelf ----
  let landed = options.landed;
  let target = landed;
  // the shelf is not there yet (the mark is on its way), or a tile is landing
  let busy = from !== null;
  let failed = false;
  let full: (() => void) | null = null;
  const pump = (): void => {
    if (busy || failed) return;
    if (landed < target) {
      const tile = tiles[landed];
      settle(tile.firstChild as HTMLElement);
      tile.className = "on";
      landed += 1;
      busy = true;
      later(LAND_MS, () => {
        busy = false;
        pump();
      });
    } else if (landed < TILES.length) {
      tiles[landed].className = "wait";
    } else if (full) {
      const then = full;
      full = null;
      then();
    }
  };
  const lower = (): void => {
    if (!square.classList.contains("up-lift")) return;
    square.classList.remove("up-lift");
    settle(bob);
  };

  // ---- the keys: all of them stop here; only the buttons of a failure use some ----
  let acts: (() => void)[] = [];
  let focused = 0;
  let awake = false;
  let rest: ReturnType<typeof setTimeout>;
  const doze = (): void => {
    clearTimeout(rest);
    rest = setTimeout(() => {
      awake = true;
    }, REST_MS);
  };
  const focus = (to: number): void => {
    focused = Math.max(0, Math.min(acts.length - 1, to));
    for (let i = 0; i < buttons.children.length; i += 1)
      buttons.children[i].className = "up-btn" + (i === focused ? " f" : "");
  };
  const onKey = (event: KeyboardEvent): void => {
    event.preventDefault();
    event.stopImmediatePropagation();
    if (acts.length === 0) return;
    if (!awake) {
      doze();
      return;
    }
    if (event.type !== "keydown" || event.repeat) return;
    const code = event.keyCode;
    const act =
      code === 13
        ? acts[focused]
        : code === 10009 || code === 27
          ? acts[acts.length - 1]
          : undefined;
    if (code === 37 || code === 39)
      focus(focused + ((code === 39) !== options.rightToLeft ? 1 : -1));
    if (act) {
      acts = [];
      act();
    }
  };
  const listen = (on: boolean): void => {
    (["keydown", "keypress", "keyup"] as const).forEach((name) => {
      if (on) window.addEventListener(name, onKey, true);
      else window.removeEventListener(name, onKey, true);
    });
  };

  const remove = (): void => {
    if (gone) return;
    gone = true;
    listen(false);
    timers.forEach(clearTimeout);
    cover(false);
    if (root.parentNode) root.parentNode.removeChild(root);
  };

  if (from) mark.style.transform = at(from);
  else {
    add(root, "up-full up-cut");
    title.classList.add("on");
    line.classList.add("on");
    note.classList.add("on");
    rule.classList.add("on");
    if (!options.app) square.classList.add("up-lift");
  }
  // Held, it waits out of sight, styled at rest, for start(): that then only changes classes, so
  // nothing has to be laid out at once.
  if (options.hold) root.style.visibility = "hidden";
  document.body.appendChild(root);
  let started = false;
  const start = (): void => {
    if (started || gone) return;
    started = true;
    listen(true);
    root.style.visibility = "";
    root.classList.remove("up-still");
    go();
  };
  const go = (): void => {
    if (!from) {
      pump();
      return;
    }
    ground.classList.remove("off");
    mark.style.transform = "";
    // (the ground's fade in has ended)
    later(300, () => {
      cover(true);
    });
    later(440, () => {
      title.classList.add("on");
      line.classList.add("on");
      rule.classList.add("on");
    });
    later(690, () => {
      if (!failed) square.classList.add("up-lift");
    });
    later(890, () => {
      if (!failed) note.classList.add("on");
      busy = false;
      pump();
    });
  };
  if (!options.hold) {
    // (a screen not held: its rest state is styled here, before it moves)
    root.getBoundingClientRect();
    start();
  }

  return {
    start: start,
    line: setLine,
    title: setTitle,
    icon: (address) => {
      const image = add(inner, "up-icon", "img") as HTMLImageElement;
      image.alt = "";
      image.onload = () => {
        image.classList.add("on");
        own.classList.add("off");
      };
      image.src = address;
    },
    tiles: (count) => {
      target = Math.max(target, Math.min(TILES.length, count));
      pump();
    },
    done: (newTitle, newLine, then) => {
      target = TILES.length;
      full = () => {
        lower();
        if (newTitle !== null) setTitle(newTitle);
        if (newLine !== null) setLine(newLine);
        note.classList.remove("on");
        later(320, () => {
          inner.classList.add("up-beat");
          tiles.forEach((tile, i) => {
            later(i * 60, () => {
              const block = tile.firstChild as HTMLElement;
              block.style.cssText = "background:" + TILES[i];
              block.className = "up-hop";
            });
          });
        });
        later(2700, then);
      };
      pump();
    },
    fail: (text, newTitle, list) => {
      failed = true;
      if (landed < TILES.length) {
        tiles[landed].className = "";
        settle(tiles[landed].firstChild as HTMLElement);
      }
      lower();
      setTitle(newTitle);
      setLine(text);
      note.classList.remove("on");
      list.forEach((button) => {
        add(buttons, "up-btn", "span").textContent = button.label;
      });
      later(500, () => {
        row.classList.add("off");
      });
      later(720, () => {
        acts = list.map((button) => button.act);
        doze();
        focus(0);
        buttons.classList.add("on");
      });
      // Once all that has come in, the page under it is drawn again while nothing moves: going
      // back to it then only moves the screen away.
      later(1300, () => {
        cover(false);
      });
    },
    leave: (to, then) => {
      listen(false);
      cover(false);
      [title, line, note, buttons].forEach((element) => {
        element.classList.remove("on");
      });
      row.classList.add("off");
      later(150, () => {
        if (to) mark.style.transform = at(to);
        else mark.style.opacity = "0";
        ground.classList.add("off");
      });
      later(800, () => {
        remove();
        if (then) then();
      });
    },
    remove: remove
  };
}
