// SPDX-License-Identifier: GPL-3.0-only
// The installer's page: the same steps, words and drawings as the phone installer
// (installer-android/android-src/Screens.kt), laid out for a desktop browser window: the TV
// drawing on the left, the step's words and its actions on the right.

import type { InstallerState } from "../engine/types";
import { escapeHtml, tvBody, tvScreen } from "./art";
import { install } from "./install-page";
import {
  BACK,
  EXTERNAL,
  HELP_URL,
  act,
  actions,
  addressBox,
  body,
  button,
  cause,
  failure,
  headline,
  help,
  icon,
  keys,
  mini,
  note,
  primary,
  say,
  sayHtml,
  secondary,
  step,
  tvAddress,
  tvName,
  type Page,
  type ViewExtras,
  wave,
  working
} from "./parts";
import { stylesheet } from "./style";
import { CLIENT_SCRIPT } from "./client";

export { escapeHtml };
export type { ViewExtras };

// ---- The pages ----------------------------------------------------------------------------

/** The address entry: open when the person asks for it, in place of the step's own actions. */
function addressSheet(state: InstallerState): string {
  const asking = !!state.busy && state.busy.startsWith("Asking the TV at");
  const wrong = state.problem?.code === "NO_TV_AT_ADDRESS" ? state.problem.message : null;
  return (
    '<form class="sheet" data-form="address" novalidate><h2 class="st">' +
    escapeHtml(say(state, "address_title")) +
    "</h2>" +
    '<label for="tv-ip">' +
    escapeHtml(say(state, "address_label")) +
    "</label>" +
    '<input id="tv-ip" name="ip" inputmode="decimal" autocomplete="off" spellcheck="false" aria-describedby="tv-ip-help"' +
    (wrong ? ' aria-invalid="true"' : "") +
    (asking ? " readonly" : "") +
    ">" +
    '<p id="tv-ip-help" class="help' +
    (wrong ? " bad" : "") +
    '">' +
    escapeHtml(wrong ?? say(state, "address_where")) +
    "</p>" +
    actions(
      button("sec", say(state, "cancel"), { "data-close": "" }),
      asking
        ? wave(null, state.busy ?? "")
        : '<button type="submit" class="btn pri">' +
            escapeHtml(say(state, "address_go")) +
            "</button>"
    ) +
    "</form>"
  );
}

/** No TV answered: the causes, likeliest first, each with what to do. */
function noTvFound(state: InstallerState, busy: boolean): string {
  // What is known without the network's name: the start every address on it shares.
  const prefix = state.hostIp ? state.hostIp.replace(/\.\d+$/, ".") : null;
  return (
    headline(say(state, "find_none_title")) +
    cause(prefix ? say(state, "find_none_wifi_at", prefix) : say(state, "find_none_wifi")) +
    cause(say(state, "find_none_standby")) +
    cause(say(state, "find_none_vpn")) +
    cause(say(state, "find_none_router")) +
    button("sec inline", say(state, "address_title"), { "data-open": "address" }, busy)
  );
}

/** The TVs found so far: none yet, one, or a choice of them. */
function foundTvs(state: InstallerState): string {
  const count = state.tvs.length;
  if (count === 0) return headline(say(state, "find_title")) + body(sayHtml(state, "find_body"));
  if (count === 1) {
    return (
      headline(say(state, "find_one_title")) +
      '<div class="list one">' +
      tvName(state, state.tvs[0]) +
      "</div>"
    );
  }
  return (
    headline(say(state, "find_many_title")) +
    '<fieldset class="list"><legend class="sr">' +
    escapeHtml(say(state, "find_tvs")) +
    "</legend>" +
    state.tvs
      .map(
        (tv, index) =>
          '<label class="tvrow"><input type="radio" name="tv" value="' +
          escapeHtml(tv.ip) +
          '"' +
          (index === 0 ? " checked" : "") +
          "><span>" +
          tvName(state, tv) +
          "</span></label>"
      )
      .join("") +
    "</fieldset>"
  );
}

