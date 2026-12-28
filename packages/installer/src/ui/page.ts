// SPDX-License-Identifier: GPL-3.0-only
// The installer's page: the same steps, words and drawings as the phone installer
// (installer-android/android-src/Screens.kt), laid out for a desktop browser window: the TV
// drawing on the left, the step's words and its actions on the right.

import { UNRELEASED } from "../engine/there";
import { previousStep, type InstallerState } from "../engine/types";
import {
  installerLanguage,
  useInstallerLanguage,
  type InstallerString
} from "@tizenshelf/core/dist/installer-strings";
import { escapeHtml, tvDefs, tvWindow } from "./art";
import { install } from "./install-page";
import {
  CHECK,
  ERROR,
  EXTERNAL,
  HELP_URL,
  TV,
  act,
  actions,
  addressParts,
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
  READ_FIRST,
  say,
  sayHtml,
  sayWords,
  secondary,
  step,
  tvAddress,
  tvName,
  type Page,
  type ViewExtras,
  working
} from "./parts";
import { stylesheet } from "./style";
import { CLIENT_SCRIPT } from "./client";

export { escapeHtml };
export type { ViewExtras };

// ---- The pages ----------------------------------------------------------------------------

/** The address entry: a state of the find step, open when the person asks for it. */
function addressSheet(state: InstallerState): string {
  const asking = state.busy?.key === "address_asking";
  const wrong =
    state.problem?.code === "NO_TV_AT_ADDRESS" ? sayWords(state, state.problem.words) : null;
  return (
    '<form class="sheet" data-form="address" novalidate><h2 class="hl">' +
    escapeHtml(say(state, "address_title")) +
    "</h2>" +
    (wrong ? "" : body(sayHtml(state, "address_where"))) +
    '<label class="sr" for="tv-ip">' +
    escapeHtml(say(state, "address_label")) +
    "</label>" +
    '<input id="tv-ip" name="ip" inputmode="decimal" autocomplete="off" spellcheck="false" placeholder="' +
    escapeHtml(say(state, "address_label")) +
    '"' +
    (wrong ? ' aria-invalid="true" aria-describedby="tv-ip-help"' : "") +
    (asking ? " readonly" : "") +
    ">" +
    (wrong
      ? '<p id="tv-ip-help" class="help bad">' + icon(ERROR) + escapeHtml(wrong) + "</p>"
      : "") +
    actions(
      button("sec", say(state, "cancel"), { "data-close": "" }),
      asking
        ? working(sayWords(state, state.busy), sayWords(state, state.busy))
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
  let art: "search" | "no-tv" | "wifi" | "found" = scanning ? "search" : "found";
  if (scanning || (state.tvs.length === 0 && !state.problem)) {
    content = headline(say(state, "find_looking")) + body(sayHtml(state, "find_body"));
    // The address can be typed while the search runs; it is asked once the search ends.
    main = actions(
      button("sec", say(state, "find_enter_address"), { "data-open": "address" }),
      working(say(state, "find_searching"), say(state, "find_looking"))
    );
  } else if (code === "NO_HOST_IP") {
    content = headline(say(state, "find_wifi_title")) + body(sayHtml(state, "find_wifi_body"));
    art = "wifi";
    main = actions("", button("pri", say(state, "network_settings"), { "data-settings": "" }));
  } else if (state.tvs.length > 0) {
    content = foundTvs(state) + other;
    // The names before the press: one of several is chosen already.
    main = actions(again("sec"), findNext(state, busy), state.tvs.length > 1 ? READ_FIRST : "");
  } else {
    art = "no-tv";
    content =
      headline(say(state, "find_none_title")) + body(sayHtml(state, "find_none_body")) + other;
    main = actions(
      button("sec", say(state, "find_enter_address"), { "data-open": "address" }, busy),
      again("pri")
    );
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

/**
 * The wait for the TV, which checks by itself: the held button says what it waits for. Once it has
 * run a while (the page sets data-late), the likeliest question shows and the button checks at once.
 */
function waitLine(state: InstallerState, checking: boolean, silent: boolean): string {
  if (checking) return waitingLine(sayWords(state, state.busy));
  return (
    '<span class="if-early"' +
    (silent ? " data-off" : "") +
    ">" +
    waitingLine(say(state, silent ? "dev_waiting_restart" : "dev_waiting")) +
    "</span>" +
    mini(say(state, "dev_late"), " if-late") +
    button("sec if-late", say(state, "check_again"), { "data-act": act({ type: "check" }) })
  );
}

/** A wait under a page whose main action is above it: the line under way, not a second button. */
function waitingLine(text: string): string {
  return '<p class="waiting" role="status">' + DOT + escapeHtml(text) + "</p>";
}

/** The drawing: the TV's wrong address, a restart, the setting, or Developer Mode itself. */
function developerArt(
  state: InstallerState,
  code: string | null
): Pick<Page, "art" | "description"> & Partial<Pick<Page, "address">> {
  const hostIp = state.hostIp ?? "";
  if (code === "HOST_IP_OTHER" || code === "HOST_IP_LOCAL") {
    return { art: "address-wrong", description: say(state, "art_address_wrong") };
  }
  if (code === "TV_CLOSES" || code === "TV_NOT_RESTARTED" || code === "TV_SILENT") {
    return { art: "set", description: say(state, "art_restart", hostIp) };
  }
  // The drawing shows Developer mode on once the address was typed into it.
  if (code === "TV_NO_ANSWER" || state.remote === "sent") {
    return { art: "set", description: say(state, "art_set", hostIp) };
  }
  return { ...asReported(state), description: say(state, "art_developer", hostIp) };
}

/** Before the typing, the drawing shows what the TV reported: its switch and its address, if any. */
function asReported(state: InstallerState): Pick<Page, "art" | "address"> {
  return {
    art: state.tv?.developerMode ? "developer-on" : "developer",
    address: state.tv?.developerIp ?? ""
  };
}

/** A problem that stops the wait: what is wrong, and Try again. */
function developerProblem(state: InstallerState, code: string): string {
  let content: string;
  if (code === "TV_NO_ANSWER") {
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
      button("pri", say(state, "try_again"), { "data-act": act({ type: "check" }) }, !!state.busy)
    )
  );
}

const DEVELOPER_PROBLEMS = ["TV_NO_ANSWER", "NO_HOST_IP", "FAILED"];

function developerMode(state: InstallerState): Page {
  const code = state.problem?.code ?? null;
  const hostIp = state.hostIp ?? "";
  const wrong = code === "HOST_IP_OTHER" || code === "HOST_IP_LOCAL";
  const page = {
    address: wrong ? (tvAddress(state) ?? "") : hostIp,
    ...developerArt(state, code)
  };
  if (code && DEVELOPER_PROBLEMS.includes(code)) {
    return { ...page, words: developerProblem(state, code) };
  }
  // Until the first check answered, the steps are not shown: a TV that trusts this device goes on.
  if (state.firstCheck) {
    return {
      ...page,
      words:
        '<div class="content">' +
        headline(say(state, "dev_title")) +
        "</div>" +
        waiting(say(state, "dev_checking"))
    };
  }
  // A wrong address after the restart: what the TV has, then the same steps again.
  const has = tvAddress(state);
  const opening = wrong
    ? {
        title: say(state, "problem_address_title"),
        intro:
          body(
            has
              ? sayHtml(state, "problem_address_has", has)
              : sayHtml(state, "problem_address_unknown")
          ) + body(sayHtml(state, "guided_apps"))
      }
    : {
        title: say(state, "dev_title"),
        intro:
          (code === "DEVELOPER_MODE_OFF" ? startedWith(say(state, "lock_hint_off")) : "") +
          body(sayHtml(state, "guided_apps"))
      };
  // Back here from a TV that answered: nothing is checked until the person asks.
  const foot =
    state.paused && !state.busy
      ? actions("", secondary(say(state, "dev_check_now"), { type: "check" }))
      : '<div class="acts stack wait">' +
        waitLine(state, !!state.busy, code === "TV_SILENT") +
        "</div>";
  return {
    ...page,
    // Back from a TV that answered, or a check by hand under way: the foot says so on every page.
    words: guided(state, hostIp, opening, foot, state.paused || !!state.busy)
  };
}

/** What the TV started with, where the title stays the same: said to a screen reader too. */
function startedWith(said: string): string {
  return '<p class="body" role="status">' + escapeHtml(said) + "</p>";
}

/**
 * The steps on the TV, one page each as the person goes: open the dialog with a press ("open"),
 * say whether it opened and have the address typed ("ask"), then check it, choose OK and restart
 * ("check"). The TV reports nothing of its dialog, so each page asks for an act, never claims a
 * result. What a press is doing is a line of its own under the buttons.
 */
function guided(
  state: InstallerState,
  address: string,
  opening: { title: string; intro: string },
  foot: string,
  footAlways = false
): string {
  const after = footAlways ? foot : "";
  const { remote } = state;
  const working = remote !== null && REMOTE_WORKING.includes(remote);
  const typing = state.remoteFor === "type" && remote !== "sent";
  const type = (label: string, kind: string): string =>
    button(kind, label, { "data-act": act({ type: "tv-type-address" }) }, working);
  const open = (kind: string): string =>
    button(kind, say(state, "guided_open"), { "data-act": act({ type: "tv-set-up" }) }, working);
  // The check starts with the first typed digit: the address lights part by part as keys go.
  const lighting =
    remote === "sending" && state.remoteFor === "type" && !!state.typed?.parts.some(Boolean);
  // The dialog did not open: the same steps, with the one that opens it by hand.
  const manual = remote === "no-dialog";
  // A set-up that was begun for the wrong TV opens here again. The last step has nothing before it.
  const back =
    state.step === "developer-mode" ? secondary(say(state, "nav_back"), { type: "back" }) : "";
  if (remote === "sent" || manual || lighting) {
    return (
      '<div class="content">' +
      headline(say(state, manual ? "guided_open" : "guided_check_title")) +
      addressParts(state, address) +
      (remote === "sent" || manual
        ? '<ol class="steps">' +
          (manual
            ? step(sayHtml(state, "guided_apps")) +
              step(keys(say(state, "guided_manual"))) +
              step(sayHtml(state, "remote_type", address))
            : "") +
          step(sayHtml(state, "auto_check")) +
          step(sayHtml(state, "dev_step_restart")) +
          "</ol>"
        : "") +
      "</div>" +
      (manual
        ? foot + actions(open("sec"), type(say(state, "remote_type", address), "pri"))
        : remote === "sent"
          ? foot + actions(type(say(state, "guided_again"), "sec"), "")
          : pressStatus(state))
    );
  }
  if (remote === "on" || typing) {
    return (
      '<div class="content">' +
      // The question is answered while the address is typed: the step's own title stands then.
      headline(working ? opening.title : say(state, "guided_ask_title")) +
      "</div>" +
      // While the keys go, the presses give way to the line that says so.
      (working
        ? ""
        : actions(
            secondary(say(state, "guided_no"), { type: "tv-no-dialog" }),
            type(say(state, "guided_yes", address), "pri")
          )) +
      pressStatus(state) +
      after
    );
  }
  return (
    '<div class="content">' +
    headline(opening.title) +
    opening.intro +
    "</div>" +
    (working ? "" : actions(back, open("pri"), back ? READ_FIRST : "")) +
    pressStatus(state, say(state, "guided_once")) +
    after
  );
}

/** What a press is doing, or `idle` before it: a line in its own place, with room kept for it. */
function pressStatus(state: InstallerState, idle = ""): string {
  const { remote } = state;
  let said = idle ? '<p class="mini">' + escapeHtml(idle) + "</p>" : "";
  if (remote === "connecting") said = answer("work", DOT, sayHtml(state, "remote_connecting"));
  else if (remote === "allow") said = answer("ask", icon(TV), sayHtml(state, "remote_allow"));
  else if (remote === "sending") said = answer("work", DOT, sayHtml(state, "remote_sending"));
  else if (remote === "denied") said = answer("bad", icon(ERROR), sayHtml(state, "remote_denied"));
  else if (remote === "elsewhere")
    said = answer("bad", icon(ERROR), sayHtml(state, "remote_elsewhere"));
  else if (remote === "failed" || state.remoteStop === "silent") {
    said = answer("bad", icon(ERROR), sayHtml(state, "remote_failed"));
  }
  return '<div class="status" role="status">' + said + "</div>";
}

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
  if (state.refused) {
    return {
      ...page,
      words:
        '<div class="content">' +
        headline(say(state, "fail_other_cert_title")) +
        failure(say(state, "there_refused")) +
        "</div>" +
        actions(broken, primary(say(state, "there_finish"), { type: "point-back" }))
    };
  }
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
  // While the TV opens it, the line above says so; the press comes back when there is something to press.
  const main = open
    ? finish
    : state.opening === "opening"
      ? ""
      : primary(say(state, "there_open"), { type: "open-store" });
  return {
    ...page,
    words:
      '<div class="content">' +
      headline(say(state, "fail_other_cert_title")) +
      body(
        !store || store.version === UNRELEASED
          ? sayHtml(state, "there_nothing")
          : sayHtml(state, store.old ? "there_body" : "there_current", store.version)
      ) +
      openAnswer(state) +
      "</div>" +
      actions(broken, main)
  };
}

/**
 * The ways to repair the TizenShelf on the TV, the one that deletes nothing first: a renewal, unless this
 * computer has its key. Where the TV refuses the store, the set-up left over comes first.
 */
function repair(state: InstallerState): Page {
  const { refused, keeps } = state;
  const renews = state.renews && !refused;
  const again = { type: "set-up-again" } as const;
  return {
    art: "done",
    description: say(state, "art_done"),
    words:
      '<div class="content">' +
      headline(say(state, "repair_title")) +
      (refused ? failure(say(state, "there_refused")) : "") +
      (renews ? body(sayHtml(state, "repair_renew_hint")) : "") +
      body(sayHtml(state, keeps ? "repair_keeps" : "repair_new")) +
      (keeps ? "" : mini(say(state, "replace_lost_body")).replace(/&lt;(\/?b)&gt;/g, "<$1>")) +
      "</div>" +
      (refused
        ? actions(
            secondary(say(state, "install_again"), again),
            primary(say(state, "there_finish"), { type: "point-back" }),
            READ_FIRST
          )
        : renews
          ? actions(
              secondary(say(state, "install_again"), again),
              primary(say(state, "repair_renew"), { type: "renew" }),
              READ_FIRST
            )
          : actions("", primary(say(state, "install_again"), again), READ_FIRST))
  };
}

/** A new certificate deletes what the TizenShelf on the TV has: said before the sign-in, the way back first. */
function warning(state: InstallerState): Page {
  const lost = (key: "warn_settings" | "warn_apps"): string =>
    '<li class="miss">' + icon(ERROR) + "<span>" + escapeHtml(say(state, key)) + "</span></li>";
  return {
    art: "there",
    description: say(state, "art_done"),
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
        primary(say(state, "nav_back"), { type: "back" }),
        READ_FIRST
      )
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

/**
 * The paste field for Samsung's answer, for when it cannot come back by itself. `open`: it takes the
 * place of the step's own actions, so the way to Samsung's page stands beside Send.
 */
function pasteSheet(state: InstallerState, open: boolean): string {
  const wrong = state.problem?.code === "BAD_ANSWER" ? sayWords(state, state.problem.words) : null;
  const asking = !!state.busy;
  return (
    '<form class="sheet' +
    (open ? " open" : "") +
    '" data-form="paste" novalidate><h2 class="hl">' +
    escapeHtml(say(state, "paste_title")) +
    "</h2>" +
    (open ? "" : body(sayHtml(state, "paste_body"))) +
    '<label class="sr" for="answer">' +
    escapeHtml(say(state, "paste_field")) +
    "</label>" +
    '<textarea id="answer" name="answer" rows="3" spellcheck="false" placeholder="' +
    escapeHtml(say(state, "paste_field")) +
    '"' +
    (wrong ? ' aria-invalid="true" aria-describedby="answer-help"' : "") +
    (asking ? " readonly" : "") +
    "></textarea>" +
    (wrong
      ? '<p id="answer-help" class="help bad">' + icon(ERROR) + escapeHtml(wrong) + "</p>"
      : "") +
    actions(
      open
        ? signInLink(
            state,
            say(state, wrong ? "sign_in_again" : "sign_in_go"),
            state.signInUrl,
            "sec"
          )
        : button("sec", say(state, "cancel"), { "data-close": "" }),
      asking
        ? working(sayWords(state, state.busy), sayWords(state, state.busy))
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

/** What Samsung did, without its status codes, and what is kept. */
const SAMSUNG_REFUSED: [InstallerString, InstallerString] = [
  "sign_in_refused_title",
  "sign_in_refused_body"
];
const SAMSUNG_UNREACHABLE: [InstallerString, InstallerString] = [
  "sign_in_unreachable_title",
  "sign_in_unreachable_body"
];
/** Why the certificate of the last sign-in is gone. */
const SIGN_IN_FAILURES: Partial<Record<string, [InstallerString, InstallerString]>> = {
  HANDOFF_CONTESTED: ["fail_contested_title", "fail_contested_body"],
  RENEWAL_REFUSED: ["renew_refused_title", "renew_refused_body"]
};

/**
 * What the sign-in step says: the request, the wait while Samsung's page is out (data-tab), and
 * Samsung's answer that did not come (data-noanswer); or the note or what Samsung refused.
 */
function signInLines(state: InstallerState, code: string | null): string {
  let content: string;
  if (code === null && !state.busy) {
    content =
      '<div class="if-answer if-notab">' +
      headline(say(state, "sign_in_title")) +
      body(sayHtml(state, "sign_in_body")) +
      '</div><div class="if-answer if-tab">' +
      headline(say(state, "sign_in_waiting_title")) +
      body(sayHtml(state, "sign_in_waiting_text")) +
      '</div><div class="if-noanswer">' +
      headline(say(state, "sign_in_no_answer_title")) +
      body(sayHtml(state, "sign_in_no_answer_body")) +
      "</div>";
  } else {
    content = headline(say(state, "sign_in_title"));
    if (code === null) content += body(sayHtml(state, "sign_in_body"));
    else if (code === "CALLBACK_PORT_BUSY") {
      // The note's title already says to paste; its line says only why.
      content += note(say(state, "sign_in_port_title"), say(state, "sign_in_port_body"));
    } else if (code !== "BAD_ANSWER") {
      const [title, text] =
        SIGN_IN_FAILURES[code] ??
        (code === "SAMSUNG_UNREACHABLE" ? SAMSUNG_UNREACHABLE : SAMSUNG_REFUSED);
      content += failure(say(state, text), say(state, title));
    }
  }
  return content + state.notices.map((notice) => mini(sayWords(state, notice))).join("");
}

/** The sign-in's actions: one row while the answer may come by itself, one after it did not. */
function signInActions(state: InstallerState, code: string | null): string {
  const url = state.signInUrl;
  if (state.busy)
    return actions("", working(sayWords(state, state.busy), sayWords(state, state.busy)));
  if (!url) return actions("", primary(say(state, "try_again"), { type: "check" }));
  const go = code === null ? "sign_in_go" : SIGN_IN_FAILURES[code] ? "sign_in_again" : "try_again";
  const pasteInstead = button("sec", say(state, "sign_in_paste_instead"), {
    "data-open": "paste"
  });
  return (
    actions(pasteInstead, signInLink(state, say(state, go), url, "pri"), " if-answer if-notab") +
    actions(
      pasteInstead,
      working(say(state, "sign_in_waiting"), say(state, "sign_in_waiting")),
      " if-answer if-tab"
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
  const idle = !state.busy && code === null;
  return {
    art: "sign-in",
    description: say(state, "art_sign_in"),
    words:
      // Open by itself, the paste field takes the step's place.
      '<div class="content"' +
      (idle ? " data-idle" : "") +
      ">" +
      signInLines(state, code) +
      "</div>" +
      pasteSheet(state, pasteOpen) +
      (pasteOpen ? "" : '<div class="own">' + signInActions(state, code) + "</div>")
  };
}

/** A wait that ends by itself, under the press above it. */
function waiting(text: string): string {
  return '<div class="acts wait">' + waitingLine(text) + "</div>";
}

/**
 * The last step: the address and the restart, on one page. Where the engine cannot see the restart,
 * the person may say that there was one.
 */
function lock(state: InstallerState): Page {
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
      // The main press after the typing; beside an earlier stage's press, the quiet way.
      button(state.remote === "sent" ? "pri" : "sec", say(state, "lock_restarted"), {
        "data-act": act({ type: "locked" })
      }) +
      "</div>"
    );
  };
  if (state.lockLate === "unsaid" || AFTER_RESTART.includes(state.problem?.code ?? "")) {
    return { ...afterRestart(state, foot), art: "restart-now", address: "127.0.0.1" };
  }
  return lockAddress(
    state,
    foot(say(state, LOCK_FOOT[state.problem?.code ?? ""] ?? "lock_waiting"))
  );
}

const AFTER_RESTART = ["LOCK_ASKING", "LOCK_OPEN", "LOCK_STANDBY"];

/** The TV came back with its own address: what TizenShelf there says of it, or the one act left. */
function afterRestart(
  state: InstallerState,
  foot: (text: string) => string
): Pick<Page, "description" | "words"> {
  let words: string;
  if (state.lockLate === "unsaid") {
    words =
      '<div class="content">' +
      headline(say(state, "lock_unsaid_title")) +
      body(sayHtml(state, "lock_unsaid_body")) +
      "</div>" +
      actions(
        secondary(say(state, "yes"), { type: "still-asks" }),
        primary(say(state, "no"), { type: "locked" })
      );
  } else if (state.problem?.code === "LOCK_STANDBY") {
    words =
      '<div class="content">' +
      headline(say(state, "lock_standby_title")) +
      body(sayHtml(state, "lock_standby_body")) +
      body(sayHtml(state, "dev_step_restart")) +
      "</div>" +
      foot(say(state, "dev_waiting_restart"));
  } else {
    words =
      '<div class="content">' +
      headline(say(state, state.problem?.code === "LOCK_OPEN" ? "lock_open" : "dev_checking")) +
      "</div>" +
      foot(say(state, "lock_asking"));
  }
  return { description: say(state, "art_lock"), words };
}

// Off the network the steps above wait for nothing; a silent TV is restarting.
const LOCK_FOOT: Partial<Record<string, InstallerString>> = {
  NO_HOST_IP: "wifi_body",
  LOCK_SILENT: "dev_waiting_restart"
};

/** Developer Mode back to the TV itself: drawn as the Developer Mode step, with the TV's own address. */
function lockAddress(state: InstallerState, foot: string): Page {
  const code = state.problem?.code ?? null;
  // What the TV started with after a restart in this step, or its silence: the engine names it.
  const has = code === "LOCK_OFF" || code === "LOCK_NOT_SET";
  const opening = {
    title: say(state, "lock_title"),
    intro:
      (has
        ? startedWith(sayWords(state, state.problem?.words))
        : body(sayHtml(state, "lock_body"))) + body(sayHtml(state, "guided_apps"))
  };
  return {
    ...(state.remote === "sent"
      ? { art: "set" as const, address: "127.0.0.1" }
      : asReported(state)),
    description: say(state, "art_lock"),
    words: guided(state, "127.0.0.1", opening, foot, !!state.lockLate)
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
      description: say(state, "art_lock"),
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
      body(
        sayHtml(
          state,
          renewed ? "renewed_body" : state.opening === "open" ? "there_opened" : "done_body"
        )
      ) +
      (state.atOnce ? body(sayHtml(state, "done_at_once")) : "");
  return {
    art: "done",
    description: say(state, "art_done"),
    words:
      '<div class="content">' +
      words +
      // An update names the version the TV reported; a new install says it in its headline.
      (updated ? '<ul class="phases">' + version + "</ul>" : "") +
      // In a browser the installer ends by itself a moment after this (server.ts, whenFinished).
      (extras.quits ? "" : mini(say(state, "done_finished"))) +
      "</div>" +
      (extras.quits ? actions("", quit("pri")) : "")
  };
}

function work(state: InstallerState, extras: ViewExtras): Page {
  if (state.step === "find") return find(state);
  if (state.step === "there") return there(state, extras);
  if (state.step === "repair") return repair(state);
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
  if (state.step === "find") return 1;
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

/**
 * The bar: the step's place and Help, and under it the line of the steps done. There is no back
 * button: where a step back exists, Alt+Left (or the mouse's back button) takes it (client.ts).
 */
function bar(state: InstallerState, extras: ViewExtras, first: boolean, lang: string): string {
  const back =
    previousStep(state.step, !!state.store) !== null &&
    state.step !== "done" &&
    (state.step !== "install" || (!state.busy && (!!state.problem || first)));
  const number = stepNumber(state);
  // Before Continue, the TV's answer still belongs to Developer Mode.
  // A TV that has TizenShelf is no step of the set-up: no place and no line.
  const there = state.step === "there" || state.step === "repair";
  const place = there
    ? ""
    : number === null
      ? '<span class="pos">' + escapeHtml(say(state, "done")) + "</span>"
      : first
        ? position(state, 2, " on-ready") + position(state, number, " on-work")
        : position(state, number);
  // One segment per step: the steps done in the text colour, the one under way in orange.
  const line = (n: number, extra = ""): string =>
    '<span class="segs s' +
    String(n) +
    extra +
    '">' +
    "<i></i><i></i><i></i><i></i><i></i>" +
    "</span>";
  const done = there
    ? // The line's room stays, so the drawing does not move.
      '<div class="sl"></div>'
    : '<div class="sl" aria-hidden="true"' +
      lang +
      ">" +
      (number !== null && first
        ? line(2, " on-ready") + line(number, " on-work")
        : line(number ?? 6)) +
      "</div>";
  const install = extras.update?.install;
  // The app's own update ends the app: not offered while an install is under way.
  const mayEnd = state.step === "find" || state.step === "done";
  const update =
    !extras.update || (install && !mayEnd)
      ? ""
      : install
        ? '<button class="btn sec" data-update' +
          (install === "busy" ? " disabled" : "") +
          ">" +
          escapeHtml(
            say(state, install === "busy" ? "update_busy" : "update_now", extras.update.version)
          ) +
          "</button>"
        : '<a class="btn ref" href="' +
          escapeHtml(extras.update.url) +
          '" target="_blank" rel="noopener noreferrer">' +
          escapeHtml(say(state, "update_out", extras.update.version)) +
          "</a>";
  const helpLink =
    state.step === "done"
      ? ""
      : '<a class="btn ref" href="' +
        HELP_URL +
        '" target="_blank" rel="noopener noreferrer">' +
        escapeHtml(say(state, "nav_help")) +
        "</a>";
  return (
    '<header class="bar"' +
    lang +
    (back ? " data-can-back" : "") +
    ">" +
    place +
    '<span class="fill"></span>' +
    update +
    helpLink +
    "</header>" +
    done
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
      tvWindow(
        state,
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
    tvDefs +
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
