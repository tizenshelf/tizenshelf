// SPDX-License-Identifier: GPL-3.0-only
// The installer's page: the same steps, words and drawings as the phone installer
// (installer-android/android-src/Screens.kt), laid out for a desktop browser window: the TV
// drawing on the left, the step's words and its actions on the right.

import type { InstallerState } from "../engine/types";
import { installerLanguage, useInstallerLanguage } from "@tizenshelf/core/dist/installer-strings";
import { escapeHtml, tvBody, tvScreen } from "./art";
import { install } from "./install-page";
import {
  BACK,
  CHECK,
  ERROR,
  EXTERNAL,
  HELP_URL,
  TV,
  act,
  actions,
  addressBox,
  body,
  button,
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
  sayWords,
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
  const asking = state.busy?.key === "address_asking";
  const wrong =
    state.problem?.code === "NO_TV_AT_ADDRESS" ? sayWords(state, state.problem.words) : null;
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
        ? wave(null, sayWords(state, state.busy))
        : '<button type="submit" class="btn pri">' +
            escapeHtml(say(state, "address_go")) +
            "</button>"
    ) +
    "</form>"
  );
}

/** The TVs found: one, or a choice of them. */
function foundTvs(state: InstallerState): string {
  if (state.tvs.length === 1) {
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

/** Next on the TV found, or on the one chosen from several. */
function findNext(state: InstallerState, busy: boolean): string {
  if (state.tvs.length === 1) {
    return primary(say(state, "find_next"), { type: "choose", ip: state.tvs[0].ip }, busy);
  }
  return button("pri", say(state, "find_next"), { "data-choose": "" }, busy);
}

/** The four states of the step, each said in one line: no Wi-Fi, looking, none found, found. */
function find(state: InstallerState): Page {
  const code = state.problem?.code;
  const busy = !!state.busy;
  const scanning = state.busy?.key === "find_looking";
  const again = (kind: string): string =>
    button(kind, say(state, "find_search_again"), { "data-act": act({ type: "scan" }) }, busy);
  // A problem the four states do not name (a failed scan, a TV gone from the list) shows as is.
  const other =
    state.problem && !["NO_TV", "NO_TV_AT_ADDRESS", "NO_HOST_IP"].includes(state.problem.code)
      ? failure(sayWords(state, state.problem.words))
      : "";
  let content: string;
  let main: string;
  let art: "no-tv" | "found" = "found";
  if (scanning || (state.tvs.length === 0 && !state.problem)) {
    content =
      headline(say(state, "find_looking")) +
      body(sayHtml(state, "find_body")) +
      (scanning ? wave(null, say(state, "find_looking")) : "");
    // The address can be typed while the search runs; it is asked once the search ends.
    main = actions(button("sec", say(state, "find_enter_address"), { "data-open": "address" }), "");
  } else if (code === "NO_HOST_IP") {
    art = "no-tv";
    content = headline(say(state, "find_wifi_title")) + body(sayHtml(state, "find_wifi_body"));
    main = actions("", button("pri", say(state, "network_settings"), { "data-settings": "" }));
  } else if (state.tvs.length > 0) {
    content = foundTvs(state) + other;
    main = actions(again("sec"), findNext(state, busy));
  } else {
    art = "no-tv";
    content =
      headline(say(state, "find_none_title")) +
      body(sayHtml(state, "find_none_body")) +
      other +
      button("sec inline", say(state, "address_title"), { "data-open": "address" }, busy);
    main = actions("", again("pri"));
  }
  const autoscan = state.tvs.length === 0 && !busy && !state.problem;
  return {
    art,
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
    const text = sayWords(state, state.busy);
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
  // The drawing shows Developer mode on only once the TV reported it.
  if (code === "TV_NO_ANSWER" || state.remoteSeen > 0) {
    return { art: "set", description: say(state, "art_set", hostIp) };
  }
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
      // The same press as the step: it types the right address over the wrong one.
      (state.remoteStop
        ? byHand(state, state.hostIp ?? "", "lock_step_address", "dev_or_enter")
        : '<ol class="steps">' +
          step(setUp(state, state.hostIp ?? "", sayHtml(state, "auto_intro")), "", null, true) +
          "</ol>");
  } else if (code === "TV_NO_ANSWER") {
    // The heading says it; the line under it, where to look.
    content =
      headline(say(state, "problem_network_title")) + failure(say(state, "problem_network_body"));
  } else if (code === "NO_HOST_IP") {
    content = headline(say(state, "wifi_title")) + body(sayHtml(state, "wifi_body"));
  } else {
    content =
      headline(say(state, "problem_generic_title")) +
      failure(sayWords(state, state.problem?.words));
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
  // Back here from a TV that answered: nothing is checked until the person asks.
  const foot =
    state.paused && !checking
      ? actions("", primary(say(state, "dev_check_now"), { type: "check" }))
      : '<div class="acts wait">' + waitLine(state, checking) + "</div>";
  // Once the TV reported the saved address, the tick above says it: no line in the warning colour.
  const restartAct = step(
    sayHtml(state, "dev_step_restart"),
    "",
    state.remoteSeen === 2 ? null : restartHint(state, code)
  );
  return {
    ...page,
    words:
      '<div class="content">' +
      headline(say(state, "dev_title")) +
      (state.remoteStop
        ? body(sayHtml(state, STOP_WORDS[state.remoteStop])) +
          byHand(state, hostIp, "dev_step_switch", "dev_or_enter", restartAct)
        : '<ol class="steps">' +
          step(setUp(state, hostIp, sayHtml(state, "auto_intro")), "", null, true) +
          restartAct +
          "</ol>") +
      // Shown by the page after three minutes without an answer.
      mini(say(state, "dev_still_waiting"), " if-still") +
      "</div>" +
      foot
  };
}

/**
 * The steps with the remote, where the installer cannot see the TV's screen: Apps, the keys, the
 * dialog (`switchKey`), where the press types the address or the person enters it (`enterKey`).
 */
function byHand(
  state: InstallerState,
  address: string,
  switchKey: "dev_step_switch" | "lock_step_address",
  enterKey: "dev_or_enter" | "lock_or_enter",
  after = ""
): string {
  return (
    '<ol class="steps">' +
    step(sayHtml(state, "dev_step_apps")) +
    step(keys(say(state, "dev_step_keys"))) +
    step(
      keys(say(state, switchKey)),
      typePress(state, address) +
        orElse(sayHtml(state, enterKey)) +
        (address === "127.0.0.1" ? "" : addressBox(state, address, false))
    ) +
    after +
    "</ol>"
  );
}

/** The smaller press that only types the address, into a dialog the person opened. */
function typePress(state: InstallerState, address: string): string {
  const working = state.remote !== null && REMOTE_WORKING.includes(state.remote);
  return (
    '<div class="press">' +
    button(
      "ton" + (working && state.remoteFor === "type" ? " held" : ""),
      say(state, "remote_type", address),
      { "data-act": act({ type: "tv-type-address" }) },
      working || !address
    ) +
    "</div>"
  );
}

/**
 * The press that sets Developer mode up on the TV, and under it what the TV did: each line only once
 * the TV reported it. Before the press, and after a refusal, `intro` says what the press does. Once
 * the address is typed, the way on for a TV where the dialog did not open stands below.
 */
function setUp(state: InstallerState, address: string, intro: string): string {
  const { remote, remoteSeen: seen } = state;
  const working = remote !== null && REMOTE_WORKING.includes(remote);
  let said: string;
  if (remote === "connecting") said = answer("work", DOT, sayHtml(state, "remote_connecting"));
  else if (remote === "allow") said = answer("ask", icon(TV), sayHtml(state, "remote_allow"));
  else if (remote === "sending") said = answer("work", DOT, sayHtml(state, "remote_sending"));
  else if (remote === "denied") {
    said = answer("bad", icon(ERROR), sayHtml(state, "remote_denied")) + orElse(intro);
  } else if (remote === "failed") {
    said = answer("bad", icon(ERROR), sayHtml(state, "remote_failed")) + orElse(intro);
  } else if (remote === "on" || remote === "sent") {
    // A TV where the dialog did not open: the person opens it, and the smaller press types.
    const noDialog = orElse(keys(say(state, "auto_no_dialog"))) + typePress(state, address);
    said =
      (seen > 0 ? answer("ok", icon(CHECK), sayHtml(state, "auto_on")) : "") +
      (seen === 2
        ? answer("ok", icon(CHECK), sayHtml(state, "auto_address", address))
        : answer(
            "ask",
            icon(TV),
            sayHtml(state, remote === "on" ? "auto_choose_on" : "auto_choose_ok")
          ) + noDialog);
  } else said = orElse(intro);
  return (
    '<div class="press">' +
    button(
      "ton" + (working && state.remoteFor === "set-up" ? " held" : ""),
      say(state, "auto_press"),
      { "data-act": act({ type: "tv-set-up" }) },
      working
    ) +
    '</div><div class="answer"><div role="status" class="lines">' +
    said +
    "</div></div>"
  );
}

/** Why the set-up stopped, said above the steps with the remote. */
const STOP_WORDS = {
  old: "auto_old",
  silent: "auto_silent",
  "not-taken": "auto_not_taken"
} as const;

const REMOTE_WORKING = ["connecting", "allow", "sending"];
const DOT = '<i class="dot"></i>';

function answer(kind: string, mark: string, html: string): string {
  return '<p class="said ' + kind + '">' + mark + "<span>" + html + "</span></p>";
}

/** What the TV does with the press of "Open on the TV". */
function openAnswer(state: InstallerState): string {
  const said =
    state.opening === "opening"
      ? answer("work", DOT, sayHtml(state, "there_opening"))
      : state.opening === "failed"
        ? answer("bad", icon(ERROR), sayHtml(state, "there_failed"))
        : state.opening === "open"
          ? answer("ok", icon(CHECK), sayHtml(state, "there_opened"))
          : "";
  // The longest answer keeps its room from the start: the buttons do not move under the pointer.
  return (
    '<div class="answer"><div role="status">' +
    said +
    '</div><div class="keep" aria-hidden="true">' +
    answer("bad", icon(ERROR), sayHtml(state, "there_failed")) +
    "</div></div>"
  );
}

/**
 * The TV has TizenShelf already: open it there, where it updates itself. Once an older one is open,
 * the page says where its update is; the way to set it up again stays beside it.
 */
function there(state: InstallerState, extras: ViewExtras): Page {
  const store = state.store;
  const open = state.opening === "open";
  const broken = secondary(say(state, "there_broken"), { type: "set-up-again" });
  const finish = extras.quits ? button("pri", say(state, "done"), { "data-quit": "" }) : "";
  const page = { art: "done" as const, description: say(state, "art_done") };
  if (open && store?.old) {
    return {
      ...page,
      words:
        '<div class="content">' +
        headline(say(state, "update_title")) +
        body(sayHtml(state, "update_body")) +
        '<ol class="steps">' +
        step(sayHtml(state, "update_list")) +
        step(sayHtml(state, "update_go")) +
        "</ol>" +
        mini(say(state, "update_none")) +
        "</div>" +
        actions(broken, finish)
    };
  }
  const opening = state.opening === "opening";
  const main = open
    ? finish
    : button(
        opening ? "pri held" : "pri",
        say(state, "there_open"),
        { "data-act": act({ type: "open-store" }) },
        opening
      );
  return {
    ...page,
    words:
      '<div class="content">' +
      headline(say(state, "fail_other_cert_title")) +
      body(sayHtml(state, store?.old ? "there_body" : "there_current", store?.version ?? "")) +
      openAnswer(state) +
      "</div>" +
      actions(broken, main)
  };
}

/** A new certificate deletes what the TizenShelf on the TV has: said before the sign-in, the way back first. */
function warning(state: InstallerState): Page {
  const lost = (key: "warn_settings" | "warn_apps"): string =>
    '<li class="miss">' + icon(ERROR) + "<span>" + escapeHtml(say(state, key)) + "</span></li>";
  return {
    art: "sign-in",
    description: say(state, "art_sign_in"),
    words:
      '<div class="content">' +
      headline(say(state, "warn_title")) +
      body(sayHtml(state, "warn_body")) +
      '<ul class="phases">' +
      lost("warn_settings") +
      lost("warn_apps") +
      "</ul>" +
      body(sayHtml(state, "warn_ask")) +
      "</div>" +
      actions(
        // Read and chosen here: the sign-in opens at once, without "Your TV trusts this computer".
        button("sec", say(state, "warn_go"), {
          "data-ack": "",
          "data-act": act({ type: "set-up-again" })
        }),
        primary(say(state, "nav_back"), { type: "back" })
      )
  };
}

/** The other way to do what the button above it does: with the remote, or by hand. */
function orElse(html: string): string {
  return '<p class="or">' + html + "</p>";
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
  const wrong = state.problem?.code === "BAD_ANSWER" ? sayWords(state, state.problem.words) : null;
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
        ? wave(null, sayWords(state, state.busy))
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
  const busy = sayWords(state, state.busy);
  let content = busy ? working(busy, busy) : "";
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
  } else if (code === "RENEWAL_REFUSED") {
    content += failure(say(state, "renew_refused_body"), say(state, "renew_refused_title"));
  } else if (code !== "BAD_ANSWER") {
    // What Samsung did, without its status codes; the line under it says what is kept.
    content += failure(say(state, "sign_in_refused_body"), say(state, "sign_in_refused_title"));
  }
  return content + state.notices.map((notice) => mini(sayWords(state, notice))).join("");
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

/** A wait that ends by itself: the wave, and what it waits for. */
function waiting(text: string): string {
  return '<div class="acts wait">' + working(text, text) + "</div>";
}

/**
 * The last step has three moments, each a page of its own: the address, the restart, and the TV on
 * its way back. Where the engine cannot see the restart, the person may say that there was one.
 */
function lock(state: InstallerState): Page {
  const code = state.problem?.code ?? null;
  const foot = (text: string): string => {
    const missed =
      state.lockLate === "restart"
        ? "restart_missed"
        : state.lockLate === "unseen"
          ? "lock_still_waiting"
          : null;
    if (!missed) return waiting(text);
    return (
      '<div class="acts stack">' +
      mini(say(state, missed)) +
      button("ton", say(state, "lock_restarted"), { "data-act": act({ type: "locked" }) }) +
      "</div>"
    );
  };
  if (code === "LOCK_NOT_RESTARTED") return restart(state, foot(say(state, "restart_waiting")));
  if (code === "LOCK_RESTARTING") {
    return {
      art: "restarting",
      description: say(state, "art_restarting"),
      words:
        '<div class="content">' +
        headline(say(state, "restarting_title")) +
        body(sayHtml(state, "restarting_body")) +
        "</div>" +
        foot(say(state, "restarting_waiting"))
    };
  }
  // Off the network the foot says so: the steps above wait for nothing then.
  return lockAddress(
    state,
    foot(say(state, state.problem?.code === "NO_HOST_IP" ? "wifi_body" : "lock_waiting"))
  );
}

/** Developer Mode back to the TV itself: drawn as the Developer Mode step, with the TV's own address. */
function lockAddress(state: InstallerState, foot: string): Page {
  const code = state.problem?.code ?? null;
  // Still this device's address is what waiting looks like, until that is late: then it is said.
  const other = code === "LOCK_NOT_SET" ? tvAddress(state) : null;
  const hint =
    code === "LOCK_OFF"
      ? say(state, "lock_hint_off")
      : code === "LOCK_SILENT"
        ? say(state, "dev_hint_silent")
        : state.lockLate === "not-set"
          ? say(state, "lock_hint_still_here")
          : other && other !== state.hostIp
            ? say(state, "lock_hint_not_set", other)
            : null;
  return {
    art: "set",
    address: "127.0.0.1",
    description: say(state, "art_lock"),
    words:
      '<div class="content">' +
      headline(say(state, "lock_title")) +
      body(sayHtml(state, "lock_body")) +
      (state.remoteStop
        ? body(sayHtml(state, STOP_WORDS[state.remoteStop])) +
          byHand(state, "127.0.0.1", "lock_step_address", "lock_or_enter")
        : setUp(state, "127.0.0.1", sayHtml(state, "auto_lock_intro"))) +
      (hint ? '<p class="att" role="status">' + escapeHtml(hint) + "</p>" : "") +
      "</div>" +
      foot
  };
}

function restart(state: InstallerState, foot: string): Page {
  return {
    art: "restart-now",
    address: "127.0.0.1",
    description: say(state, "art_lock_restart"),
    words:
      '<div class="content">' +
      headline(say(state, "restart_title")) +
      body(sayHtml(state, "restart_body")) +
      '<ol class="steps">' +
      step(sayHtml(state, "restart_hold")) +
      step(sayHtml(state, "restart_release")) +
      "</ol></div>" +
      foot
  };
}

/**
 * The last screen says what was seen: the version the TV names, and its restart. A restart that was not
 * seen comes first, with the way back; an update on the TV needed none.
 */
function done(state: InstallerState, extras: ViewExtras): Page {
  const { restartSeen: seen, store } = state;
  const row = (kind: string, path: string, text: string): string =>
    '<li class="' + kind + '">' + icon(path) + "<span>" + escapeHtml(text) + "</span></li>";
  // The TV's own answer, where it gave one.
  const version = row(
    "done",
    CHECK,
    store ? say(state, "updated_version", store.version) : say(state, "done_on_tv")
  );
  const quit = (kind: string): string =>
    extras.quits ? button(kind, say(state, "done"), { "data-quit": "" }) : "";
  const updated = !!store && store.version !== store.before;
  if (!seen && !updated) {
    return {
      art: "restart-now",
      address: "127.0.0.1",
      description: say(state, "art_lock_restart"),
      words:
        '<div class="content">' +
        headline(say(state, "unproven_title")) +
        body(sayHtml(state, "unproven_body")) +
        '<ul class="phases">' +
        version +
        row("miss", ERROR, say(state, "unproven_row")) +
        "</ul>" +
        body(sayHtml(state, "unproven_check")) +
        "</div>" +
        actions(quit("sec"), primary(say(state, "unproven_back"), { type: "back" }))
    };
  }
  const renewed = state.identity?.renewal === true && !store;
  const words = updated
    ? headline(say(state, "updated_title"))
    : headline(say(state, renewed ? "renewed_title" : "done_title")) +
      body(sayHtml(state, renewed ? "renewed_body" : "done_body"));
  return {
    art: "done",
    description: say(state, "art_done"),
    words:
      '<div class="content">' +
      words +
      '<ul class="phases">' +
      version +
      (seen ? row("done", CHECK, say(state, "done_restarted")) : "") +
      "</ul>" +
      // In a browser the installer ends by itself a moment after this (server.ts, whenFinished).
      (extras.quits ? "" : mini(say(state, "done_finished"))) +
      "</div>" +
      (extras.quits ? actions("", quit("pri")) : "")
  };
}

function work(state: InstallerState, extras: ViewExtras): Page {
  if (state.step === "find") return find(state);
  if (state.step === "there") return there(state, extras);
  if (state.step === "developer-mode") return developerMode(state);
  if (state.step === "warning") return warning(state);
  if (state.step === "sign-in") return signIn(state);
  if (state.step === "install" || state.step === "handoff") return install(state, extras);
  if (state.step === "lock") return lock(state);
  return done(state, extras);
}

/** Whether the step opens on "Your TV trusts this computer" until the person continues. */
function readyFirst(state: InstallerState): boolean {
  if (state.step === "sign-in") return true;
  return state.step === "install" && !state.busy && !state.problem && !state.progress;
}

/** The step's place in the flow, as the Android app's bar shows it; Done has none. */
function stepNumber(state: InstallerState): number | null {
  if (state.step === "find" || state.step === "there") return 1;
  if (state.step === "developer-mode") return 2;
  if (state.step === "warning" || state.step === "sign-in") return 3;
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

function bar(state: InstallerState, extras: ViewExtras, first: boolean, lang: string): string {
  const back =
    state.step === "there" ||
    state.step === "developer-mode" ||
    state.step === "warning" ||
    state.step === "sign-in" ||
    (state.step === "install" && !state.busy && (!!state.problem || first));
  const left = back
    ? '<button type="button" class="btn back" data-back>' +
      icon(BACK, " flip") +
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
  const install = extras.update?.install;
  const update = !extras.update
    ? ""
    : install === "ready" || install === "busy"
      ? '<button class="btn sec" data-update' +
        (install === "busy" ? " disabled" : "") +
        ">" +
        escapeHtml(
          say(state, install === "busy" ? "update_busy" : "update_now", extras.update.version)
        ) +
        "</button>"
      : '<a class="btn sec" href="' +
        escapeHtml(extras.update.url) +
        '" target="_blank" rel="noopener noreferrer">' +
        escapeHtml(say(state, "update_out", extras.update.version)) +
        "</a>";
  const helpLink =
    state.step === "done"
      ? ""
      : '<a class="btn sec" href="' +
        HELP_URL +
        '" target="_blank" rel="noopener noreferrer">' +
        escapeHtml(say(state, "nav_help")) +
        "</a>";
  return (
    '<header class="bar"' +
    lang +
    ">" +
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
  // The language of the system the installer runs on (the web view's, or Node's from LANG).
  const language = installerLanguage(extras.lang ?? Intl.DateTimeFormat().resolvedOptions().locale);
  useInstallerLanguage(language.code);
  const lang = ' lang="' + language.code + '"' + (language.rtl ? ' dir="rtl"' : "");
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
    bar(state, extras, first, lang) +
    "<main" +
    lang +
    ' class="stage" data-step="' +
    state.step +
    // The drawing is of the TV, laid out as the TV shows it: never mirrored.
    '"><div class="art" dir="ltr">' +
    tvBody() +
    art +
    "</div>" +
    words +
    "</main>"
  );
}

/** The whole page; its script and stylesheet are served next to it. */
export function renderPage(state: InstallerState, extras: ViewExtras): string {
  // First: the view picks the language the title and the offline line use too.
  const view = renderView(state, extras);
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
    view +
    "</div>" +
    // Outside the redraw: shown by the page when the installer stops answering.
    '<p class="offline" role="alert">' +
    escapeHtml(say(state, "offline")) +
    "</p>" +
    '<script src="app.js"></script></body></html>'
  );
}

export { CLIENT_SCRIPT, stylesheet };