/** Next, only once there is a TV to go on with. */
function findNext(state: InstallerState, busy: boolean): string {
  const count = state.tvs.length;
  if (count === 0) return "";
  if (count === 1) {
    return primary(say(state, "find_next"), { type: "choose", ip: state.tvs[0].ip }, busy);
  }
  return button("pri", say(state, "find_next"), { "data-choose": "" }, busy);
}

/** The search going on, under what it found; a problem other than finding none. */
function searchStatus(state: InstallerState, searching: boolean): string {
  const code = state.problem?.code;
  const other = code && code !== "NO_TV" && code !== "NO_TV_AT_ADDRESS" ? state.problem : null;
  const looking = say(state, "find_looking");
  return (searching ? working(looking, looking) : "") + (other ? failure(other.message) : "");
}

function find(state: InstallerState): Page {
  const code = state.problem?.code;
  const busy = !!state.busy;
  const none = state.tvs.length === 0 && (code === "NO_TV" || code === "NO_TV_AT_ADDRESS");
  const again = (kind: string): string =>
    button(kind, say(state, "find_search_again"), { "data-act": act({ type: "scan" }) }, busy);
  let content: string;
  let main: string;
  if (code === "NO_HOST_IP") {
    // The heading says what to do; the line under it, only what is wrong.
    content = headline(say(state, "wifi_title")) + body(sayHtml(state, "wifi_body"));
    main = actions("", again("pri"));
  } else if (none) {
    content = noTvFound(state, busy);
    main = actions("", again("pri"));
  } else {
    const searching = busy && !state.busy?.startsWith("Asking the TV at");
    content = foundTvs(state) + searchStatus(state, searching);
    const enter = button("sec", say(state, "find_enter_address"), { "data-open": "address" }, busy);
    // Not this TV: both ways to another sit together, after Next.
    const another = enter + (state.tvs.length > 0 && !searching ? again("sec") : "");
    main = actions(another, findNext(state, busy));
  }
  const autoscan = state.tvs.length === 0 && !busy && !state.problem;
  return {
    art: none || code === "NO_HOST_IP" ? "no-tv" : "found",
    description: say(state, "art_find"),
    // The content changes with what was found; the sheet and the actions keep their places.
    words:
      '<div class="content"' +
      (autoscan ? " data-autoscan" : "") +
      ">" +
      content +
      "</div>" +
      addressSheet(state) +
      main.replace('class="acts', 'class="acts own')
  };
}

const DEVELOPER_PROBLEMS = [
  "HOST_IP_OTHER",
  "HOST_IP_LOCAL",
  "TV_NO_ANSWER",
  "NO_HOST_IP",
  "FAILED"
];

/**
 * The wait for the TV, which checks by itself: only its line at first. Once it has run a while
 * (the page sets data-late), the line asks the likeliest question and Check again appears.
 */
function waitLine(state: InstallerState, checking: boolean): string {
  if (checking) {
    const text = say(state, "dev_checking");
    return working(text, text) + button("sec if-late", say(state, "check_again"), {}, true);
  }
  return (
    '<div class="working">' +
    wave(null, say(state, "dev_waiting")) +
    '<p role="status"><span class="if-early">' +
    escapeHtml(say(state, "dev_waiting")) +
    '</span><span class="if-late">' +
    escapeHtml(say(state, "dev_late")) +
    "</span></p></div>" +
    button("sec if-late", say(state, "check_again"), { "data-act": act({ type: "check" }) })
  );
}

/** The drawing: the TV's wrong address, a restart, the setting, or Developer Mode itself. */
function developerArt(
  state: InstallerState,
  code: string | null
): Pick<Page, "art" | "description"> {
  const hostIp = state.hostIp ?? "";
  if (code === "HOST_IP_OTHER" || code === "HOST_IP_LOCAL") {
    return { art: "address-wrong", description: say(state, "art_address_wrong") };
  }
  if (code === "TV_CLOSES" || code === "TV_NOT_RESTARTED" || code === "TV_SILENT") {
    return { art: "restart", description: say(state, "art_restart", hostIp) };
  }
  if (code === "TV_NO_ANSWER") return { art: "set", description: say(state, "art_set", hostIp) };
  return { art: "developer", description: say(state, "art_developer", hostIp) };
}

