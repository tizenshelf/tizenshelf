// SPDX-License-Identifier: GPL-3.0-only
// The in-page layout checks of verify-screens.mjs. `measure` and `scrollRegions` run inside the page
// (passed as source text), so they use nothing from outside their own body. All boxes are converted
// to frame pixels (the 1920x1080 design frame), whatever the window size.
//
//   text     text outside its box or spilling out of the box it sits in, or cut off by a box that
//            hides overflow, unless it is a deliberate truncation: an ellipsis on a marquee label
//            (.os-mq, read in full when focused) or a box marked data-trunc (a summary whose full
//            text is on another screen), or a card in view without its name
//   ink      letters whose top or bottom is cut by a box that hides overflow: another script is
//            taller than the Latin line that the box was made for
//   tile     the line under a tile's name (what the app is, or how it stands with it) cut at 100 %
//            in a shipped language (cfg.tile): the language needs a shorter word
//   heading  the letters of a row's heading less than 8 px over the ring of the focused card
//   line     the words of a running job less than 4 px over their progress line
//   overlap  sibling boxes that both carry text overlapping each other, and two pictures (app
//            icons, images) that do not overlap but stand less than 8 px apart
//   panel    text or a surface (a box with a fill or a shadow) reaching past the surface it sits on
//            (a box marked data-layer, like a count badge or a notice, may hang over it)
//   safe     text and icons outside the safe area, the frame outside the window
//   grid     [data-grid] boxes whose start edge is not on a grid line
//   white    a white fill wider than 400 px (1 px of room) on anything but a button or a tab: a
//            slab, not focus
//   states   an open item ([data-open]: a pane's row, the open tab, a chosen filter) with a plate,
//            a sibling at rest with words as white as the open one's (but in high contrast,
//            cfg.contrast, where every word is white and the open one has its mark),
//            or without full-white words, or with its line while the plate of the focus is in its
//            row, or a focused row, tab or filter without its plate
//            Labels inside [data-whole] (the Settings list) show in full at rest in every shipped
//            language (cfg.whole: all but the pseudo language), with no ellipsis to read them by.
//            A scrolled area ([data-scroll] with data-off) fades its top edge where a line crosses it.
// Panel and safe-area checks look at the part of a box that shows (boxes that hide overflow cut the
// rest). Content hidden inside a scroll region ([data-scroll]) is not "cut off": verify-screens.mjs
// scrolls each region with the D-pad (scrollRegions lists them) and fails when the end cannot be
// reached or no hint (.os-more next to the region, or the box its data-hint selector names) shows
// while content is below.

