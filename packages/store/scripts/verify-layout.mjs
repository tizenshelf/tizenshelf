// SPDX-License-Identifier: GPL-3.0-only
// The in-page layout checks of verify-screens.mjs. `measure` and `scrollRegions` run inside the page
// (passed as source text), so they use nothing from outside their own body. All boxes are converted
// to frame pixels (the 1920x1080 design frame), whatever the window size.
//
//   text     text outside its box or spilling out of the box it sits in, or cut off by a box that
//            hides overflow, unless it is a deliberate truncation: an ellipsis on a marquee label
//            (.os-mq, read in full when focused) or a box marked data-trunc (a summary whose full
//            text is on another screen), or a card in view without its name
//   overlap  sibling boxes that both carry text overlapping each other, and two pictures (app
//            icons, images) that do not overlap but stand less than 8 px apart
//   panel    text or a surface (a box with a fill or a shadow) reaching past the surface it sits on
//            (a box marked data-layer, like a count badge or a notice, may hang over it)
//   safe     text and icons outside the safe area, the frame outside the window
//   grid     [data-grid] boxes whose start edge is not on a grid line
//   white    a white fill wider than 400 px on anything but a button or a tab: a slab, not focus
//   states   an open item ([data-open]: a pane's row, the open tab, a chosen filter) with a plate,
//            a sibling at rest with words as white as the open one's,
//            or without full-white words, or a focused row, tab or filter without its plate
//            Labels inside [data-whole] (the Settings list) show in full at rest in every shipped
//            language (cfg.whole: all but the pseudo language), with no ellipsis to read them by.
//            A scrolled area ([data-scroll] with data-off) fades its top edge where a line crosses it.
// Panel and safe-area checks look at the part of a box that shows (boxes that hide overflow cut the
// rest). Content hidden inside a scroll region ([data-scroll]) is not "cut off": verify-screens.mjs
// scrolls each region with the D-pad (scrollRegions lists them) and fails when the end cannot be
// reached or no hint (.os-more next to the region, or the box its data-hint selector names) shows
// while content is below.