/** A problem that stops the wait: what is wrong, and Try again. */
function developerProblem(state: InstallerState, code: string): string {
  let content: string;
  if (code === "HOST_IP_OTHER" || code === "HOST_IP_LOCAL") {
    // Name the TV's wrong number only when the engine read it.
    const has = tvAddress(state);
    content =
      headline(say(state, "problem_address_title")) +
      body(
        has ? sayHtml(state, "problem_address_has", has) : sayHtml(state, "problem_address_unknown")
      ) +
      addressBox(state, state.hostIp ?? "");
  } else if (code === "TV_NO_ANSWER") {
    // The heading says it; the line under it, where to look.
    content =
      headline(say(state, "problem_network_title")) + failure(say(state, "problem_network_body"));
  } else if (code === "NO_HOST_IP") {
    content = headline(say(state, "wifi_title")) + body(sayHtml(state, "wifi_body"));
  } else {
    content = headline(say(state, "problem_generic_title")) + failure(state.problem?.message ?? "");
  }
  return (
    '<div class="content">' +
    content +
    "</div>" +
    actions(
      code === "NO_HOST_IP" ? "" : help(state),
      primary(say(state, "try_again"), { type: "check" }, !!state.busy)
    )
  );
}

/** The line under the restart act when the TV says that act is the one left. */
function restartHint(state: InstallerState, code: string | null): string | null {
  if (code === "TV_NOT_RESTARTED" || code === "TV_CLOSES") return say(state, "dev_hint_restart");
  if (code === "TV_SILENT") return say(state, "dev_hint_silent");
  return null;
}

function developerMode(state: InstallerState): Page {
  const code = state.problem?.code ?? null;
  const hostIp = state.hostIp ?? "";
  const checking = !!state.busy;
  const wrong = code === "HOST_IP_OTHER" || code === "HOST_IP_LOCAL";
  const page = {
    ...developerArt(state, code),
    address: wrong ? (tvAddress(state) ?? "") : hostIp
  };
  if (code && DEVELOPER_PROBLEMS.includes(code)) {
    return { ...page, words: developerProblem(state, code) };
  }
  return {
    ...page,
    words:
      '<div class="content">' +
      headline(say(state, "dev_title")) +
      '<ol class="steps">' +
      step(sayHtml(state, "dev_step_apps")) +
      step(keys(say(state, "dev_step_keys"))) +
      step(sayHtml(state, "dev_step_switch"), addressBox(state, hostIp)) +
      step(sayHtml(state, "dev_step_restart"), "", restartHint(state, code)) +
      "</ol>" +
      // Shown by the page after three minutes without an answer.
      mini(say(state, "dev_still_waiting"), " if-still") +
      "</div>" +
      // Back here from a TV that answered: nothing is checked until the person asks.
      (state.paused && !checking
        ? actions("", primary(say(state, "dev_check_now"), { type: "check" }))
        : '<div class="acts wait">' + waitLine(state, checking) + "</div>")
  };
}

/** The TV answered: the remote can go down. Shown before the sign-in or the install. */
function ready(state: InstallerState): Page {
  const installNext = state.step === "install";
  const until = state.identity?.validUntil?.slice(0, 10) ?? null;
  return {
    art: "trusted",
    description: say(state, "art_trusted"),
    words:
      '<div class="content">' +
      headline(say(state, "ready_title")) +
      body(sayHtml(state, "ready_body")) +
      (installNext
        ? body(
            until
              ? sayHtml(state, "ready_cert_until", until).replace(
                  escapeHtml(until),
                  '<span class="nw">' + escapeHtml(until) + "</span>"
                )
              : sayHtml(state, "ready_cert")
          )
        : "") +
      "</div>" +
      actions(
        installNext ? secondary(say(state, "new_certificate"), { type: "new-certificate" }) : "",
        button(
          "pri",
          say(state, "continue_"),
          installNext
            ? { "data-ack": "", "data-act": act({ type: "install" }) }
            : { "data-ack": "" }
        )
      )
  };
}

