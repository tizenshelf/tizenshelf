// The installer's page: the metro line on the left and the current step on the right.
// Written for TizenShelf (GPL-3.0).

import { RESTART, thisDevice, type InstallerState, type StepId } from "../engine/types";
import { stylesheet } from "./style";
import { CLIENT_SCRIPT } from "./client";
import { color } from "./tokens";

export interface ViewExtras {
  /** A newer installer, from the releases check, or null. */
  update: { version: string; url: string } | null;
}

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, function (character) {
    return (
      { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" } as Record<
        string,
        string
      >
    )[character];
  });
}

const CHECK =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
/** The success mark of the last step; `pathLength` lets the stylesheet draw it. */
const DONE =
  '<div class="yay"><svg viewBox="0 0 72 72" aria-hidden="true"><circle cx="36" cy="36" r="33" pathLength="1"/><path d="M23 37.5l9 9L50 27" pathLength="1"/></svg></div>';
const TV_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="4" width="19" height="12.5" rx="2"/><path d="M8.5 20h7M12 16.5V20"/></svg>';
const CROSS =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';

/** The TizenShelf mark, drawn from the palette. */
function mark(): string {
  return (
    '<svg viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" rx="16" fill="' +
    color.accent +
    '"/><path d="M17 28v15a5 5 0 0 0 5 5h20a5 5 0 0 0 5-5V28" fill="none" stroke="' +
    color.onLight +
    '" stroke-width="6" stroke-linecap="round"/><rect x="25" y="14" width="14" height="14" rx="3.5" fill="' +
    color.onLight +
    '"/></svg>'
  );
}

const STOPS: { title: string; steps: StepId[] }[] = [
  { title: "Find your TV", steps: ["find"] },
  { title: "Developer mode", steps: ["developer-mode"] },
  { title: "Samsung sign-in", steps: ["sign-in"] },
  { title: "Install TizenShelf", steps: ["install", "handoff", "lock", "done"] }
];

function stopNote(index: number, state: InstallerState): string {
  if (index === 0) return state.tv ? state.tv.name : "On your network";
  if (index === 1) return "One time only";
  if (index === 2) return "Makes your certificate";
  return "About a minute";
}

function side(state: InstallerState, extras: ViewExtras): string {
  const current = STOPS.findIndex((stop) => stop.steps.includes(state.step));
  const finished = state.step === "done";
  const stops = STOPS.map(function (stop, index) {
    const kind = finished || index < current ? "d" : index === current ? "n" : "";
    return (
      '<div class="' +
      kind +
      '"><i></i><b>' +
      escapeHtml(stop.title) +
      "</b><span>" +
      escapeHtml(stopNote(index, state)) +
      "</span></div>"
    );
  }).join("");
  const update = extras.update
    ? '<p class="upd">A new installer is available: <a href="' +
      escapeHtml(extras.update.url) +
      '" target="_blank" rel="noopener noreferrer">' +
      escapeHtml(extras.update.version) +
      "</a></p>"
    : "";
  return (
    '<div class="side"><div class="lg">' +
    mark() +
    "TizenShelf</div>" +
    '<div class="vs' +
    (finished ? " all" : "") +
    '">' +
    stops +
    "</div>" +
    // The TV the person is setting up, lit by the step: searching, waiting, working, done.
    '<div class="scene" data-scene="' +
    state.step +
    '" aria-hidden="true"><div class="scr">' +
    mark() +
    "</div></div>" +
    update +
    "</div>"
  );
}

function act(action: Record<string, unknown>): string {
  return escapeHtml(JSON.stringify(action));
}

function problem(state: InstallerState): string {
  return state.problem
    ? '<div class="card bad" role="alert">' +
        CROSS +
        "<div>" +
        escapeHtml(state.problem.message) +
        "</div></div>"
    : "";
}

function notices(state: InstallerState): string {
  return state.notices.map((text) => '<p class="note">' + escapeHtml(text) + "</p>").join("");
}

function rows(state: InstallerState): string {
  return state.rows
    .map(
      (row) =>
        '<div class="card' +
        (row.ok ? "" : " bad") +
        '">' +
        (row.ok ? CHECK : CROSS) +
        "<div>" +
        escapeHtml(row.detail) +
        "</div></div>"
    )
    .join("");
}

/** What runs now. The line keeps its place while nothing runs, so nothing below it moves. */
function wait(busy: string | null): string {
  return (
    '<div class="wait' +
    (busy ? "" : " idle") +
    '" role="status"><i></i>' +
    (busy ? escapeHtml(busy) : "\u00a0") +
    "</div>"
  );
}

