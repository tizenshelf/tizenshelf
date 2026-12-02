// The installer's page: the metro line on the left and the current step on the right.
// Written for TizenShelf (GPL-3.0).

import type { InstallerState, StepId } from "../engine/types";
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
  { title: "Developer Mode", steps: ["developer-mode"] },
  { title: "Samsung sign-in", steps: ["sign-in"] },
  { title: "Install TizenShelf", steps: ["install", "handoff", "done"] }
];

function stopNote(index: number, state: InstallerState): string {
  if (index === 0) return state.tv ? state.tv.name : "On your network";
  if (index === 1) return "One time only";
  if (index === 2) {
    return state.identity?.source === "adopted"
      ? "Uses the certificate on your TV"
      : "Makes your certificate";
  }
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

function tvCard(state: InstallerState): string {
  const tv = state.tv;
  return tv
    ? '<div class="card">' +
        CHECK +
        "<div><b>" +
        escapeHtml(tv.name) +
        "</b> <span>" +
        escapeHtml(tv.model + " · " + tv.ip) +
        "</span></div></div>"
    : "";
}

function find(state: InstallerState): string {
  const list = state.tvs
    .map(
      (tv) =>
        '<button class="card" data-act="' +
        act({ type: "choose", ip: tv.ip }) +
        '"><div><b>' +
        escapeHtml(tv.name) +
        "</b> <span>" +
        escapeHtml(tv.model + " · " + tv.ip) +
        "</span></div></button>"
    )
    .join("");
  return (
    "<h2>Find your TV</h2><p>TizenShelf installs from this computer to a Samsung TV on the same network. Turn the TV on and pick it below.</p>" +
    problem(state) +
    list +
    '<div class="row"><button class="btn' +
    (state.tvs.length ? " quiet" : "") +
    '" data-act="' +
    act({ type: "scan" }) +
    '">' +
    (state.tvs.length ? "Search again" : "Search for TVs") +
    "</button></div>"
  );
}

function developerMode(state: InstallerState): string {
  const ip = state.hostIp ?? "";
  return (
    "<h2>Turn on Developer Mode</h2><p>The TV only accepts apps from a computer it trusts. You set this once; the last step tells you how to switch it back to the TV itself.</p>" +
    tvCard(state) +
    "<ol>" +
    "<li><span>On the TV, open <b>Apps</b>.</span></li>" +
    "<li><span>On the remote, press <kbd>1</kbd> <kbd>2</kbd> <kbd>3</kbd> <kbd>4</kbd> <kbd>5</kbd>.</span></li>" +
    "<li><span>Turn <b>Developer mode</b> on and enter this computer's address:<br>" +
    '<span class="ip">' +
    escapeHtml(ip) +
    ' <button class="chip" data-copy="' +
    escapeHtml(ip) +
    '">Copy</button></span></span></li>' +
    "<li><span>Restart the TV: hold the power button until the Samsung logo appears.</span></li>" +
    "</ol>" +
    problem(state) +
    '<div class="wait"><i></i>Waiting for the TV. Checking every 3 seconds.<button class="btn right" data-act="' +
    act({ type: "check" }) +
    '">Check now</button></div>'
  );
}

function signIn(state: InstallerState): string {
  const url = state.signInUrl ?? "";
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
    '<div class="row"><button class="btn" data-text="#answer" data-act="' +
    act({ type: "answer" }) +
    '">Continue</button></div>'
  );
}

function install(state: InstallerState): string {
  const busy = state.busy
    ? '<div class="wait"><i></i>' +
      escapeHtml(state.busy) +
      "</div>" +
      (state.progress
        ? '<progress max="' +
          String(state.progress.total) +
          '" value="' +
          String(state.progress.sent) +
          '"></progress>'
        : "")
    : "";
  const adopted = state.identity?.source === "adopted";
  return (
    "<h2>Install TizenShelf</h2><p>TizenShelf is signed for your TV and installed. This takes about a minute.</p>" +
    tvCard(state) +
    rows(state) +
    notices(state) +
    problem(state) +
    (state.busy
      ? busy
      : '<div class="row"><button class="btn" data-act="' +
        act({ type: "install" }) +
        '">Install TizenShelf</button>' +
        (adopted
          ? '<button class="link" data-act="' +
            act({ type: "new-certificate" }) +
            '">Make a new certificate instead</button>'
          : "") +
        "</div>")
  );
}

function handoff(state: InstallerState): string {
  return (
    "<h2>Hand over the certificate</h2><p>TizenShelf is on the TV. It now takes its certificate from this computer, once, over your network.</p>" +
    tvCard(state) +
    problem(state) +
    (state.busy
      ? '<div class="wait"><i></i>' + escapeHtml(state.busy) + "</div>"
      : '<div class="row"><button class="btn" data-act="' +
        act({ type: "handoff" }) +
        '">Try again</button>' +
        '<button class="link" data-act="' +
        act({ type: "new-certificate" }) +
        '">Make a new certificate instead</button></div>')
  );
}

function done(state: InstallerState): string {
  const handed = state.identity?.source === "new";
  return (
    "<h2>TizenShelf is on your TV</h2><p>Open it from the TV's app list." +
    (handed ? " Certificate handed over." : "") +
    "</p>" +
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
  return done(state);
}

/** What goes inside the window: the metro line and the current step. */
export function renderView(state: InstallerState, extras: ViewExtras): string {
  return (
    '<div class="bd">' + side(state, extras) + '<div class="main">' + main(state) + "</div></div>"
  );
}

/** The whole page; its script and stylesheet are served next to it. */
export function renderPage(state: InstallerState, extras: ViewExtras): string {
  return (
    '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    "<title>TizenShelf Installer</title>" +
    '<link rel="stylesheet" href="style.css"></head><body>' +
    '<div class="win"><div class="tb"><i></i><i></i><i></i><span>TizenShelf Installer</span></div>' +
    '<div id="app">' +
    renderView(state, extras) +
    "</div></div>" +
    '<script src="app.js"></script></body></html>'
  );
}

export { CLIENT_SCRIPT, stylesheet };