/** The paste field for Samsung's answer, for when it cannot come back by itself. */
function pasteSheet(state: InstallerState, open: boolean): string {
  const wrong = state.problem?.code === "BAD_ANSWER" ? state.problem.message : null;
  const asking = !!state.busy;
  return (
    '<form class="sheet' +
    (open ? " open" : "") +
    '" data-form="paste" novalidate><h2 class="st">' +
    escapeHtml(say(state, "paste_title")) +
    "</h2>" +
    body(sayHtml(state, "paste_body")) +
    '<label for="answer">' +
    escapeHtml(say(state, "paste_field")) +
    "</label>" +
    '<textarea id="answer" name="answer" rows="3" spellcheck="false"' +
    (wrong ? ' aria-invalid="true" aria-describedby="answer-help"' : "") +
    (asking ? " readonly" : "") +
    "></textarea>" +
    (wrong ? '<p id="answer-help" class="help bad">' + escapeHtml(wrong) + "</p>" : "") +
    actions(
      open ? "" : button("sec", say(state, "cancel"), { "data-close": "" }),
      asking
        ? wave(null, state.busy ?? "")
        : '<button type="submit" class="btn pri">' +
            escapeHtml(say(state, "paste_send")) +
            "</button>"
    ) +
    "</form>"
  );
}

function signInLink(
  state: InstallerState,
  label: string,
  url: string | null,
  kind: string
): string {
  if (!url) return button(kind, label, {}, true);
  return (
    '<a class="btn ' +
    kind +
    '" href="' +
    escapeHtml(url) +
    '" target="_blank" rel="noopener noreferrer" data-signin>' +
    escapeHtml(label) +
    icon(EXTERNAL, " trail") +
    '<span class="sr"> (' +
    escapeHtml(say(state, "sign_in_opens")) +
    ")</span></a>"
  );
}

/** What the sign-in step says under its headline: the wait, the note or what Samsung refused. */
function signInLines(state: InstallerState, code: string | null): string {
  let content = state.busy ? working(state.busy, state.busy) : "";
  if (code === null) {
    content +=
      body(sayHtml(state, "sign_in_body"), " if-answer") +
      note(
        say(state, "sign_in_no_answer_title"),
        say(state, "sign_in_no_answer_body"),
        " if-noanswer"
      );
  } else if (code === "CALLBACK_PORT_BUSY") {
    // The note's title already says to paste; its line says only why.
    content += note(say(state, "sign_in_port_title"), say(state, "sign_in_port_body"));
  } else if (code !== "BAD_ANSWER") {
    // What Samsung did, without its status codes; the line under it says what is kept.
    content += failure(say(state, "sign_in_refused_body"), say(state, "sign_in_refused_title"));
  }
  return content + state.notices.map((notice) => mini(notice)).join("");
}

/** The sign-in's actions: one row while the answer may come by itself, one after it did not. */
function signInActions(state: InstallerState, code: string | null, pasteOpen: boolean): string {
  const url = state.signInUrl;
  if (state.busy) return actions("", "");
  if (!url) return actions("", primary(say(state, "try_again"), { type: "check" }));
  const refused = code !== null && code !== "CALLBACK_PORT_BUSY" && code !== "BAD_ANSWER";
  return (
    actions(
      pasteOpen ? "" : button("sec", say(state, "sign_in_paste_instead"), { "data-open": "paste" }),
      // With the paste field open, Send is the one main button.
      signInLink(
        state,
        say(state, refused ? "try_again" : "sign_in_go"),
        url,
        pasteOpen ? "ton" : "pri"
      ),
      " if-answer"
    ) +
    actions(
      signInLink(state, say(state, "sign_in_again"), url, "sec"),
      button("pri", say(state, "sign_in_paste"), { "data-open": "paste" }),
      " if-noanswer"
    )
  );
}