function tvCard(state: InstallerState): string {
  const tv = state.tv;
  return tv
    ? '<div class="card tv">' +
        TV_ICON +
        "<div><b>" +
        escapeHtml(tv.name) +
        "</b> <span>" +
        escapeHtml(tv.model + " · " + tv.ip) +
        "</span></div></div>"
    : "";
}

/** The foot of a step: what runs now above the step's action. */
function foot(content: string): string {
  return '<div class="foot">' + content + "</div>";
}

/** A button that stays where it is while work runs, but cannot be pressed again. */
function button(label: string, action: Record<string, unknown>, busy: boolean, extra = ""): string {
  return (
    '<button class="btn' +
    extra +
    '"' +
    (busy ? " disabled" : ' data-act="' + act(action) + '"') +
    ">" +
    label +
    "</button>"
  );
}

function find(state: InstallerState): string {
  const list = state.tvs
    .map(
      (tv) =>
        '<button class="card tv" data-act="' +
        act({ type: "choose", ip: tv.ip }) +
        '">' +
        TV_ICON +
        "<div><b>" +
        escapeHtml(tv.name) +
        "</b> <span>" +
        escapeHtml(tv.model + " · " + tv.ip) +
        "</span></div></button>"
    )
    .join("");
  return (
    "<h2>Find your TV</h2><p>TizenShelf installs from " +
    thisDevice(state.device) +
    " to a Samsung TV on the same network. Turn the TV on and pick it below.</p>" +
    problem(state) +
    list +
    foot(
      wait(state.busy) +
        '<div class="row">' +
        button(
          state.tvs.length ? "Search again" : "Search for TVs",
          { type: "scan" },
          !!state.busy,
          state.tvs.length ? " quiet" : ""
        ) +
        "</div>"
    )
  );
}

function developerMode(state: InstallerState): string {
  const ip = state.hostIp ?? "";
  return (
    "<h2>Turn on Developer mode</h2><p>The TV only accepts apps from a " +
    state.device +
    " it trusts. You set this once; the last step tells you how to switch it back to the TV itself.</p>" +
    tvCard(state) +
    "<ol>" +
    "<li><span>On the TV, open <b>Apps</b>.</span></li>" +
    "<li><span>On the remote, press <kbd>1</kbd> <kbd>2</kbd> <kbd>3</kbd> <kbd>4</kbd> <kbd>5</kbd>.</span></li>" +
    "<li><span>Turn <b>Developer mode</b> on and enter " +
    thisDevice(state.device) +
    "'s address:<br>" +
    '<span class="ip">' +
    escapeHtml(ip) +
    ' <button class="chip" data-copy="' +
    escapeHtml(ip) +
    '">Copy</button></span></span></li>' +
    "<li><span>" +
    RESTART +
    "</span></li>" +
    "</ol>" +
    problem(state) +
    '<div class="foot"><div class="wait" role="status"><i></i>Waiting for the TV. Checking by itself.<button class="btn right" data-act="' +
    act({ type: "check" }) +
    '">Check now</button></div></div>'
  );
}

// Minimal: the engine's last step, until the restyled page draws it like the Developer Mode step.
function lock(state: InstallerState): string {
  return (
    "<h2>Point Developer mode back at the TV</h2><p>TizenShelf installs and updates apps through the TV's own address. Until the TV uses it again, TizenShelf cannot install anything.</p>" +
    tvCard(state) +
    "<ol>" +
    "<li><span>On the TV, open <b>Apps</b>.</span></li>" +
    "<li><span>On the remote, press <kbd>1</kbd> <kbd>2</kbd> <kbd>3</kbd> <kbd>4</kbd> <kbd>5</kbd>.</span></li>" +
    '<li><span>Leave <b>Developer mode</b> on and enter <span class="ip">127.0.0.1</span> as the Host PC IP.</span></li>' +
    "<li><span>" +
    RESTART +
    "</span></li>" +
    "</ol>" +
    problem(state) +
    '<div class="foot"><div class="wait" role="status"><i></i>Waiting for the TV. Checking by itself.<button class="btn right" data-act="' +
    act({ type: "check" }) +
    '">Check now</button></div></div>'
  );
}

