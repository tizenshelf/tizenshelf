// SPDX-License-Identifier: GPL-3.0-only
// The installer page's building blocks: its words from the one table, headlines, buttons, the
// progress wave, the numbered acts. Each returns markup; text is escaped here, never by the caller.

import type { InstallerState, Words } from "../engine/types";
import type { Tv } from "@tizenshelf/core/dist/tv-discovery";
import { installerText, type InstallerString } from "@tizenshelf/core/dist/installer-strings";
import { escapeHtml, type Art } from "./art";

export interface ViewExtras {
  /** A newer installer, from the releases check, or null. */
  update: {
    version: string;
    url: string;
    /** An app that updates itself: ready, at work, or failed (then the link is shown). */
    install?: "ready" | "busy" | "failed";
  } | null;
  /** Whether this system asks before it lets the TV connect to this computer (Windows, macOS). */
  firewall?: boolean;
  /** The locale to speak, such as "pt-BR"; the system's when left out. */
  lang?: string;
  /** Whether the page is the app's own window, which its Done button closes. */
  quits?: boolean;
}

export const HELP_URL = "https://tizenshelf.github.io/tizenshelf/docs/troubleshooting.html";

/** Material Symbols, as the phone installer draws them; only these few. */
export function icon(path: string, extra = ""): string {
  return (
    '<svg class="ic' +
    extra +
    '" viewBox="0 0 24 24" aria-hidden="true"><path d="' +
    path +
    '"/></svg>'
  );
}
export const BACK = "M20 11H7.8l5.6-5.6L12 4l-8 8 8 8 1.4-1.4L7.8 13H20z";
const COPY =
  "M9 18q-.8 0-1.4-.6T7 16V4q0-.8.6-1.4T9 2h9q.8 0 1.4.6T20 4v12q0 .8-.6 1.4T18 18zm0-2h9V4H9zm-4 6q-.8 0-1.4-.6T3 20V6h2v14h11v2z";
export const CHECK = "M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z";
export const ERROR =
  "M12 17q.4 0 .7-.3t.3-.7-.3-.7-.7-.3-.7.3-.3.7.3.7.7.3zm-1-4h2V7h-2zm1 9a10 10 0 1 1 0-20 10 10 0 0 1 0 20z";
export const TV =
  "M21 3H3q-.8 0-1.4.6T1 5v12q0 .8.6 1.4T3 19h5v2h8v-2h5q.8 0 1.4-.6T23 17V5q0-.8-.6-1.4T21 3zm0 14H3V5h18z";
export const EXTERNAL =
  "M5 21q-.8 0-1.4-.6T3 19V5q0-.8.6-1.4T5 3h7v2H5v14h14v-7h2v7q0 .8-.6 1.4T19 21zm4.7-5.3-1.4-1.4L17.6 5H14V3h7v7h-2V6.4z";

/** A string of the installers' one table, for the device the page runs on, as plain text. */
export function say(state: InstallerState, key: InstallerString, ...values: string[]): string {
  return installerText(key, state.device, ...values);
}

/** A sentence the engine named (its busy line, a notice, a problem), or "" for none. */
export function sayWords(state: InstallerState, named: Words | null | undefined): string {
  return named ? say(state, named.key, ...named.values) : "";
}

/** The same as markup: the table's own <b> stays, everything else is escaped. */
export function sayHtml(state: InstallerState, key: InstallerString, ...values: string[]): string {
  return escapeHtml(say(state, key, ...values)).replace(/&lt;(\/?b)&gt;/g, "<$1>");
}

export function act(action: Record<string, unknown>): string {
  return escapeHtml(JSON.stringify(action));
}

// ---- Parts --------------------------------------------------------------------------------

/** The step's headline; the page moves focus to it when the step changes. */
export function headline(text: string): string {
  return '<h1 class="hl" tabindex="-1">' + escapeHtml(text) + "</h1>";
}

/** A paragraph; `html` is trusted markup written here, never text from the TV or the network. */
export function body(html: string, extra = ""): string {
  return '<p class="body' + extra + '">' + html + "</p>";
}

/** A small line: what the screen adds beyond its acts. */
export function mini(text: string, extra = ""): string {
  return '<p class="mini' + extra + '">' + escapeHtml(text) + "</p>";
}

/** A note in the flow of the words, not a box: a title and its text. */
export function note(title: string, text: string, extra = ""): string {
  return (
    '<div class="note' +
    extra +
    '"><p class="nt">' +
    escapeHtml(title) +
    "</p><p>" +
    escapeHtml(text) +
    "</p></div>"
  );
}

/** A failure, stated once with the error mark; `title` when the statement and the remedy split. */
export function failure(text: string, title: string | null = null): string {
  return (
    '<div class="err" role="alert">' +
    icon(ERROR) +
    "<div>" +
    (title ? '<p class="nt">' + escapeHtml(title) + "</p>" : "") +
    "<p>" +
    escapeHtml(text) +
    "</p></div></div>"
  );
}

type Attrs = Record<string, string | null>;