function signIn(state: InstallerState): Page {
  const code = state.problem?.code ?? null;
  // The answer cannot come by itself, or did not fit: the paste field stays open.
  const pasteOpen = code === "CALLBACK_PORT_BUSY" || code === "BAD_ANSWER";
  const main = '<div class="own">' + signInActions(state, code, pasteOpen) + "</div>";
  const idle = !state.busy && code === null;
  return {
    art: "sign-in",
    description: say(state, "art_sign_in"),
    words:
      '<div class="content"' +
      (idle ? " data-idle" : "") +
      ">" +
      headline(say(state, "sign_in_title")) +
      signInLines(state, code) +
      "</div>" +
      // Open by itself, the paste field comes after the sign-in it follows.
      (pasteOpen ? main + pasteSheet(state, pasteOpen) : pasteSheet(state, pasteOpen) + main)
  };
}

/** Developer Mode back to the TV itself: drawn as the Developer Mode step, with the TV's own address. */
function lock(state: InstallerState): Page {
  const code = state.problem?.code ?? null;
  const checking = !!state.busy;
  const restart = code === "LOCK_NOT_RESTARTED" || code === "LOCK_SILENT";
  // Still this device's address is what waiting looks like, until that is late: then it is said.
  const other = code === "LOCK_NOT_SET" ? tvAddress(state) : null;
  const address =
    code === "LOCK_OFF"
      ? say(state, "lock_hint_off")
      : state.lockLate === "not-set"
        ? say(state, "lock_hint_still_here")
        : other && other !== state.hostIp
          ? say(state, "lock_hint_not_set", other)
          : null;
  const unseen = state.lockLate === "unseen";
  const power =
    code === "LOCK_NOT_RESTARTED"
      ? say(state, "lock_hint_restart")
      : code === "LOCK_SILENT"
        ? say(state, "dev_hint_silent")
        : null;
  return {
    art: restart ? "restart" : "set",
    address: "127.0.0.1",
    description: say(state, restart ? "art_lock_restart" : "art_lock"),
    words:
      '<div class="content">' +
      headline(say(state, "lock_title")) +
      body(sayHtml(state, "lock_body")) +
      '<ol class="steps">' +
      step(sayHtml(state, "dev_step_apps")) +
      step(keys(say(state, "dev_step_keys"))) +
      step(sayHtml(state, "lock_step_address"), "", address) +
      step(sayHtml(state, "dev_step_restart"), "", power) +
      "</ol>" +
      // Only when the engine has not seen the TV for three minutes: the person says it is done.
      (unseen ? mini(say(state, "lock_still_waiting")) : "") +
      "</div>" +
      (unseen
        ? actions(
            button(
              "sec",
              say(state, "check_again"),
              { "data-act": act({ type: "check" }) },
              checking
            ),
            button("sec", say(state, "lock_by_hand"), { "data-act": act({ type: "locked" }) })
          )
        : '<div class="acts wait">' + waitLine(state, checking) + "</div>")
  };
}

/** The plain last screen: where the app is, and only what the engine adds. */
function done(state: InstallerState): Page {
  return {
    art: "done",
    description: say(state, "art_done"),
    words:
      '<div class="content">' +
      headline(say(state, "done_title")) +
      body(sayHtml(state, "done_body")) +
      state.notices.map((text) => mini(text)).join("") +
      // The installer ends by itself a moment after this (server.ts, whenFinished).
      mini(say(state, "done_finished")) +
      "</div>"
  };
}

function work(state: InstallerState, extras: ViewExtras): Page {
  if (state.step === "find") return find(state);
  if (state.step === "developer-mode") return developerMode(state);
  if (state.step === "sign-in") return signIn(state);
  if (state.step === "install" || state.step === "handoff") return install(state, extras);
  if (state.step === "lock") return lock(state);
  return done(state);
}

/** Whether the step opens on "Your TV trusts this computer" until the person continues. */
function readyFirst(state: InstallerState): boolean {
  if (state.step === "sign-in") return true;
  return state.step === "install" && !state.busy && !state.problem && !state.progress;
}

