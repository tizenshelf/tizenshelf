// The screen kit: the small set of components every screen uses so they look and behave alike.
//
//   At          absolute box on the 1920x1080 frame; mirrors in right-to-left. Put x on grid lines
//               (colX) and panels at hang(x, w, padding).
//   Label       one line of text: an ellipsis at rest, a marquee while its Focusable is focused.
//   FitText     a one-line heading that steps its size down to fit, then wraps, then ends in "...".
//   Button      primary (white plate, yellow when focused) or secondary (overlay plate), focus ring + lift.
//   Panel       a raised surface: step 1 control (overlay), 2 panel (raised), 3 media (ground).
//   LineRoundel the category letter in its line colour.
//   MetaLine    the 24 px muted line under a name: roundel+category, trust badge, author, versions.
//   Badge       the trust ladder: Verified green, Reviewed white, Community muted.
//   AppIcon     the app's own icon once the store keeps it; a gradient + glyph or letter until then.
//   Ambient     the ambient field behind a hero, from the app's own art colour.
//   Empty       a screen with nothing to show: what happened, what to do, and buttons to do it.
// Written for TizenShelf (GPL-3.0).

import { h, type ComponentChildren, type VNode } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { Focusable } from "./focusable";
import { Icon, type IconName } from "./icons";
import { isRtl, t } from "./i18n";
import { FRAME, colX, colors, lines, mirrorX, radius, shadows, spanW } from "./tokens";

type Style = Record<string, string | number>;

export interface AtProps {
  x: number;
  y: number;
  w?: number;
  h?: number;
  class?: string;
  style?: Style;
  children?: ComponentChildren;
  /** Marks the box for the alignment check: its left (right in RTL) edge must be on a grid line. */
  grid?: boolean;
}
/** An absolutely placed box. `x` is the left edge in left-to-right coordinates; right-to-left mirrors it. */
export function At(props: AtProps): VNode {
  const style: Style = { position: "absolute", top: props.y };
  if (props.w !== undefined) style.width = props.w;
  if (props.h !== undefined) style.height = props.h;
  if (isRtl()) {
    if (props.w !== undefined) style.left = mirrorX(props.x, props.w);
    else style.right = props.x;
  } else {
    style.left = props.x;
  }
  return (
    <div
      class={props.class}
      style={{ ...style, ...props.style }}
      data-grid={props.grid ? "1" : undefined}
    >
      {props.children}
    </div>
  );
}

/** One line of text: an ellipsis when it does not fit, scrolled in full while focused (focusable.tsx). */
/** `isolate`: text from the catalog, which may run left to right inside a right-to-left page. */
export function Label(props: { text: string; class?: string; isolate?: boolean }): VNode {
  return (
    <span class={"os-mq" + (props.class ? " " + props.class : "")}>
      <span>{props.isolate ? <bdi>{props.text}</bdi> : props.text}</span>
    </span>
  );
}

/** Sets `el`'s size and wrapping as FitText describes. */
function fit(el: HTMLElement, min: number, lines: number): void {
  const style = el.style as unknown as Record<string, string>;
  style.fontSize = "";
  style.whiteSpace = "";
  style.display = "";
  style.webkitLineClamp = "";
  style.webkitBoxOrient = "";
  const max = parseFloat(getComputedStyle(el).fontSize);
  const least = max * min;
  // The size is the largest of max, max - 4, max - 8 ... (down to `least`) at which the text fits.
  // Each look at the width lays the page out again, so it starts near the answer (the text's width
  // follows its size) instead of trying every step from the top.
  const over = (): boolean => el.scrollWidth > el.clientWidth + 1;
  const step = (n: number): number => Math.max(least, max - 4 * n);
  if (over()) {
    let n = Math.max(1, Math.floor((max * (1 - el.clientWidth / el.scrollWidth)) / 4));
    const at = (k: number): boolean => {
      style.fontSize = String(step(k)) + "px";
      return over();
    };
    if (at(n)) {
      while (step(n) > least && at(n + 1)) n += 1;
      if (step(n) > least) n += 1;
    } else {
      while (n > 1 && !at(n - 1)) n -= 1;
    }
    style.fontSize = String(step(n)) + "px";
  }
  if (over() && lines > 1) {
    style.whiteSpace = "normal";
    style.display = "-webkit-box";
    style.webkitLineClamp = String(lines);
    style.webkitBoxOrient = "vertical";
  }
}