function signIn(state: InstallerState): string {
  const url = state.signInUrl;
  if (!url) {
    // No sign-in to offer (another app could catch its answer): only the way to try again.
    return (
      "<h2>Sign in to Samsung</h2>" +
      tvCard(state) +
      problem(state) +
      '<div class="row">' +
      button("Try again", { type: "check" }, !!state.busy) +
      "</div>"
    );
  }
  return (
    "<h2>Sign in to Samsung</h2><p>The TV only accepts apps signed with your own certificate. Samsung makes it when you sign in with your Samsung account.</p>" +
    tvCard(state) +
    notices(state) +
    "<ol>" +
    '<li><span><a class="btn" href="' +
    escapeHtml(url) +
    '" target="_blank" rel="noopener noreferrer">Open Samsung sign-in</a></span></li>' +
    "<li><span>Sign in. This page moves on by itself when Samsung answers. If it does not, paste Samsung's whole answer here: the text of the page you land on, or its address.</span></li>" +
    "</ol>" +
    '<textarea id="answer" aria-label="Samsung\'s answer" placeholder="{&quot;access_token&quot;: ...} or http://localhost:4794/..."></textarea>' +
    problem(state) +
    foot(
      wait(state.busy) +
        '<div class="row">' +
        (state.busy
          ? button("Continue", {}, true)
          : '<button class="btn" data-text="#answer" data-act="' +
            act({ type: "answer" }) +
            '">Continue</button>') +
        "</div>"
    )
  );
}

function install(state: InstallerState): string {
  // Without a count the bar still moves, so a long signing or install never looks stuck.
  const busy =
    wait(state.busy) +
    (!state.busy
      ? '<progress class="idle" value="0"></progress>'
      : state.progress
        ? '<progress max="' +
          String(state.progress.total) +
          '" value="' +
          String(state.progress.sent) +
          '"></progress>'
        : '<progress aria-label="' + escapeHtml(state.busy) + '"></progress>');
  return (
    "<h2>Install TizenShelf</h2><p>TizenShelf is signed for your TV and installed. This takes about a minute.</p>" +
    tvCard(state) +
    rows(state) +
    notices(state) +
    problem(state) +
    foot(
      busy +
        '<div class="row">' +
        // A TizenShelf from another certificate: removing it is the way on, after a yes.
        (state.problem?.code === "INSTALL_REFUSED_AUTHOR" || state.problem?.code === "REMOVE_FAILED"
          ? button("Remove it and install", { type: "replace" }, !!state.busy)
          : button("Install TizenShelf", { type: "install" }, !!state.busy)) +
        "</div>"
    )
  );
}

function handoff(state: InstallerState): string {
  return (
    "<h2>Hand over the certificate</h2><p>TizenShelf is on the TV. It now takes its certificate from " +
    thisDevice(state.device) +
    ", once, over your network.</p>" +
    tvCard(state) +
    problem(state) +
    foot(
      wait(state.busy) +
        '<div class="row">' +
        button("Try again", { type: "handoff" }, !!state.busy) +
        button("Make a new certificate instead", { type: "new-certificate" }, !!state.busy).replace(
          'class="btn',
          'class="link'
        ) +
        "</div>"
    )
  );
}

function done(state: InstallerState): string {
  return (
    DONE +
    "<h2>TizenShelf is on your TV</h2><p>Open it from the TV's app list. Certificate handed over.</p>" +
    tvCard(state) +
    rows(state) +
    notices(state)
  );
}

function main(state: InstallerState): string {
  if (state.step === "find") return find(state);
  if (state.step === "developer-mode") return developerMode(state);
  if (state.step === "sign-in") return signIn(state);
  if (state.step === "install") return install(state);
  if (state.step === "handoff") return handoff(state);
  if (state.step === "lock") return lock(state);
  return done(state);
}

/** What goes inside the window: the metro line and the current step. */
export function renderView(state: InstallerState, extras: ViewExtras): string {
  return (
    '<div class="bd">' +
    side(state, extras) +
    '<div class="main" data-step="' +
    state.step +
    '">' +
    main(state) +
    "</div></div>"
  );
}

/** The whole page; its script and stylesheet are served next to it. */
export function renderPage(state: InstallerState, extras: ViewExtras): string {
  return (
    '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">' +
    "<title>TizenShelf Installer</title>" +
    '<link rel="stylesheet" href="style.css"></head><body>' +
    '<div class="win"><div class="tb"><i></i><i></i><i></i><span>TizenShelf Installer</span></div>' +
    '<div id="app" data-step="' +
    state.step +
    '">' +
    renderView(state, extras) +
    "</div></div>" +
    '<script src="app.js"></script></body></html>'
  );
}

export { CLIENT_SCRIPT, stylesheet };