export function measure(cfg) {
  var out = { text: [], overlap: [], panel: [], safe: [], grid: [], white: [], states: [] };
  var frame = document.querySelector(".os-frame");
  if (!frame) return out;
  var fr = frame.getBoundingClientRect();
  var k = fr.width / 1920;
  if (
    fr.left < -1 ||
    fr.top < -1 ||
    fr.right > window.innerWidth + 1 ||
    fr.bottom > window.innerHeight + 1
  )
    out.safe.push(
      "frame does not fit the " + window.innerWidth + "x" + window.innerHeight + " window"
    );
  function box(r) {
    return {
      l: (r.left - fr.left) / k,
      t: (r.top - fr.top) / k,
      r: (r.right - fr.left) / k,
      b: (r.bottom - fr.top) / k
    };
  }
  function label(el) {
    var cls = typeof el.className === "string" ? el.className.trim().split(/\s+/).join(".") : "";
    return (
      el.tagName.toLowerCase() +
      (cls ? "." + cls : "") +
      ' "' +
      (el.textContent || "").trim().slice(0, 32) +
      '"'
    );
  }
  function where(b) {
    return "[" + [b.l, b.t, b.r, b.b].map(Math.round).join(",") + "]";
  }
  function shown(el) {
    var s = getComputedStyle(el);
    var r = el.getBoundingClientRect();
    return s.visibility !== "hidden" && s.display !== "none" && r.width > 0 && r.height > 0;
  }
  function inside(a, b, slack) {
    return a.l >= b.l - slack && a.r <= b.r + slack && a.t >= b.t - slack && a.b <= b.b + slack;
  }
  function ownText(el) {
    return Array.prototype.filter.call(el.childNodes, function (n) {
      return n.nodeType === 3 && n.textContent.trim();
    });
  }
  function textBox(nodes) {
    var range = document.createRange();
    var u = null;
    nodes.forEach(function (n) {
      range.selectNodeContents(n);
      Array.prototype.forEach.call(range.getClientRects(), function (r) {
        if (r.width === 0) return;
        var b = box(r);
        u = u
          ? {
              l: Math.min(u.l, b.l),
              t: Math.min(u.t, b.t),
              r: Math.max(u.r, b.r),
              b: Math.max(u.b, b.b)
            }
          : b;
      });
    });
    return u;
  }
  function clips(el) {
    var s = getComputedStyle(el);
    return s.overflowX !== "visible" || s.overflowY !== "visible";
  }
  function surface(el) {
    if (el === frame) return false;
    var s = getComputedStyle(el);
    var fill = s.backgroundColor !== "rgba(0, 0, 0, 0)" && s.backgroundColor !== "transparent";
    return (
      fill ||
      (s.backgroundImage !== "none" && !el.classList.contains("os-amb")) ||
      s.boxShadow !== "none"
    );
  }
  // A deliberate truncation: ellipsis (or a line clamp) on a marquee label or a data-trunc box.
  function truncationOk(el) {
    var s = getComputedStyle(el);
    if (cfg.whole && el.closest("[data-whole]") !== null) return false;
    var marked = el.classList.contains("os-mq") || el.closest("[data-trunc]") !== null;
    var dots = s.textOverflow === "ellipsis" || (s.webkitLineClamp && s.webkitLineClamp !== "none");
    return marked && dots;
  }

  // ---- grid ----
  // The direction the page rendered in, not the one asked for: "ar-sa" renders Arabic (code "ar").
  var rtl = document.documentElement.dir === "rtl";
  var lines = [];
  for (var n = 0; n <= 12; n += 1) {
    var x = cfg.grid.left + n * (cfg.grid.col + cfg.grid.gutter);
    lines.push(rtl ? 1920 - x : x);
    lines.push(rtl ? 1920 - x - cfg.grid.col : x + cfg.grid.col);
  }
  Array.prototype.forEach.call(document.querySelectorAll("[data-grid]"), function (el) {
    if (!shown(el)) return;
    var b = box(el.getBoundingClientRect());
    var edge = rtl ? b.r : b.l;
    var near = lines.some(function (l) {
      return Math.abs(l - edge) <= 1;
    });
    if (!near) out.grid.push(label(el) + " edge " + edge.toFixed(1));
  });

  var all = Array.prototype.filter.call(frame.querySelectorAll("*"), shown);
  var hasText = function (el) {
    return (el.textContent || "").trim() !== "";
  };
  function white(color) {
    var m = /rgba?\(([\d.]+), ([\d.]+), ([\d.]+)(?:, ([\d.]+))?\)/.exec(color);
    return m !== null && +m[1] >= 230 && +m[2] >= 230 && +m[3] >= 230 && (m[4] ? +m[4] : 1) >= 0.9;
  }
  all.forEach(function (el) {
    var b = box(el.getBoundingClientRect());
    if (
      b.r - b.l > 400 &&
      !el.classList.contains("os-btn") &&
      // a tab's pill is a button's plate too (a long label in a long language)
      !el.classList.contains("os-tab") &&
      !(el instanceof SVGElement) &&
      [null, ":before", ":after"].some(function (pseudo) {
        var st = getComputedStyle(el, pseudo);
        // a pseudo element's own width (a short mark at a row's start is not a slab)
        var w = pseudo ? parseFloat(st.width) : NaN;
        return white(st.backgroundColor) && !(w <= 400);
      })
    )
      out.white.push(label(el) + " " + where(b));
    var own = ownText(el);
    // (key art is a decorative image, alt="", that may run to the frame's edge, as a background)
    var media =
      (el.tagName === "IMG" && el.getAttribute("alt") !== "") ||
      el.tagName.toLowerCase() === "svg" ||
      el.classList.contains("os-appicon");
    // What of the box shows through the boxes above it that hide overflow (null: none of it).
    // (`own`: the box's own text, which its own overflow cuts too)
    var seen = function (r, own) {
      for (var c = own ? el : el.parentElement; r && c && c !== frame; c = c.parentElement) {
        if (!clips(c)) continue;
        var cb = box(c.getBoundingClientRect());
        r = {
          l: Math.max(r.l, cb.l),
          t: Math.max(r.t, cb.t),
          r: Math.min(r.r, cb.r),
          b: Math.min(r.b, cb.b)
        };
        if (r.r - r.l < 1 || r.b - r.t < 1) r = null;
      }
      return r;
    };

    // ---- text ----
    if (own.length) {
      var t = textBox(own);
      // a line across the top edge of a scrolled area, with no fade there: cut through its letters
      var area = el.closest('[data-scroll="1"]');
      if (t && area && Number(area.getAttribute("data-off") || 0) > 0) {
        var at = box(area.getBoundingClientRect()).t;
        var mask = getComputedStyle(area).webkitMaskImage || "none";
        var fades =
          mask.indexOf("to top") < 0 && /^linear-gradient\([^)]*rgba\(0, 0, 0, 0\)/.test(mask);
        if (t.t < at - 1 && t.b > at + 1 && !fades)
          out.text.push(label(el) + " cut at the top of a scrolled area " + where(t));
      }
      var truncated = el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight + 1;
      if (truncated && clips(el) && !truncationOk(el))
        out.text.push(label(el) + " cut off " + where(b));
      else if (t && !(truncated && truncationOk(el))) {
        var fs = parseFloat(getComputedStyle(el).fontSize) || 16;
        var sideways = t.l < b.l - 1 || t.r > b.r + 1;
        var down = t.t < b.t - fs * 0.3 || t.b > b.b + fs * 0.3;
        if (sideways || down)
          out.text.push(label(el) + " text outside its box " + where(t) + " in " + where(b));
        // spilling out of the box it sits in (into the next cell of a row, say); a box that hides
        // its overflow is the clip check's, one with no size of its own (absolute children) has no
        // edge to spill past
        var host = el.parentElement;
        var hb = host && host !== frame ? box(host.getBoundingClientRect()) : null;
        if (
          !sideways &&
          !down &&
          hb &&
          hb.r - hb.l > 0 &&
          hb.b - hb.t > 0 &&
          !clips(host) &&
          !el.closest("[data-layer]") &&
          getComputedStyle(host).display !== "inline" &&
          (t.l < hb.l - 1 || t.r > hb.r + 1 || t.t < hb.t - fs * 0.3 || t.b > hb.b + fs * 0.3)
        )
          out.text.push(label(el) + " text spills out of " + label(host) + " " + where(t));
        // cut off by a box above it that hides overflow (scroll regions excepted)
        for (var p = el.parentElement; p && p !== frame; p = p.parentElement) {
          if (p.hasAttribute("data-scroll")) break;
          if (clips(p) && !truncationOk(p) && !inside(t, box(p.getBoundingClientRect()), 1)) {
            out.text.push(label(el) + " cut off by " + label(p));
            break;
          }
          if (truncationOk(p)) break;
        }
      }
    }

    // ---- panel: text and surfaces stay on the surface they sit on ----
    var vb = seen(b);
    if ((own.length || surface(el) || media) && vb && !el.closest("[data-layer]")) {
      for (var a = el.parentElement; a && a !== frame; a = a.parentElement) {
        if (a.hasAttribute("data-scroll")) break;
        if (surface(a)) {
          if (!inside(vb, box(a.getBoundingClientRect()), 1.5))
            out.panel.push(
              label(el) +
                " " +
                where(vb) +
                " past " +
                label(a) +
                " " +
                where(box(a.getBoundingClientRect()))
            );
          break;
        }
      }
    }

    // ---- safe area ----
    var tb = own.length ? seen(textBox(own) || b, true) : seen(b);
    if ((own.length || media) && tb) {
      var inRail = el.closest(".os-rail") !== null;
      var left = inRail ? 0 : cfg.safe.left;
      var right = inRail ? 1920 : cfg.safe.right;
      if (
        tb.t < cfg.safe.top - 1 ||
        tb.b > cfg.safe.bottom + 1 ||
        tb.l < left - 1 ||
        tb.r > right + 1
      )
        out.safe.push(label(el) + " " + where(tb));
    }
  });

  // ---- text: a card whose picture is in view has its name in view (a name hidden for a row
  // that only peeks at the bottom edge must show once the row is on screen) ----
  Array.prototype.forEach.call(frame.querySelectorAll(".hm-card"), function (card) {
    var art = card.querySelector(".art");
    var name = card.querySelector(".lab");
    if (!art || !name || !shown(art)) return;
    if (!inside(box(art.getBoundingClientRect()), { l: 0, t: 0, r: 1920, b: 1080 }, 1)) return;
    if (
      !shown(name) ||
      !inside(box(name.getBoundingClientRect()), { l: 0, t: 0, r: 1920, b: 1080 }, 1)
    )
      out.text.push(label(card) + " is in view without its name");
  });

  // ---- overlap: children that carry text must not cover each other (any parent, even one with no
  // size of its own, like a screen whose boxes are all placed absolutely) ----
  Array.prototype.forEach.call(frame.querySelectorAll("*"), function (el) {
    var kids = Array.prototype.filter.call(el.children, function (c) {
      return shown(c) && hasText(c) && !c.hasAttribute("data-layer");
    });
    for (var i = 0; i < kids.length; i += 1) {
      var bi = box(kids[i].getBoundingClientRect());
      for (var j = i + 1; j < kids.length; j += 1) {
        var bj = box(kids[j].getBoundingClientRect());
        var w = Math.min(bi.r, bj.r) - Math.max(bi.l, bj.l);
        var h = Math.min(bi.b, bj.b) - Math.max(bi.t, bj.t);
        if (w > 2 && h > 2) out.overlap.push(label(kids[i]) + " covers " + label(kids[j]));
      }
    }
  });

  // ---- overlap: two pictures (app icons, images) side by side or one over the other keep 8 px
  // apart; icons with no gap read as one block, and a focus plate cuts through their corners ----
  var pics = Array.prototype.filter
    .call(frame.querySelectorAll(".os-appicon,img"), function (el) {
      // (the backdrop's pictures lie under everything)
      return shown(el) && !el.closest(".os-bd");
    })
    .map(function (el) {
      return { el: el, b: box(el.getBoundingClientRect()) };
    });
  for (var p = 0; p < pics.length; p += 1) {
    for (var q = p + 1; q < pics.length; q += 1) {
      var a = pics[p].b;
      var c = pics[q].b;
      var gap = Math.max(
        Math.max(a.l, c.l) - Math.min(a.r, c.r),
        Math.max(a.t, c.t) - Math.min(a.b, c.b)
      );
      if (gap >= 0 && gap < 8)
        out.overlap.push(
          label(pics[p].el) +
            " and " +
            label(pics[q].el) +
            " " +
            String(Math.round(gap)) +
            " px apart"
        );
    }
  }

  // ---- states ----
  // An open item (a pane's row, the open tab, the chosen filter) shows full-white words and no
  // plate; the focused one of those kinds has its plate. Open and focused never look alike.
  var alpha = function (color) {
    var m = /rgba?\(([\d.]+), ([\d.]+), ([\d.]+)(?:, ([\d.]+))?\)/.exec(color);
    return m ? (m[4] ? +m[4] : 1) : 0;
  };
  var plated = function (el) {
    return [null, ":before", ":after"].some(function (pseudo) {
      var st = getComputedStyle(el, pseudo);
      if (pseudo && (st.content === "none" || st.content === "normal")) return false;
      if (pseudo && parseFloat(st.width) < el.offsetWidth / 2) return false;
      return alpha(st.backgroundColor) >= 0.1 && +st.opacity > 0.05;
    });
  };
  Array.prototype.forEach.call(frame.querySelectorAll("[data-open]"), function (el) {
    // its siblings at rest (neither open nor focused) have muted words: white is for open
    Array.prototype.forEach.call(el.parentNode.children, function (o) {
      if (o === el || o.hasAttribute("data-open") || o.classList.contains("f")) return;
      if (o.id.indexOf("f-") !== 0 || !white(getComputedStyle(o).color)) return;
      out.states.push(label(o) + " is at rest with full-white words, as the open one");
    });
    if (el.classList.contains("f")) return;
    if (plated(el)) out.states.push(label(el) + " is open and wears a plate, as focus does");
    if (!white(getComputedStyle(el).color))
      out.states.push(label(el) + " is open without full-white words");
  });
  Array.prototype.forEach.call(frame.querySelectorAll(".os-li.f,.os-tab.f,.ma-f.f"), function (el) {
    if (!plated(el)) out.states.push(label(el) + " has the focus without its plate");
  });
  return out;
}