/**
 * A heading on one line at its stylesheet size; when the text does not fit, the size steps down to
 * `min` times that size, then the text wraps onto up to `lines` lines and ends in an ellipsis
 * (a truncation the layout check accepts: the box is marked data-trunc).
 */
export function FitText(props: {
  tag: "h1" | "h2" | "div";
  text: string;
  class?: string;
  min: number;
  lines: number;
}): VNode {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (ref.current) fit(ref.current, props.min, props.lines);
  });
  return h(props.tag, { ref: ref, class: props.class, "data-trunc": "1" } as object, props.text);
}

export interface ButtonProps {
  id: string;
  label: string;
  kind?: "primary" | "secondary";
  icon?: IconName;
  group?: string;
  initial?: boolean;
  onSelect?: () => void;
}
/** 76 px high, 20 px radius. Primary: `text` plate, `focus` plate when focused. Secondary: `overlay` plate. */
export function Button(props: ButtonProps): VNode {
  return (
    <Focusable
      id={props.id}
      group={props.group}
      initial={props.initial}
      onSelect={props.onSelect}
      class={"os-btn" + (props.kind === "secondary" ? "" : " pri")}
    >
      {props.icon ? <Icon name={props.icon} size={30} /> : null}
      <Label text={props.label} />
    </Focusable>
  );
}

export interface PanelProps extends Partial<Pick<AtProps, "x" | "y" | "w" | "h" | "grid">> {
  /** 1 control (overlay), 2 panel (raised, default), 3 media (ground). */
  step?: 1 | 2 | 3;
  /** r-l 28 (default), r-m 20, r-s 12, r-strip 24. */
  corner?: "l" | "m" | "s" | "strip";
  class?: string;
  style?: Style;
  children?: ComponentChildren;
}
/** A surface with elevation. Pass x and y to place it on the frame, or leave them out to flow. */
export function Panel(props: PanelProps): VNode {
  const step = props.step ?? 2;
  const r =
    props.corner === "m"
      ? radius.m
      : props.corner === "s"
        ? radius.s
        : props.corner === "strip"
          ? radius.strip
          : radius.l;
  const style: Style = {
    background: step === 1 ? colors.overlay : step === 2 ? colors.raised : colors.ground,
    borderRadius: r,
    boxShadow: step === 1 ? shadows.control : step === 2 ? shadows.panel : shadows.media,
    ...props.style
  };
  if (props.x === undefined || props.y === undefined) {
    return (
      <div class={props.class} style={style}>
        {props.children}
      </div>
    );
  }
  return (
    <At
      x={props.x}
      y={props.y}
      w={props.w}
      h={props.h}
      class={props.class}
      style={style}
      grid={props.grid}
    >
      {props.children}
    </At>
  );
}

/** The filled category roundel; the letter is the primary code, the colour the second. */
export function LineRoundel(props: { category: string; size?: number }): VNode {
  const line = lines[props.category] ?? { letter: "?", color: colors.muted };
  const size = props.size ?? 36;
  return (
    <span
      class="os-line"
      style={{
        width: size,
        height: size,
        background: line.color,
        fontSize: Math.round(size * 0.56),
        lineHeight: String(size) + "px"
      }}
    >
      {line.letter}
    </span>
  );
}

const BADGES: Record<string, { icon: IconName; key: string; color: string }> = {
  verified: { icon: "shieldok", key: "common.verified", color: colors.ok },
  reviewed: { icon: "shield", key: "common.reviewed", color: colors.text },
  community: { icon: "shield", key: "common.community", color: colors.muted }
};
export function Badge(props: { badge: string }): VNode {
  const b = BADGES[props.badge] ?? BADGES.community;
  return (
    <span class="os-badge" style={{ color: b.color }}>
      <Icon name={b.icon} size={28} />
      <span>{t(b.key)}</span>
    </span>
  );
}

/**
 * The meta line: category roundel + name, trust badge, then plain text items (author, version).
 * No dots between items: the 30 px gap separates them. Pass `category` and `badge` as catalog ids.
 */