export function measure(cfg) {
  var out = {
    text: [],
    ink: [],
    tile: [],
    heading: [],
    line: [],
    overlap: [],
    panel: [],
    safe: [],
    grid: [],
    white: [],
    states: []
  };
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
    // (.os-sr: words for the TV's Voice Guide alone, kept off the screen; data-held: Home, waiting
    // beside the frame under another screen; the names under Home's strips, home-tiles.tsx)
    return (
      s.visibility !== "hidden" &&
      s.display !== "none" &&
      r.width > 0 &&
      r.height > 0 &&
      el.closest(".os-sr,[data-held]") === null &&
      (document.querySelector(".hm:not(.down) .hm-sh-c") === null ||
        el.closest(".hm-all h4,.hm-all .lab") === null)
    );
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
  // the drawn letters of a text, from its baseline up and down (px of the frame)
  var pen = document.createElement("canvas").getContext("2d");
  function inkOf(node, el) {
    var range = document.createRange();
    range.selectNodeContents(node);
    var rects = range.getClientRects();
    if (rects.length === 0) return null;
    var s = getComputedStyle(el);
    pen.font = [s.fontWeight, s.fontSize, s.fontFamily].join(" ");
    var m = pen.measureText(node.textContent.trim());
    var first = box(rects[0]);
    var last = box(rects[rects.length - 1]);
    // (a line's box is its first font's, whatever font draws the letters)
    var scale = (first.b - first.t) / (m.fontBoundingBoxAscent + m.fontBoundingBoxDescent);
    return {
      t: first.t + (m.fontBoundingBoxAscent - m.actualBoundingBoxAscent) * scale,
      b: last.t + (m.fontBoundingBoxAscent + m.actualBoundingBoxDescent) * scale
    };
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
      // (1 px of room: right to left at 1280x720, a box of 400 px reads as 400.00003)
      b.r - b.l > 401 &&
      // a slab has a height: the line that shows how far a download is has 4 px
      b.b - b.t > 8 &&
      !el.classList.contains("os-btn") &&
      // a tab's pill is a button's plate too (a long label in a long language)
      !el.classList.contains("os-tab") &&
      !el.parentNode.classList.contains("pl") &&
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
      // a box wholly outside the frame (held off it, drawing and all) is not shown
      var fb = box(frame.getBoundingClientRect());
      if (r && (r.r <= fb.l || r.l >= fb.r || r.b <= fb.t || r.t >= fb.b)) return null;
      for (var c = own ? el : el.parentElement; r && c && c !== frame; c = c.parentElement) {
        if (!clips(c)) continue;
        var cb = box(c.getBoundingClientRect());
        var cs = getComputedStyle(c);
        r = {
          l: Math.max(r.l, cb.l),
          t: Math.max(r.t, cb.t),
          r: Math.min(r.r, cb.r),
          // (the room under a line is not the line)
          b: Math.min(
            r.b,
            cb.b - (cs.textOverflow === "ellipsis" ? parseFloat(cs.paddingBottom) : 0)
          )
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
        // (the ground over its first px, a box of its own on a page; over a picture, a mask)
        var cover = getComputedStyle(area, ":before");
        var fades =
          (cover.content !== "none" && cover.display !== "none") ||
          area.querySelector(".os-sa-e.t") ||
          /^linear-gradient\(rgba\(0, 0, 0, 0\)/.test(getComputedStyle(area).webkitMaskImage);
        if (t.t < at - 1 && t.b > at + 1 && !fades)
          out.text.push(label(el) + " cut at the top of a scrolled area " + where(t));
      }
      // (the copy of a row's words shows only inside its plate, on purpose: plate.ts. Ink that the
      // plate's own edge cuts goes on outside it in the words below)
      var copy = el.closest(".pl-w");
      var pill = copy && box(copy.previousElementSibling.firstElementChild.getBoundingClientRect());
      own.forEach(function (node) {
        var ink = inkOf(node, el);
        for (var c = el; ink && c && c !== frame; c = c.parentElement) {
          if (c.hasAttribute("data-scroll")) break;
          if (getComputedStyle(c).display === "inline" || !clips(c)) continue;
          var cut = box(c.getBoundingClientRect());
          if (pill && copy.contains(c) && cut.t < pill.t + 0.5 && cut.b > pill.b - 0.5) continue;
          // (more than one line: those past the last that shows are left out as a whole)
          var under = c.scrollHeight > c.clientHeight + 1 ? 0 : ink.b - cut.b;
          if (cut.t - ink.t > 1 || under > 1) {
            out.ink.push(
              label(el) +
                " cut by " +
                Math.max(cut.t - ink.t, under).toFixed(1) +
                " px at the " +
                (cut.t - ink.t > 1 ? "top" : "bottom") +
                " of " +
                label(c)
            );
            break;
          }
        }
      });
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
        for (var p = copy ? null : el.parentElement; p && p !== frame; p = p.parentElement) {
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
      // (a strip shows a part of the next card at the frame's edge: the D-pad brings it in)
      var edge = el.closest('.os-rail,[data-scroll="x"]') !== null;
      var left = edge ? 0 : cfg.safe.left;
      var right = edge ? 1920 : cfg.safe.right;
      if (
        tb.t < cfg.safe.top - 1 ||
        tb.b > cfg.safe.bottom + 1 ||
        tb.l < left - 1 ||
        tb.r > right + 1
      )
        out.safe.push(label(el) + " " + where(tb));
    }
  });

  if (cfg.tile)
    Array.prototype.forEach.call(frame.querySelectorAll(".hm-card .cat .os-mq"), function (line) {
      if (shown(line) && line.scrollWidth > line.clientWidth)
        out.tile.push(label(line) + " " + line.scrollWidth + " px in " + line.clientWidth);
    });

  // ---- heading ----
  // (Search has two in one row: the apps of the catalog, and those from outside it)
  var lit = frame.querySelector(".hm-row .f .art");
  var overs = lit && shown(lit) ? lit.closest(".hm-row").querySelectorAll("h4") : [];
  Array.prototype.filter.call(overs, shown).forEach(function (over) {
    var card = box(lit.getBoundingClientRect());
    var edge = (8 * (card.r - card.l)) / lit.offsetWidth;
    var words = ownText(over);
    var line = textBox(words);
    if (line && line.l < card.r + edge && line.r > card.l - edge)
      words.forEach(function (node) {
        var room = card.t - edge - inkOf(node, over).b;
        if (room < 8) out.heading.push(label(over) + " " + room.toFixed(1) + " px over the ring");
      });
  });

  // ---- line ----
  Array.prototype.forEach.call(frame.querySelectorAll(".ap-line"), function (job) {
    if (!shown(job)) return;
    var bar = box(job.querySelector(".job-b").getBoundingClientRect());
    Array.prototype.forEach.call(job.querySelectorAll(".w *"), function (el) {
      ownText(el).forEach(function (node) {
        var room = bar.t - inkOf(node, el).b;
        if (room < 4) out.line.push(label(el) + " " + room.toFixed(1) + " px over the line");
      });
    });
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
  // size of its own, like a screen whose boxes are all placed absolutely). Two boxes that cross are
  // compared by what they draw: a box with no fill of its own reaches only as far as the text,
  // pictures and surfaces shown inside it (a row whose heading is hidden starts at its cards) ----
  function crossing(a, c) {
    return (
      a !== null &&
      c !== null &&
      Math.min(a.r, c.r) - Math.max(a.l, c.l) > 2 &&
      Math.min(a.b, c.b) - Math.max(a.t, c.t) > 2
    );
  }
  function drawn(el) {
    if (surface(el)) return box(el.getBoundingClientRect());
    var u = null;
    var add = function (b) {
      if (b === null) return;
      u = u
        ? {
            l: Math.min(u.l, b.l),
            t: Math.min(u.t, b.t),
            r: Math.max(u.r, b.r),
            b: Math.max(u.b, b.b)
          }
        : b;
    };
    Array.prototype.forEach.call([el].concat(Array.from(el.querySelectorAll("*"))), function (d) {
      // (Home's strips are the ground: they lie under the shelf)
      if (!shown(d) || d.classList.contains("hm-sh-c")) return;
      var tag = d.tagName.toLowerCase();
      if (tag === "img" || tag === "svg" || tag === "canvas" || surface(d))
        add(box(d.getBoundingClientRect()));
      else {
        var t = textBox(ownText(d));
        // (lines that a box of a few lines cuts away are not drawn)
        var cut = d.closest(".os-clamp");
        if (t && cut) t.b = Math.min(t.b, box(cut.getBoundingClientRect()).b);
        add(t);
      }
    });
    return u;
  }
  Array.prototype.forEach.call(frame.querySelectorAll("*"), function (el) {
    var kids = Array.prototype.filter.call(el.children, function (c) {
      return shown(c) && hasText(c) && !c.hasAttribute("data-layer");
    });
    for (var i = 0; i < kids.length; i += 1) {
      var bi = box(kids[i].getBoundingClientRect());
      for (var j = i + 1; j < kids.length; j += 1) {
        if (
          crossing(bi, box(kids[j].getBoundingClientRect())) &&
          crossing(drawn(kids[i]), drawn(kids[j]))
        )
          out.overlap.push(label(kids[i]) + " covers " + label(kids[j]));
      }
    }
  });

  // ---- overlap: two pictures (app icons, images) side by side or one over the other keep 8 px
  // apart; icons with no gap read as one block, and a focus plate cuts through their corners ----
  var pics = Array.prototype.filter
    .call(frame.querySelectorAll(".os-appicon,img"), function (el) {
      // (the room's pictures lie under everything)
      return shown(el) && !el.closest(".room");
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
      // Chromium places boxes on a grid of 1/64 px of the screen: at 1280 px a design gap of
      // exactly 8 px measures a hair under 8, so the check allows that one step.
      if (gap >= 0 && gap < 8 - 1 / 64 / k)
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
  // the short line under the chosen item of a row
  var lined = function (el) {
    return [":before", ":after"].some(function (pseudo) {
      var st = getComputedStyle(el, pseudo);
      if (st.content === "none" || st.content === "normal" || st.display === "none") return false;
      return alpha(st.backgroundColor) >= 0.1 && +st.opacity > 0.05;
    });
  };
  var plated = function (el) {
    return [null, ":before", ":after"].some(function (pseudo) {
      var st = getComputedStyle(el, pseudo);
      if (pseudo && (st.content === "none" || st.content === "normal")) return false;
      if (pseudo && parseFloat(st.width) < el.offsetWidth / 2) return false;
      return alpha(st.backgroundColor) >= 0.1 && +st.opacity > 0.05;
    });
  };
  // the plate that glides from tab to tab (plate.ts) stands right under this one
  var glided = function (el) {
    var own = el.getBoundingClientRect();
    return Array.prototype.some.call(frame.querySelectorAll(".pl-f"), function (plate) {
      if (plate.getAttribute("data-at") !== el.id) return false;
      var a = plate.children[0].getBoundingClientRect();
      var b = plate.children[1].getBoundingClientRect();
      return (
        getComputedStyle(plate.children[0]).opacity === "1" &&
        Math.abs(a.left - own.left) <= 1 &&
        Math.abs(b.right - own.right) <= 1 &&
        Math.abs(a.top - own.top) <= 1 &&
        Math.abs(a.bottom - own.bottom) <= 1
      );
    });
  };
  Array.prototype.forEach.call(frame.querySelectorAll("[data-open]"), function (el) {
    // its siblings at rest (neither open nor focused) have muted words: white is for open
    Array.prototype.forEach.call(el.parentNode.children, function (o) {
      if (cfg.contrast || o === el || o.hasAttribute("data-open") || o.classList.contains("f"))
        return;
      if (o.id.indexOf("f-") !== 0 || !white(getComputedStyle(o).color)) return;
      out.states.push(label(o) + " is at rest with full-white words, as the open one");
    });
    if (el.classList.contains("f")) return;
    if (el.parentNode.querySelector(".pl-f") && el.parentNode.querySelector(".f") && lined(el))
      out.states.push(label(el) + " has its line while the focus is in its row");
    if (plated(el)) out.states.push(label(el) + " is open and wears a plate, as focus does");
    if (!white(getComputedStyle(el).color))
      out.states.push(label(el) + " is open without full-white words");
  });
  Array.prototype.forEach.call(
    frame.querySelectorAll(".os-li.f,.os-tab.f,.tg-c.f,.ma-f.f"),
    function (el) {
      if (!plated(el) && !glided(el))
        out.states.push(label(el) + " has the focus without its plate");
    }
  );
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
 * The focused card or row icon, as drawn (run with the lift on, once nothing moves): its box on
 * screen, its size at rest and the top of the name under it (a card's), or null when focus is on
 * neither. `grow` is how much larger than at rest it is drawn and `gap` the room from its ring's
 * lower edge (8 px under the box) to the name, both in the frame's own pixels: a frame drawn
 * smaller (1280x720) does not shrink them. `room` is the least room from the ring to the edge of
 * the plate it sits on (a focused row's), null when it sits on none. Its ring is read from a
 * screenshot (verify-screens.mjs).
 */
export function focusRing() {
  var el = document.querySelector(
    ".os-frame .f .art, .os-frame .f:not(.ma-row) .os-appicon, .os-frame .f .ap-pic"
  );
  // (a row of My apps has the plate alone)
  if (!el) return null;
  // (a screenshot stays, and a copy over it lifts)
  var r = (el.querySelector(".lf") || el).getBoundingClientRect();
  var f = el.closest(".f");
  var name = f.querySelector(".lab .os-mq") || f.querySelector(".lab>:first-child");
  // (a screenshot is large, and its neighbours close: the ring is its focus, it grows little)
  var least = el.className.indexOf("ap-pic") < 0 ? 1.1 : 1.02;
  var frame = document.querySelector(".os-frame").getBoundingClientRect().width / 1920;
  var lift = r.width / el.offsetWidth;
  // a row draws its plate on the focused item itself: the ring (8 px out) stays inside it, room
  // to spare on every side (left, top, right, bottom)
  var plate = getComputedStyle(f).backgroundColor === "rgba(0, 0, 0, 0)" ? null : f;
  var p = plate && plate.getBoundingClientRect();
  var room = plate
    ? [
        r.left - 8 * lift - p.left,
        r.top - 8 * lift - p.top,
        p.right - r.right - 8 * lift,
        p.bottom - r.bottom - 8 * lift
      ].map(function (v) {
        return v / frame;
      })
    : [];
  return {
    grow: lift / frame,
    least: least,
    // (to its line: the room over tall letters is the name's own)
    gap: name
      ? (name.getBoundingClientRect().top - (r.bottom + 8 * lift)) / frame +
        parseFloat(getComputedStyle(name).paddingTop)
      : null,
    room: plate ? Math.min.apply(null, room) : null,
    rooms: plate ? room.map(Math.round).join(" ") : "",
    ring: [r.left - 8 * lift, r.top - 8 * lift, r.right + 8 * lift, r.bottom + 8 * lift].map(
      function (v) {
        return Math.round(v / frame);
      }
    ),
    id: f.id || f.className,
    l: r.left,
    t: r.top,
    r: r.right,
    b: r.bottom,
    w: el.offsetWidth,
    h: el.offsetHeight
  };
}

/**
 * Where the arrows lead, from every item of the screen (run in the page; a promise of what is
 * wrong, and of the moves themselves for a look at two builds side by side): every item is
 * reached from the one that has the focus; Left and Right never end in the top bar; in a scroll
 * area Up and Down leave no row out; Right (Left in Arabic) on a row of the Settings list goes
 * into its pane, or nowhere while the pane has nothing to focus.
 */
export function focusWalk() {
  var engine = window.__os.focus;
  var start = engine.current();
  var el = function (id) {
    return document.getElementById("f-" + id);
  };
  var bar = function (id) {
    return id.indexOf("rail-") === 0;
  };
  var row = function (id) {
    return id.indexOf("set-li-") === 0;
  };
  // (a screenshot on the whole screen takes the arrows; an open sheet keeps the arrows to itself)
  if (document.querySelector(".ap-full")) return Promise.resolve({ bad: [], moves: {} });
  var sheet = document.querySelector(".ma-sheet");
  // (a question asked from another screen has only its answers; Back leads there again)
  var asked = window.__os.router.current().params.ask;
  var ids = Array.prototype.map
    .call(document.querySelectorAll('[id^="f-"]'), function (e) {
      return e.id.slice(2);
    })
    .filter(function (id) {
      return !bar(id) && !(asked && row(id)) && (!sheet || sheet.contains(el(id)));
    });
  var order = ids
    .filter(function (id) {
      return !row(id);
    })
    .concat(ids.filter(row));
  var settled = function () {
    return new Promise(function (ok) {
      var tries = 0;
      var still = 0;
      var wait = function () {
        tries += 1;
        // (loading, a Settings page that still waits for the focus to rest on its row, or an app's
        // details in Testing that glide back as they close: their boxes are not where they will be)
        var glide = document.querySelector(".tg-mv");
        var gliding = glide !== null && glide.getAnimations().length > 0;
        still = gliding || document.querySelector(".os-ld,.set-p.go") ? 0 : still + 1;
        if (still > 2 || tries > 120) ok();
        else requestAnimationFrame(wait);
      };
      wait();
    });
  };
  var moves = {};
  var bad = [];
  var end = document.documentElement.dir === "rtl" ? "left" : "right";
  var look = function (id) {
    var at = (moves[id] = {});
    ["up", "down", "left", "right"].forEach(function (dir) {
      var to = (at[dir] = engine.peek(dir));
      if (to !== null && bar(to) && (dir === "left" || dir === "right"))
        bad.push(dir + " from " + id + " is the top bar");
    });
    if (row(id)) {
      var pane = document.querySelector(".os-pane");
      var into = at[end] === null ? null : el(at[end]);
      if (into ? !pane.contains(into) : pane.querySelector('[id^="f-"]'))
        bad.push(end + " from " + id + " is " + at[end]);
    }
    var area = el(id).closest('[data-scroll="1"]');
    if (!area) return;
    var box = el(id).getBoundingClientRect();
    ["up", "down"].forEach(function (dir) {
      // how far b starts past a, that way; half the smaller one's height may overlap
      var past = function (a, b) {
        var gap = dir === "down" ? b.top - a.bottom : a.top - b.bottom;
        return gap > -Math.min(a.height, b.height) / 2;
      };
      var to = at[dir] === null ? null : el(at[dir]);
      var inside = to !== null && area.contains(to);
      Array.prototype.some.call(area.querySelectorAll('[id^="f-"]'), function (e) {
        var b = e.getBoundingClientRect();
        var left = past(box, b) && (!inside || past(b, to.getBoundingClientRect()));
        if (left) bad.push(dir + " from " + id + " passes " + e.id.slice(2) + " to " + at[dir]);
        return left;
      });
    });
  };
  return order
    .reduce(function (done, id) {
      return done.then(function () {
        if (!engine.set(id)) return;
        return settled().then(function () {
          if (engine.current() === id) look(id);
        });
      });
    }, Promise.resolve())
    .then(function () {
      var seen = {};
      var todo = start === null ? [] : [start];
      while (todo.length) {
        var id = todo.pop();
        if (seen[id]) continue;
        seen[id] = true;
        Object.keys(moves[id] || {}).forEach(function (dir) {
          if (moves[id][dir] !== null) todo.push(moves[id][dir]);
        });
      }
      // (the bar opens the screen at the item it was left from: it leads nowhere else)
      if (start !== null && !bar(start))
        Object.keys(moves).forEach(function (id) {
          if (!seen[id]) bad.push(id + " is not reached");
        });
      return { bad: bad, moves: moves };
    });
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

/** Each text of `sel` in the open page: is all of it on the screen now, clear of the page's fades? */
export function wholeInPage(sel) {
  var v = document.querySelector('[data-page="1"]');
  var area = v.getBoundingClientRect();
  var fade = function (edge) {
    return v.querySelector(":scope > .os-sa-e." + edge).getBoundingClientRect().height;
  };
  var top = area.top + (v.getAttribute("data-off") === "0" ? 0 : fade("t"));
  var bottom = area.bottom - (v.getAttribute("data-end") === "1" ? 0 : fade("b"));
  return Array.prototype.map.call(document.querySelectorAll(sel), function (el) {
    var b = el.getBoundingClientRect();
    return {
      text: el.textContent.slice(0, 40),
      whole: b.height > 0 && b.top >= top - 1 && b.bottom <= bottom + 1
    };
  });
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
 * From the lower edge of the focused, lifted button to the ink of the line under the buttons (what is
 * true of the app now, or the steps of its job), in px of the 1920 frame; null without either.
 * `own`: the store's font draws all of the line. Arabic, Thai or Japanese has a font of the system,
 * with taller letters on one machine than on another.
 */
export function lineRoom() {
  var el = document.querySelector(".os-frame .os-btn.f");
  var line = document.querySelector(".os-frame .hm-st,.os-frame .ap-stages");
  if (!el || !line) return null;
  var k = document.querySelector(".os-frame").getBoundingClientRect().width / 1920;
  var r = el.getBoundingClientRect();
  var lift = /^matrix\([^,]+,[^,]+,[^,]+,([^,]+)/.exec(getComputedStyle(el, ":after").transform);
  var foot = r.bottom + (r.height * ((lift ? Number(lift[1]) : 1) - 1)) / 2;
  // (the buttons at the page's end have no such line)
  if (line.getBoundingClientRect().top < r.top) return null;
  var pen = document.createElement("canvas").getContext("2d");
  var ink = Infinity;
  Array.prototype.forEach.call(line.querySelectorAll("svg *"), function (shape) {
    ink = Math.min(ink, shape.getBoundingClientRect().top);
  });
  var walk = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
  for (var n = walk.nextNode(); n; n = walk.nextNode()) {
    var st = getComputedStyle(n.parentElement);
    pen.font = st.fontWeight + " " + st.fontSize + " " + st.fontFamily;
    var words = pen.measureText(n.nodeValue);
    var range = document.createRange();
    range.selectNodeContents(n);
    var top = range.getBoundingClientRect().top;
    ink = Math.min(ink, top + (words.fontBoundingBoxAscent - words.actualBoundingBoxAscent) * k);
  }
  return { px: (ink - foot) / k, own: !/[\u0590-\u0fff\u3000-\uffff]/.test(line.textContent) };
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
  if (!top(el) || el.closest(".os-bar.hide")) return "";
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
    if (o === el || o.contains(el) || el.contains(o) || o.closest(".os-bar.hide")) return;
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