function attrs(extra: Attrs): string {
  let out = "";
  for (const key of Object.keys(extra)) {
    const value = extra[key];
    if (value !== null) out += " " + key + (value === "" ? "" : '="' + value + '"');
  }
  return out;
}

export function button(kind: string, label: string, extra: Attrs, disabled = false): string {
  return (
    '<button type="button" class="btn ' +
    kind +
    '"' +
    (disabled ? " disabled" : attrs(extra)) +
    ">" +
    escapeHtml(label) +
    "</button>"
  );
}

export function primary(label: string, action: Record<string, unknown>, disabled = false): string {
  return button("pri", label, { "data-act": act(action) }, disabled);
}

export function secondary(
  label: string,
  action: Record<string, unknown>,
  disabled = false
): string {
  return button("sec", label, { "data-act": act(action) }, disabled);
}

export function help(state: InstallerState): string {
  return (
    '<a class="btn sec" href="' +
    HELP_URL +
    '" target="_blank" rel="noopener noreferrer">' +
    escapeHtml(say(state, "get_help")) +
    "</a>"
  );
}

/**
 * The step's actions, under the words they confirm: the main one first, at the text's left edge,
 * then the quiet ones.
 */
export function actions(quiet: string, main: string, extra = ""): string {
  return '<div class="acts' + extra + '">' + main + quiet + "</div>";
}

/**
 * The installer's one progress indicator, the wave: determinate only when `share` is real. The
 * client sets the share as --p from data-p, as the page may carry no inline style.
 */
export function wave(share: number | null, label: string): string {
  return share === null
    ? '<div class="wave busy" role="progressbar" aria-label="' +
        escapeHtml(label) +
        '"><i></i></div>'
    : '<div class="wave' +
        (share > 0.1 && share < 0.95 ? "" : " flat") +
        '" role="progressbar" aria-label="' +
        escapeHtml(label) +
        '" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' +
        String(Math.round(share * 100)) +
        '" data-p="' +
        share.toFixed(3) +
        '"><i></i></div>';
}

/** Work going on: the wave, and under it what is happening; `amount` at the end when known. */
export function working(
  text: string,
  spoken: string,
  share: number | null = null,
  amount = ""
): string {
  return (
    '<div class="working">' +
    wave(share, spoken) +
    '<p role="status"><span>' +
    escapeHtml(text) +
    "</span>" +
    (amount ? "<span>" + escapeHtml(amount) + "</span>" : "") +
    "</p></div>"
  );
}

/**
 * "[1][2]" in a line: each bracket a key cap, as on the remote. Caps that follow each other stay on
 * one line, with the word or stop that ends them.
 */
export function keys(text: string): string {
  return escapeHtml(text).replace(/(\[[^\]]+\])+\.?/g, function (run) {
    return '<span class="nw">' + run.replace(/\[([^\]]+)\]/g, "<kbd>$1</kbd>") + "</span>";
  });
}

/**
 * A numbered act; `attention` is a line under it when the TV says this act is the one left. A
 * `button` act starts with a button, and its number sits on the button's middle line.
 */
export function step(
  html: string,
  extra = "",
  attention: string | null = null,
  button = false
): string {
  return (
    (button ? '<li class="lead"><div>' : "<li><div>") +
    html +
    "</div>" +
    extra +
    (attention ? '<p class="att" role="status">' + escapeHtml(attention) + "</p>" : "") +
    "</li>"
  );
}

/** This computer's address, large, with the clipboard one click away; `labelled` names it. */
export function addressBox(state: InstallerState, address: string, labelled = true): string {
  return (
    '<div class="addr"><div>' +
    (labelled ? '<p class="lbl">' + escapeHtml(say(state, "dev_address_label")) + "</p>" : "") +
    '<p class="ip">' +
    escapeHtml(address) +
    '</p></div><button type="button" class="icon" data-copy="' +
    escapeHtml(address) +
    '" aria-label="' +
    escapeHtml(say(state, "copy_address")) +
    '">' +
    icon(COPY, " c0") +
    icon(CHECK, " c1") +
    '</button><span class="sr" role="status"></span></div>'
  );
}

export function size(bytes: number): string {
  return (bytes / 1e6).toFixed(1) + " MB";
}

export interface Page {
  art: Art;
  address?: string;
  description: string;
  /** Markup of the words and actions. */
  words: string;
}

/** The TV's Host PC IP when the engine could read it and it is not this computer's. */
export function tvAddress(state: InstallerState): string | null {
  const problem = state.problem;
  const named =
    !!problem && ["HOST_IP_LOCAL", "HOST_IP_OTHER", "LOCK_NOT_SET"].includes(problem.code);
  return (named && problem.words.values[0]) || null;
}

export function tvName(state: InstallerState, tv: Tv): string {
  return (
    '<span class="tvn">' +
    escapeHtml(tv.name) +
    '</span><span class="tvm">' +
    escapeHtml(say(state, "tv_model", tv.model)) +
    "</span>"
  );
}
