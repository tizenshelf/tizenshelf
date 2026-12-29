// SPDX-License-Identifier: GPL-3.0-only
// The installer page's building blocks: its words from the one table, headlines, buttons, the
// progress in the main button, the numbered acts. Each returns markup; text is escaped here, never by the caller.

import type { InstallerState, Words } from "../engine/types";
import type { Tv } from "@tizenshelf/core/dist/tv-discovery";
import { installerText, type InstallerString } from "@tizenshelf/core/dist/installer-strings";
import type { Part, Thing } from "./shelf";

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
    '<a class="btn ref" href="' +
    HELP_URL +
    '" target="_blank" rel="noopener noreferrer">' +
    escapeHtml(say(state, "get_help")) +
    "</a>"
  );
}

/**
 * The step's actions, under the words they confirm: the main one first, at the text's left edge,
 * then the quiet ones. In a narrow window they float over the words, but not with READ_FIRST: those
 * words say what a press may delete.
 */
export const READ_FIRST = " read";
export function actions(quiet: string, main: string, extra = ""): string {
  return '<div class="acts' + extra + '">' + main + quiet + "</div>";
}

/**
 * Work going on, as a line of its own under the words (a state is never shown inside a button).
 */
export function working(text: string): string {
  return '<p class="waiting" role="status">' + escapeHtml(text) + "</p>";
}

/**
 * The install's phase, a line under the words; the line over them has the share. `spoken` is what a screen
 * reader hears, with the share while it is known.
 */
export function well(text: string, spoken: string, share: number | null): string {
  return (
    '<p class="waiting" role="status">' +
    escapeHtml(text || spoken) +
    "</p>" +
    (share === null
      ? ""
      : '<span class="sr" role="progressbar" aria-label="' +
        escapeHtml(spoken) +
        '" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' +
        String(Math.round(share * 100)) +
        '"></span>')
  );
}

/**
 * "[1][2]" in a line: each bracket a key cap, as on the remote. Caps that follow each other stay on
 * one line, with the word or stop that ends them.
 */
export function keys(text: string): string {
  return escapeHtml(text).replace(/(\[[^\]]+\])+[.,،、，。]?/g, function (run) {
    return '<span class="nw">' + run.replace(/\[([^\]]+)\]/g, "<kbd>$1</kbd>") + "</span>";
  });
}

/** A numbered act. */
export function step(html: string): string {
  return "<li><div>" + html + "</div></li>";
}

/**
 * The address to compare with the TV, the largest text on the screen: one line under each part, in
 * orange once the part is typed on the TV (state.typed). A screen reader reads it as one address.
 */
export function addressParts(state: InstallerState, address: string): string {
  // A part lights once it is whole on the TV: the focus has moved on to the next box. All are lit
  // for a person who types them.
  const lit = state.remote === "sent" || state.remote === "no-dialog";
  const typed = state.typed?.parts ?? [];
  const focus = state.typed?.focus ?? -1;
  const parts = address.split(".");
  return (
    '<p class="parts' +
    (address.length > 12 ? " long" : "") +
    '" role="img" aria-label="' +
    escapeHtml(address) +
    '">' +
    parts
      .map(
        (part, i) =>
          (i ? '<span class="pd">.</span>' : "") +
          '<span class="part' +
          (lit || (typed[i] && focus > i) ? " lit" : "") +
          '">' +
          escapeHtml(part) +
          "<i></i></span>"
      )
      .join("") +
    "</p>"
  );
}

export function size(bytes: number): string {
  return (bytes / 1e6).toFixed(1) + " MB";
}

export interface Page {
  /** What stands on the header's line, and what a screen reader says for it. */
  thing: Thing;
  description: string;
  /** Markup of the words and actions. */
  words: string;
}

/** The four boxes of an address the TV reported ("0" where it has none). */
function boxesOf(address: string | null | undefined): string[] {
  const parts = (address ?? "").split(".");
  return parts.length === 4 && parts.every((part) => /^\d{1,3}$/.test(part))
    ? parts
    : ["0", "0", "0", "0"];
}

/** The TV near with a whole address in its dialog, or with one that is `wrong`. */
export function addressOnTv(
  state: InstallerState,
  address: string | null,
  bar: "wrong" | null = null
): Thing {
  const parts = boxesOf(address).map((text) => ({ text, typed: true, room: text }));
  return { on: "near", title: say(state, "art_host_pc_ip"), parts, bar };
}

/**
 * The TV on the Developer Mode and last steps, from what the engine knows: before any key, Apps, which the
 * person opens; once the open keys went, the dialog with its switch; while the address is typed, each key's
 * box and digits (state.typed); typed, the whole address; the TV silent after it, the restart.
 */
export function developerThing(state: InstallerState, address: string): Thing {
  const { remote, remoteFor, typed } = state;
  const word = (title: string | null, text: string, bar: number | null): Thing => ({
    on: "near",
    title,
    parts: [{ text, typed: true, room: text }],
    bar
  });
  const code = state.problem?.code ?? "";
  if (code === "TV_SILENT" || code === "LOCK_SILENT") return { on: "off" };
  if (remote === "sent" || ["TV_CLOSES", "TV_NOT_RESTARTED", "TV_NO_ANSWER"].includes(code)) {
    return addressOnTv(state, address);
  }
  if (remoteFor === "type" && typed && typed.focus >= 0) {
    const had = boxesOf(state.tv?.developerIp);
    const parts = boxesOf(address).map((room, i): Part => {
      const digits = typed.parts[i];
      return { text: digits || had[i], typed: digits !== "", room };
    });
    return { on: "near", title: say(state, "art_host_pc_ip"), parts, bar: typed.focus };
  }
  // The open keys end with Enter on most TVs, which chooses On.
  if (remote === "on" || remote === "no-dialog" || remoteFor === "type") {
    return word(say(state, "art_developer_mode"), "On", 0);
  }
  return word(null, say(state, "art_apps"), null);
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
