// SPDX-License-Identifier: GPL-3.0-only
// What a DevTools trace of one window says about its slow work (tv-app-back-trace.mjs): every
// Layout over 20 ms with the nodes it dirtied and laid out, the roots it started from and the
// script that forced it, the
// fonts asked for or used in the window, the tasks that kept the page's thread busy for over 50 ms,
// and for each frame over 33 ms what the page's thread ran.

const ms = (us) => Math.round(us / 100) / 10;
/** A layout root as the trace gives it: its node, how deep in the tree, its box (x,y w x h). */
function rootOf(r) {
  const q = r.quads?.[0] ?? [];
  const xs = q.filter((_, i) => i % 2 === 0);
  const ys = q.filter((_, i) => i % 2 === 1);
  const box = q.length
    ? [Math.min(...xs), Math.min(...ys)].join(",") +
      " " +
      [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)].join("x")
    : "no box";
  // (its name where the engine gives one: "DIV class='ap'")
  const name = r.nodeName ?? "node " + String(r.nodeId ?? "?");
  return name + " depth " + String(r.depth ?? "?") + " at " + box;
}
const frameOf = (f) =>
  (f.functionName || "(anonymous)") +
  (f.url ? " " + f.url.replace(/^.*\//, "") + ":" + String((f.lineNumber ?? 0) + 1) : "");

/** The page's main thread: the one whose events run the page's own scripts and layout. */
function mainThread(events) {
  const named = events.find(
    (e) => e.ph === "M" && e.name === "thread_name" && e.args?.name === "CrRendererMain"
  );
  if (named) return [named.pid, named.tid];
  const layout = events.find((e) => e.name === "Layout");
  return layout ? [layout.pid, layout.tid] : [null, null];
}

/** What ran inside a task, the longest kinds first (a script by its function name). */
function inside(events, task) {
  const by = new Map();
  for (const e of events) {
    if (e === task || e.ph !== "X" || e.ts < task.ts || e.ts + e.dur > task.ts + task.dur) continue;
    if (e.tid !== task.tid || e.pid !== task.pid || e.dur < 1000) continue;
    if (/^(RunTask|ThreadControllerImpl::RunTask)$/.test(e.name)) continue;
    const fn = e.args?.data?.functionName;
    const name = e.name + (fn ? " " + fn : "");
    by.set(name, (by.get(name) ?? 0) + e.dur);
  }
  return [...by.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([name, dur]) => name + " " + String(ms(dur)));
}

/**
 * Summarizes `events` (trace events, the window only). `fonts` is document.fonts before and after
 * ([family weight style status]). Returns { layouts, fontAsks, busy, frames, categories } and the lines to
 * print.
 */
export function summarizeTrace(events, fonts = { before: [], after: [] }) {
  const [pid, tid] = mainThread(events);
  const main = events.filter((e) => e.pid === pid && e.tid === tid);
  const t0 = Math.min(...main.filter((e) => e.ts > 0).map((e) => e.ts));
  const at = (e) => Math.round((e.ts - t0) / 1000);
  const layouts = main
    .filter((e) => e.name === "Layout" && e.ph === "X" && e.dur > 20000)
    .map((e) => ({
      at: at(e),
      ms: ms(e.dur),
      dirty: e.args?.beginData?.dirtyObjects ?? null,
      total: e.args?.beginData?.totalObjects ?? null,
      partial: e.args?.beginData?.partialLayout ?? null,
      // (layoutRoots; an older engine names one root: its node and quad)
      roots: (
        e.args?.endData?.layoutRoots ??
        (e.args?.endData?.root
          ? [{ nodeId: e.args.endData.rootNode, quads: [e.args.endData.root] }]
          : [])
      ).map(rootOf),
      stack: (e.args?.beginData?.stackTrace ?? []).slice(0, 4).map(frameOf)
    }));
  // fonts: downloads asked for, and the engine's own font work where the trace names it
  const fontAsks = events
    .filter(
      (e) =>
        e.name === "ResourceSendRequest" &&
        /\.(woff2?|ttf|otf)(\?|$)|font/i.test(e.args?.data?.url ?? "")
    )
    .map((e) => ({ at: at(e), url: e.args.data.url }));
  const fontWork = new Map();
  for (const e of events)
    if (/font|shap/i.test(e.name) && e.ph === "X")
      fontWork.set(e.name, (fontWork.get(e.name) ?? 0) + (e.dur ?? 0));
  const loaded = fonts.after.filter((f) => !fonts.before.includes(f));
  // frames: the gaps between the page's frames drawn; an idle page draws none, so a gap counts
  // only with a task over a frame in it
  const starts = events
    .filter((e) => e.pid === pid && e.name === "DrawFrame")
    .map((e) => e.ts)
    .sort((a, b) => a - b);
  const tasks = main.filter(
    (e) => e.ph === "X" && /^(RunTask|ThreadControllerImpl::RunTask)$/.test(e.name)
  );
  const frames = [];
  for (let i = 1; i < starts.length; i += 1) {
    const gap = starts[i] - starts[i - 1];
    if (gap <= 33000) continue;
    const busy = tasks.filter((t) => t.ts < starts[i] && t.ts + t.dur > starts[i - 1]);
    // (an idle wait that ends in a key's task is no long frame: the thread is busy for most of one)
    const busyFor = busy.reduce(
      (n, t) => n + Math.min(t.ts + t.dur, starts[i]) - Math.max(t.ts, starts[i - 1]),
      0
    );
    if (!busy.some((t) => t.dur > 16700) || busyFor < gap / 2) continue;
    const ran = busy
      .filter((t) => t.dur > 5000)
      .sort((a, b) => b.dur - a.dur)
      .slice(0, 3)
      .map((t) => String(ms(t.dur)) + " ms: " + (inside(events, t).join(", ") || "-"));
    frames.push({ at: Math.round((starts[i - 1] - t0) / 1000), ms: ms(gap), ran });
  }
  // the page's own thread: while one of its tasks runs no key is answered and nothing the page
  // changes shows, though what moves by the graphics chip alone (a screen's rise) goes on drawing
  // frames. Tasks inside another task count with it.
  const busy = [];
  let end = 0;
  for (const t of tasks.sort((a, b) => a.ts - b.ts || b.dur - a.dur)) {
    if (t.ts < end) continue;
    end = t.ts + t.dur;
    if (t.dur > 50000) busy.push({ at: at(t), ms: ms(t.dur), ran: inside(events, t) });
  }
  const categories = [...new Set(events.flatMap((e) => (e.cat ? e.cat.split(",") : [])))];
  // (stacks come inside other categories' events)
  if (events.some((e) => e.args?.beginData?.stackTrace ?? e.args?.data?.stackTrace))
    categories.push("disabled-by-default-devtools.timeline.stack");
  const lines = [
    "layouts over 20 ms: " + String(layouts.length),
    ...layouts.flatMap((l) => [
      "  at " +
        String(l.at) +
        " ms: " +
        String(l.ms) +
        " ms, " +
        String(l.dirty) +
        " of " +
        String(l.total) +
        " nodes dirty" +
        (l.partial ? ", partial" : "") +
        "; " +
        (l.stack.join(" < ") || "no script (a frame's own layout)"),
      "    roots: " + (l.roots.join("; ") || "none named")
    ]),
    "fonts asked for: " + (fontAsks.map((f) => f.url + " at " + String(f.at)).join(", ") || "none"),
    "font work: " +
      ([...fontWork.entries()].map(([n, d]) => n + " " + String(ms(d)) + " ms").join(", ") ||
        "none in the trace"),
    "document.fonts before: " + (fonts.before.join("; ") || "-"),
    "document.fonts after: " + (fonts.after.join("; ") || "-") + (loaded.length ? "" : " (same)"),
    "the page's thread busy for over 50 ms: " + String(busy.length),
    ...busy.map(
      (b) => "  at " + String(b.at) + " ms: " + String(b.ms) + " ms; " + b.ran.join(", ")
    ),
    "frames over 33 ms (any drawing, a move by the graphics chip too): " + String(frames.length),
    ...frames.map(
      (f) => "  at " + String(f.at) + " ms: " + String(f.ms) + " ms; " + f.ran.join(" | ")
    )
  ];
  return { layouts, fontAsks, busy, frames, categories, lines };
}