/**
 * The scroll regions whose content is longer than their viewport: index, the focus id to start
 * from, whether the end is in view and whether the "more" hint shows. Run again after each key.
 */
/**
 * The focused element's lift, as drawn (run with the lift on, once nothing moves): the box it and
 * its plates (:before, :after) take when scaled about their centre, against every box above it
 * that hides overflow. Returns what cuts it off, or "" when nothing does.
 */
export function liftCut() {
  var el = document.querySelector(".os-frame .f");
  if (!el) return "";
  var scale = function (t) {
    var m = /^matrix\(([^,]+),[^,]+,[^,]+,([^,]+)/.exec(t || "");
    return m ? Math.max(Number(m[1]), Number(m[2])) : 1;
  };
  var k = Math.max(
    1,
    scale(getComputedStyle(el, ":before").transform),
    scale(getComputedStyle(el, ":after").transform)
  );
  // (the element's own transform is in its client rectangle already)
  var r = el.getBoundingClientRect();
  var dx = (r.width * (k - 1)) / 2;
  var dy = (r.height * (k - 1)) / 2;
  for (var p = el.parentElement; p && !p.classList.contains("os-frame"); p = p.parentElement) {
    var s = getComputedStyle(p);
    if (s.overflowX === "visible" && s.overflowY === "visible") continue;
    var c = p.getBoundingClientRect();
    // an item longer than the box that clips it (a section of text read by scrolling) cannot be in
    // it whole that way: only its other sides are checked
    var across = r.width + 2 * dx <= c.width + 2;
    var down = r.height + 2 * dy <= c.height + 2;
    if (
      (across && (r.left - dx < c.left - 1 || r.right + dx > c.right + 1)) ||
      (down && (r.top - dy < c.top - 1 || r.bottom + dy > c.bottom + 1))
    )
      return (el.id || el.className) + " cut off by " + (p.id || p.className);
  }
  return "";
}

/**
 * Each card drawn as an icon on its field (art.tsx marks them "fld"), measured as drawn: the mean
 * colour of the icon's outline (its pixels 2 to 4 % of its size in from the field, as field.ts
 * takes it) against the field beside the icon, as a WCAG contrast ratio. Returns the cards under
 * 3:1, as "<id> <ratio>".
 */
export function artContrast() {
  var lum = function (c) {
    var f = function (v) {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
  };
  var out = [];
  var tiles = document.querySelectorAll("img.os-art.fld, canvas.os-art.fld");
  for (var t = 0; t < tiles.length; t += 1) {
    var el = tiles[t];
    var w = el.naturalWidth || el.width;
    var h = el.naturalHeight || el.height;
    var cv = document.createElement("canvas");
    cv.width = w;
    cv.height = h;
    var c = cv.getContext("2d");
    c.drawImage(el, 0, 0);
    var d;
    try {
      d = c.getImageData(0, 0, w, h).data;
    } catch {
      continue;
    }
    var px = function (x, y) {
      var i = (y * w + x) * 4;
      return [d[i], d[i + 1], d[i + 2]];
    };
    // the icon: two thirds of the tile's height, centred (art.tsx)
    var s = Math.round((h * 2) / 3);
    var x0 = Math.round((w - s) / 2);
    var y0 = Math.round((h - s) / 2);
    // the field beside the icon, along its middle third
    var f = [0, 0, 0];
    var n = 0;
    for (var y = y0 + Math.round(s / 3); y < y0 + Math.round((2 * s) / 3); y += 1)
      for (var x = x0 - 24; x < x0 - 8; x += 1) {
        var p = px(x, y);
        f[0] += p[0];
        f[1] += p[1];
        f[2] += p[2];
        n += 1;
      }
    f = [f[0] / n, f[1] / n, f[2] / n];
    // the field: pixels like it reached from outside the icon's box or from a patch of it inside (a
    // hole through the icon); a pixel or two like it inside, as where a letter blends into its
    // tile, is the icon's own
    var like = function (x, y) {
      var q = px(x, y);
      return Math.max(Math.abs(q[0] - f[0]), Math.abs(q[1] - f[1]), Math.abs(q[2] - f[2])) <= 10;
    };
    var patch = function (x, y) {
      for (var py = -2; py <= 2; py += 1)
        for (var qx = -2; qx <= 2; qx += 1) if (!like(x + qx, y + py)) return false;
      return true;
    };
    var seen = new Uint8Array(s * s);
    var todo = [];
    for (var e = 0; e < s; e += 1)
      todo.push([x0 + e, y0], [x0 + e, y0 + s - 1], [x0, y0 + e], [x0 + s - 1, y0 + e]);
    for (var hy = y0 + 2; hy < y0 + s - 2; hy += 2)
      for (var hx = x0 + 2; hx < x0 + s - 2; hx += 2) if (patch(hx, hy)) todo.push([hx, hy]);
    while (todo.length) {
      var at = todo.pop();
      var j = (at[1] - y0) * s + (at[0] - x0);
      if (
        at[0] < x0 ||
        at[1] < y0 ||
        at[0] >= x0 + s ||
        at[1] >= y0 + s ||
        seen[j] ||
        !like(at[0], at[1])
      )
        continue;
      seen[j] = 1;
      todo.push([at[0] + 1, at[1]], [at[0] - 1, at[1]], [at[0], at[1] + 1], [at[0], at[1] - 1]);
    }
    var field = function (x, y) {
      if (x < x0 || y < y0 || x >= x0 + s || y >= y0 + s) return true;
      return seen[(y - y0) * s + (x - x0)] === 1;
    };
    var lo = Math.max(1, Math.round(s / 48));
    var hi = Math.max(lo + 1, Math.round(s / 24));
    var sum = [0, 0, 0];
    var k = 0;
    for (var yy = y0; yy < y0 + s; yy += 1)
      for (var xx = x0; xx < x0 + s; xx += 1) {
        if (field(xx, yy)) continue;
        // the outline, as field.ts takes it: 2 to 4 % of the icon's size in from the field
        var depth = hi + 1;
        for (var dy = -hi; dy <= hi; dy += 1)
          for (var dx = -hi; dx <= hi; dx += 1)
            if (field(xx + dx, yy + dy))
              depth = Math.min(depth, Math.max(Math.abs(dx), Math.abs(dy)));
        if (depth < lo || depth > hi) continue;
        var q = px(xx, yy);
        sum[0] += q[0];
        sum[1] += q[1];
        sum[2] += q[2];
        k += 1;
      }
    var box = el.closest("[id^='f-']");
    var name = box ? box.id.slice(2) : "card " + t;
    if (k === 0) {
      out.push(name + " shows no icon");
      continue;
    }
    var a = lum([sum[0] / k, sum[1] / k, sum[2] / k]);
    var b = lum(f);
    var ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    if (ratio < 3) out.push(name + " " + ratio.toFixed(2));
  }
  return out;
}

export function scrollRegions() {
  var out = [];
  Array.prototype.forEach.call(document.querySelectorAll("[data-scroll]"), function (el, index) {
    var v = el.getBoundingClientRect();
    var bottom = -Infinity;
    Array.prototype.forEach.call(el.querySelectorAll("*"), function (d) {
      var r = d.getBoundingClientRect();
      if (r.height > 0 && (d.textContent || "").trim()) bottom = Math.max(bottom, r.bottom);
    });
    var first = el.closest('[id^="f-"]') || el.querySelector('[id^="f-"]');
    var hint =
      el.parentElement.querySelector(".os-more") ||
      document.querySelector(el.getAttribute("data-hint") || ".os-none");
    var shownHint =
      hint !== null &&
      getComputedStyle(hint).visibility !== "hidden" &&
      getComputedStyle(hint).display !== "none";
    var cur = document.querySelector(".f");
    out.push({
      index: index,
      long: bottom > v.bottom + 1,
      atEnd: bottom <= v.bottom + 1,
      hint: shownHint,
      start: first ? first.id.slice(2) : null,
      focusInside: cur !== null && (el.contains(cur) || cur.contains(el))
    });
  });
  return out;
}

// Where a control's first line of text is in the control, and how tall: a label must not move or
// grow when its control takes the focus (the plate behind it lifts, the words stay). Measured from
// the control's box, so a row that scrolls into view is no move; a control that is itself
// transformed moves its words, so its transform is given too.
export function labelAt(id) {
  var el = document.getElementById(id);
  if (!el || !el.offsetHeight) return null;
  var walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
  // a letter tile's letter is part of the icon, which lifts with it; the words come after it
  var skip = function (n) {
    return !n.nodeValue.trim() || n.parentNode.closest(".os-appicon") !== null;
  };
  var node = walk.nextNode();
  while (node && skip(node)) node = walk.nextNode();
  if (!node) return null;
  var range = document.createRange();
  range.selectNodeContents(node);
  var t = range.getBoundingClientRect();
  var b = el.getBoundingClientRect();
  var lift = getComputedStyle(el).transform;
  return t.height ? { y: t.top - b.top, h: t.height, lift: lift === "none" ? "" : lift } : null;
}

/**
 * Room around the focused item `id`'s plate, lifted as it is drawn: at least `min` px to every
 * other focusable item and to the edge of the surface it sits on (the nearest box under it with a
 * fill or a shadow: the bar's track, a panel, a sheet). Returns what is nearer, or "".
 */
/** Room a lifted key keeps to its neighbour keys inside the keyboard's grid (px). */
export const KEY_ROOM = 6;

export function plateRoom(id, min, keyRoom) {
  var el = document.getElementById(id);
  var frame = document.querySelector(".os-frame");
  if (!el || !frame) return "";
  var k0 = frame.getBoundingClientRect().width / 1920;
  // the lift across and down (a wide key grows less across than down)
  var scale = function (t, axis) {
    var m = /^matrix\(([^,]+),[^,]+,[^,]+,([^,]+)/.exec(t || "");
    return m ? Number(m[axis]) : 1;
  };
  var lift = function (axis) {
    return Math.max(
      1,
      scale(getComputedStyle(el, ":before").transform, axis),
      scale(getComputedStyle(el, ":after").transform, axis)
    );
  };
  var kx = lift(1);
  var ky = lift(2);
  // drawn on top where it stands (not under a sheet or a full screen picture)
  var top = function (e) {
    var q = e.getBoundingClientRect();
    var hit = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2);
    return hit !== null && (e.contains(hit) || hit.contains(e));
  };
  if (!top(el)) return "";
  var r = el.getBoundingClientRect();
  var dx = (r.width * (kx - 1)) / 2;
  var dy = (r.height * (ky - 1)) / 2;
  var a = { l: r.left - dx, t: r.top - dy, r: r.right + dx, b: r.bottom + dy };
  var name = function (e) {
    return e.id || e.className;
  };
  // what a neighbour shows at rest: its box when it has a fill or a shadow (a key's cap, a card),
  // else its words and pictures (a tab or a row is only its words until it has the focus)
  var shows = function (e, pseudo) {
    var st = getComputedStyle(e, pseudo);
    if (pseudo && (st.content === "none" || st.content === "normal")) return false;
    // a short mark (an open tab's line) is not a plate
    if (pseudo && parseFloat(st.width) < e.offsetWidth / 2) return false;
    var fill = /rgba?\(/.test(st.backgroundColor) && !/, 0\)$/.test(st.backgroundColor);
    return +st.opacity > 0.05 && (fill || st.boxShadow !== "none" || st.backgroundImage !== "none");
  };
  var extent = function (o) {
    if (shows(o, null) || shows(o, ":before") || shows(o, ":after"))
      return o.getBoundingClientRect();
    var u = null;
    var add = function (q) {
      if (q.width <= 0 || q.height <= 0) return;
      u = u
        ? {
            left: Math.min(u.left, q.left),
            top: Math.min(u.top, q.top),
            right: Math.max(u.right, q.right),
            bottom: Math.max(u.bottom, q.bottom)
          }
        : { left: q.left, top: q.top, right: q.right, bottom: q.bottom };
    };
    var walk = document.createTreeWalker(o, NodeFilter.SHOW_TEXT);
    for (var n = walk.nextNode(); n; n = walk.nextNode()) {
      if (!n.nodeValue.trim()) continue;
      var range = document.createRange();
      range.selectNodeContents(n);
      // (a label cut with an ellipsis: only what shows, inside the item's box)
      var q = range.getBoundingClientRect();
      var box = o.getBoundingClientRect();
      add({
        left: Math.max(q.left, box.left),
        top: q.top,
        right: Math.min(q.right, box.right),
        bottom: q.bottom,
        width: Math.min(q.right, box.right) - Math.max(q.left, box.left),
        height: q.height
      });
    }
    Array.prototype.forEach.call(o.querySelectorAll("img,svg,canvas"), function (m) {
      add(m.getBoundingClientRect());
    });
    return u;
  };
  var grid = el.closest(".sk-board");
  var out = [];
  var fr = frame.getBoundingClientRect();
  Array.prototype.forEach.call(frame.querySelectorAll('[id^="f-"]'), function (o) {
    if (o === el || o.contains(el) || el.contains(o)) return;
    var s = getComputedStyle(o);
    if (s.visibility === "hidden" || +s.opacity === 0 || o.offsetWidth === 0 || !top(o)) return;
    var b = extent(o);
    if (!b) return;
    if (b.right <= fr.left || b.left >= fr.right || b.bottom <= fr.top || b.top >= fr.bottom)
      return;
    var gx = Math.max(b.left - a.r, a.l - b.right);
    var gy = Math.max(b.top - a.b, a.t - b.bottom);
    var d = gx > 0 && gy > 0 ? Math.sqrt(gx * gx + gy * gy) : Math.max(gx, gy, 0);
    // the one exception: inside the keyboard's key grid (one dense control, read as a block) a
    // key keeps `keyRoom` to its neighbour keys; `min` holds for the grid against the rest
    var need = grid && grid.contains(o) ? keyRoom : min;
    if (d / k0 < need - 0.5) out.push(name(el) + " " + (d / k0).toFixed(1) + " px from " + name(o));
  });
  for (var p = el.parentElement; p && p !== frame; p = p.parentElement) {
    var st = getComputedStyle(p);
    var fill = /rgba?\(/.test(st.backgroundColor) && !/, 0\)$/.test(st.backgroundColor);
    if (!fill && st.boxShadow === "none") continue;
    var c = p.getBoundingClientRect();
    var e = Math.min(a.l - c.left, c.right - a.r, a.t - c.top, c.bottom - a.b) / k0;
    if (e < min - 0.5) out.push(name(el) + " " + e.toFixed(1) + " px from the edge of " + name(p));
    break;
  }
  return out.join("; ");
}