/** The step's place in the flow, as the Android app's bar shows it; Done has none. */
function stepNumber(state: InstallerState): number | null {
  if (state.step === "find") return 1;
  if (state.step === "developer-mode") return 2;
  if (state.step === "sign-in") return 3;
  if (state.step === "install" || state.step === "handoff") return 4;
  if (state.step === "lock") return 5;
  return null;
}

function position(state: InstallerState, number: number, extra = ""): string {
  return (
    '<span class="pos' +
    extra +
    '">' +
    escapeHtml(say(state, "step_of", String(number), "5")) +
    "</span>"
  );
}

function bar(state: InstallerState, extras: ViewExtras, first: boolean): string {
  const back =
    state.step === "developer-mode" ||
    state.step === "sign-in" ||
    (state.step === "install" && !state.busy && (!!state.problem || first));
  const left = back
    ? '<button type="button" class="btn back" data-back>' +
      icon(BACK) +
      escapeHtml(say(state, "nav_back")) +
      "</button>"
    : '<span class="brand"><svg viewBox="0 0 64 64" aria-hidden="true">' +
      '<rect width="64" height="64" rx="15" fill="url(#mark)"/><path d="M16 30v10a7 7 0 0 0 7 7h18a7 7 0 0 0 7-7V30" class="mk"/><rect x="24.5" y="15" width="15" height="15" rx="4" class="mb"/>' +
      "</svg>TizenShelf</span>";
  const number = stepNumber(state);
  // Before Continue, the TV's answer still belongs to Developer Mode.
  const place =
    number === null
      ? ""
      : first
        ? position(state, 2, " on-ready") + position(state, number, " on-work")
        : position(state, number);
  const update = extras.update
    ? '<a class="btn sec" href="' +
      escapeHtml(extras.update.url) +
      '" target="_blank" rel="noopener noreferrer">' +
      escapeHtml(say(state, "update_out", extras.update.version)) +
      "</a>"
    : "";
  const helpLink =
    state.step === "done"
      ? ""
      : '<a class="btn sec" href="' +
        HELP_URL +
        '" target="_blank" rel="noopener noreferrer">' +
        escapeHtml(say(state, "nav_help")) +
        "</a>";
  return (
    '<header class="bar">' +
    left +
    place +
    '<span class="fill"></span>' +
    update +
    helpLink +
    "</header>"
  );
}

/** What goes inside the page: the bar, the TV drawing and the step's words. */
export function renderView(state: InstallerState, extras: ViewExtras): string {
  const first = readyFirst(state);
  const page = work(state, extras);
  const pages = first ? [ready(state), page] : [page];
  const art = pages
    .map((shown, index) =>
      tvScreen(
        shown.art,
        shown.address ?? "",
        shown.description,
        pages.length === 1 ? "" : index === 0 ? " on-ready" : " on-work"
      )
    )
    .join("");
  const words = pages
    .map(
      (shown, index) =>
        '<section class="words ' +
        state.step +
        (pages.length === 1 ? "" : index === 0 ? " on-ready" : " on-work") +
        '">' +
        shown.words +
        "</section>"
    )
    .join("");
  return (
    bar(state, extras, first) +
    '<main class="stage" data-step="' +
    state.step +
    '"><div class="art">' +
    tvBody() +
    art +
    "</div>" +
    words +
    "</main>"
  );
}

/** The whole page; its script and stylesheet are served next to it. */
export function renderPage(state: InstallerState, extras: ViewExtras): string {
  return (
    '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta name="color-scheme" content="light dark">' +
    "<title>" +
    escapeHtml(say(state, "page_title")) +
    "</title>" +
    '<link rel="stylesheet" href="style.css"></head><body>' +
    '<div id="app" data-step="' +
    state.step +
    '">' +
    renderView(state, extras) +
    "</div>" +
    // Outside the redraw: shown by the page when the installer stops answering.
    '<p class="offline" role="alert">' +
    escapeHtml(say(state, "offline")) +
    "</p>" +
    '<script src="app.js"></script></body></html>'
  );
}

export { CLIENT_SCRIPT, stylesheet };