export function MetaLine(props: {
  category?: string;
  badge?: string;
  items?: (string | VNode)[];
}): VNode {
  return (
    <div class="os-meta">
      {props.category ? (
        <span>
          <LineRoundel category={props.category} />
          <span>{t("common." + props.category)}</span>
        </span>
      ) : null}
      {props.badge ? <Badge badge={props.badge} /> : null}
      {(props.items ?? []).map((item, i) => (
        // the last items (author, kind) give way first: an ellipsis (the app page has them in full)
        <span key={i} class="os-meta-x" data-trunc="1">
          {item}
        </span>
      ))}
    </div>
  );
}

const ICON_GRADIENTS = [
  ["#ff6a4f", "#d0221f"],
  ["#3a2873", "#120b28"],
  ["#2a8cc4", "#0c2f4d"],
  ["#6f3a8f", "#311845"],
  ["#ff8a3d", "#b23a17"],
  ["#2f9e6e", "#124a35"],
  ["#497cfd", "#162a73"],
  ["#da83be", "#6d2a57"]
];
function hash(text: string): number {
  let n = 0;
  for (let i = 0; i < text.length; i += 1) n = (n * 31 + text.charCodeAt(i)) % 2147483647;
  return n;
}
// Entry id -> address of its kept icon; the page and the phone page set it from each new state.
let iconSources: Record<string, string> = {};
/** Where each app's kept icon is served; an app left out shows its letter tile. */
export function setIconSources(map: Record<string, string>): void {
  iconSources = map;
}

/**
 * The app's own icon when the store keeps it; otherwise a gradient picked from the id with the
 * app's first letter (or `glyph` from the sprite).
 */
export function AppIcon(props: {
  id: string;
  name: string;
  size: number;
  glyph?: IconName;
  src?: string;
}): VNode {
  const g = ICON_GRADIENTS[hash(props.id) % ICON_GRADIENTS.length];
  const src = props.src ?? iconSources[props.id];
  const style: Style = {
    width: props.size,
    height: props.size,
    borderRadius: Math.round(props.size * 0.22),
    background: src
      ? "url(" + src + ") center/cover"
      : "linear-gradient(155deg," + g[0] + "," + g[1] + ")",
    boxShadow: shadows.icon
  };
  return (
    <div class="os-appicon" style={style}>
      {src ? null : props.glyph ? (
        <Icon name={props.glyph} size={Math.round(props.size * 0.56)} />
      ) : (
        <span style={{ fontSize: Math.round(props.size * 0.5) }}>
          {props.name.charAt(0).toUpperCase()}
        </span>
      )}
    </div>
  );
}

/** The ambient field: `color` is the featured app's art colour as "r,g,b". Home variant or app-page variant. */
export function Ambient(props: { color: string; variant?: "home" | "app" }): VNode {
  const a1 = "rgba(" + props.color + ",.30)";
  const a2 = "rgba(240,150,90,.14)";
  const bg =
    props.variant === "app"
      ? "radial-gradient(ellipse 820px 620px at 300px 160px," +
        a1 +
        ",transparent 72%),radial-gradient(ellipse 760px 520px at 1500px 260px," +
        a2 +
        ",transparent 72%)"
      : "radial-gradient(ellipse 900px 640px at 1420px 300px," +
        a1 +
        ",transparent 72%),radial-gradient(ellipse 760px 420px at 1760px 40px," +
        a2 +
        ",transparent 70%),radial-gradient(ellipse 620px 420px at 700px 120px," +
        a2 +
        ",transparent 75%)";
  return (
    <div class="os-amb" style={{ background: bg, width: FRAME.w, height: 760 }}>
      <div class="os-amb-fade" />
    </div>
  );
}

/**
 * Never a blank screen: says why there is nothing, and gives focus a button that leads somewhere.
 * `status` goes under the buttons (what a pressed button is doing), so they never move.
 */
export function Empty(props: {
  title: string;
  lead: string;
  children: ComponentChildren;
  status?: ComponentChildren;
}): VNode {
  return (
    <At x={colX(0)} y={200} w={spanW(8)} grid class="os-empty">
      <h1>{props.title}</h1>
      <p>{props.lead}</p>
      <div class="os-acts">{props.children}</div>
      {props.status}
    </At>
  );
}
