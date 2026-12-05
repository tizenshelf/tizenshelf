// SPDX-License-Identifier: GPL-3.0-only
// The installer's page: the same steps, words and drawings as the phone installer
// (installer-android/android-src/Screens.kt), laid out for a desktop browser window: the TV
// drawing on the left, the step's words and its actions on the right.

import { RESTART, thisDevice, type InstallerState } from "../engine/types";
import type { Tv } from "@tizenshelf/core/dist/tv-discovery";
import { tvBody, tvScreen, type Art } from "./art";
import { stylesheet } from "./style";
import { CLIENT_SCRIPT } from "./client";

export interface ViewExtras {
  /** A newer installer, from the releases check, or null. */
  update: { version: string; url: string } | null;
  /** Whether this system asks before it lets the TV connect to this computer (Windows, macOS). */
  firewall?: boolean;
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

const HELP_URL = "https://tizenshelf.github.io/tizenshelf/docs/troubleshooting.html";

/** Material Symbols, as the phone installer draws them; only these few. */
function icon(path: string, extra = ""): string {
  return (
    '<svg class="ic' +
    extra +
    '" viewBox="0 0 24 24" aria-hidden="true"><path d="' +
    path +
    '"/></svg>'
  );
}
const BACK = "M20 11H7.8l5.6-5.6L12 4l-8 8 8 8 1.4-1.4L7.8 13H20z";
const COPY =
  "M9 18q-.8 0-1.4-.6T7 16V4q0-.8.6-1.4T9 2h9q.8 0 1.4.6T20 4v12q0 .8-.6 1.4T18 18zm0-2h9V4H9zm-4 6q-.8 0-1.4-.6T3 20V6h2v14h11v2z";
const CHECK = "M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z";
const ERROR =
  "M12 17q.4 0 .7-.3t.3-.7-.3-.7-.7-.3-.7.3-.3.7.3.7.7.3zm-1-4h2V7h-2zm1 9a10 10 0 1 1 0-20 10 10 0 0 1 0 20z";
const EXTERNAL =
  "M5 21q-.8 0-1.4-.6T3 19V5q0-.8.6-1.4T5 3h7v2H5v14h14v-7h2v7q0 .8-.6 1.4T19 21zm4.7-5.3-1.4-1.4L17.6 5H14V3h7v7h-2V6.4z";

function act(action: Record<string, unknown>): string {
  return escapeHtml(JSON.stringify(action));
}

// ---- Parts --------------------------------------------------------------------------------

/** The step's headline; the page moves focus to it when the step changes. */
function headline(text: string): string {
  return '<h1 class="hl" tabindex="-1">' + escapeHtml(text) + "</h1>";
}

/** A paragraph; `html` is trusted markup written here, never text from the TV or the network. */
function body(html: string, extra = ""): string {
  return '<p class="body' + extra + '">' + html + "</p>";
}

/** A small line: what the screen adds beyond its acts. */
function mini(text: string, extra = ""): string {
  return '<p class="mini' + extra + '">' + escapeHtml(text) + "</p>";
}

/** A note in the flow of the words, not a box: a title and its text. */
function note(title: string, text: string, extra = ""): string {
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
function failure(text: string, title: string | null = null): string {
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

function button(kind: string, label: string, extra: Attrs, disabled = false): string {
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

function primary(label: string, action: Record<string, unknown>, disabled = false): string {
  return button("pri", label, { "data-act": act(action) }, disabled);
}

function secondary(label: string, action: Record<string, unknown>, disabled = false): string {
  return button("sec", label, { "data-act": act(action) }, disabled);
}

function help(): string {
  return (
    '<a class="btn sec" href="' +
    HELP_URL +
    '" target="_blank" rel="noopener noreferrer">Get help</a>'
  );
}

/** The step's actions: the quiet ones first, the main one last, at the end of the line. */
function actions(quiet: string, main: string, extra = ""): string {
  return '<div class="acts' + extra + '">' + quiet + '<span class="fill"></span>' + main + "</div>";
}

/**
 * The installer's one progress indicator, the wave: determinate only when `share` is real. The
 * client sets the share as --p from data-p, as the page may carry no inline style.
 */
function wave(share: number | null, label: string): string {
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
function working(text: string, spoken: string, share: number | null = null, amount = ""): string {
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

/** "[1][2]" in a line: each bracket a key cap, as on the remote. */
function keys(text: string): string {
  return (
    escapeHtml(text)
      .replace(/\[([^\]]+)\]/g, "<kbd>$1</kbd>")
      // A key cap at the end of a line never stands alone on the next one.
      .replace(/(\S+ <kbd>[^<]*<\/kbd>\.?)$/, '<span class="nw">$1</span>')
  );
}

/** A numbered act; `attention` is a line under it when the TV says this act is the one left. */
function step(html: string, extra = "", attention: string | null = null): string {
  return (
    "<li><div>" +
    html +
    "</div>" +
    extra +
    (attention ? '<p class="att" role="status">' + escapeHtml(attention) + "</p>" : "") +
    "</li>"
  );
}

/** This computer's address, large, with the clipboard one click away. */
function addressBox(device: string, address: string): string {
  const label = "This " + device + "'s address";
  return (
    '<div class="addr"><div><p class="lbl">' +
    escapeHtml(label) +
    '</p><p class="ip">' +
    escapeHtml(address) +
    '</p></div><button type="button" class="icon" data-copy="' +
    escapeHtml(address) +
    '" aria-label="Copy address">' +
    icon(COPY, " c0") +
    icon(CHECK, " c1") +
    '</button><span class="sr" role="status"></span></div>'
  );
}

function size(bytes: number): string {
  return (bytes / 1e6).toFixed(1) + " MB";
}

// ---- The pages ----------------------------------------------------------------------------

interface Page {
  art: Art;
  address?: string;
  description: string;
  /** Markup of the words and actions. */
  words: string;
}

/** The TV's Host PC IP when the engine could read it and it is not this computer's. */
function tvAddress(state: InstallerState): string | null {
  if (state.problem?.code === "HOST_IP_LOCAL") return "127.0.0.1";
  const found = (
    state.problem?.code === "LOCK_NOT_SET" ? /still ([0-9.]+)\./ : /another address: ([0-9.]+)\./
  ).exec(state.problem?.message ?? "");
  return found ? found[1] : null;
}

function tvName(tv: Tv): string {
  return (
    '<span class="tvn">' +
    escapeHtml(tv.name) +
    '</span><span class="tvm">Samsung ' +
    escapeHtml(tv.model) +
    "</span>"
  );
}

/** The address entry: open when the person asks for it, in place of the step's own actions. */
function addressSheet(state: InstallerState): string {
  const asking = !!state.busy && state.busy.startsWith("Asking the TV at");
  const wrong = state.problem?.code === "NO_TV_AT_ADDRESS" ? state.problem.message : null;
  return (
    '<form class="sheet" data-form="address" novalidate><h2 class="st">Enter the TV\'s address</h2>' +
    '<label for="tv-ip">TV address</label>' +
    '<input id="tv-ip" name="ip" inputmode="decimal" autocomplete="off" spellcheck="false" aria-describedby="tv-ip-help"' +
    (wrong ? ' aria-invalid="true"' : "") +
    (asking ? " readonly" : "") +
    ">" +
    '<p id="tv-ip-help" class="help' +
    (wrong ? " bad" : "") +
    '">' +
    escapeHtml(wrong ?? "On the TV: Settings, General, Network, Network status, IP settings.") +
    "</p>" +
    actions(
      button("sec", "Cancel", { "data-close": "" }),
      asking
        ? wave(null, state.busy ?? "")
        : '<button type="submit" class="btn pri">Connect</button>'
    ) +
    "</form>"
  );
}

function find(state: InstallerState): Page {
  const code = state.problem?.code;
  const busy = !!state.busy;
  const searching = busy && !state.busy?.startsWith("Asking the TV at");
  const none = state.tvs.length === 0 && (code === "NO_TV" || code === "NO_TV_AT_ADDRESS");
  const here = thisDevice(state.device);
  const enter = button("sec", "Enter address", { "data-open": "address" }, busy);
  let content: string;
  let main: string;
  if (code === "NO_HOST_IP") {
    content =
      headline("Connect " + here + " to the TV's network") +
      // The heading says what to do; the line under it, only what is wrong.
      body(escapeHtml(thisDevice(state.device, true) + " has no address on the TV's network."));
    main = actions("", primary("Search again", { type: "scan" }, busy));
  } else if (none) {
    // What is known without the network's name: the start every address on it shares.
    const prefix = state.hostIp ? state.hostIp.replace(/\.\d+$/, ".") : null;
    content =
      headline("No TV found") +
      '<ol class="steps">' +
      step(
        escapeHtml(
          prefix
            ? "The TV is on the same network as " +
                here +
                ", not on a guest network. Its address then most likely starts with " +
                prefix
            : thisDevice(state.device, true) +
                " is on the same network as the TV, not on a guest network."
        )
      ) +
      step("The TV is on, not in standby. Wake it with its remote.") +
      step("VPN is off on " + here + ".") +
      step("Some routers keep devices apart. Then enter the TV's address.") +
      "</ol>";
    main = actions(enter, primary("Search again", { type: "scan" }, busy));
  } else {
    const count = state.tvs.length;
    content =
      headline(count === 0 ? "Find your TV" : count === 1 ? "Is this your TV?" : "Which TV?") +
      (searching ? working(state.busy ?? "", state.busy ?? "") : "");
    if (count === 0) {
      content += body("Turn the TV on. It needs to be on the same network as " + here + ".");
    } else if (count === 1) {
      content += '<div class="list one">' + tvName(state.tvs[0]) + "</div>";
    } else {
      content +=
        '<fieldset class="list"><legend class="sr">Your TVs</legend>' +
        state.tvs
          .map(
            (tv, index) =>
              '<label class="tvrow"><input type="radio" name="tv" value="' +
              escapeHtml(tv.ip) +
              '"' +
              (index === 0 ? " checked" : "") +
              "><span>" +
              tvName(tv) +
              "</span></label>"
          )
          .join("") +
        "</fieldset>";
    }
    const other = code && code !== "NO_TV" && code !== "NO_TV_AT_ADDRESS" ? state.problem : null;
    if (other) content += failure(other.message);
    const next =
      count === 1
        ? primary("Next", { type: "choose", ip: state.tvs[0].ip }, busy)
        : button("pri", "Next", { "data-choose": "" }, busy || count === 0);
    // Not this TV: both ways to another sit together, before Next.
    const again =
      count > 0 && !searching
        ? button("sec", "Search again", { "data-act": act({ type: "scan" }) }, busy)
        : "";
    main = actions(enter + again, next);
  }
  return {
    art: none || code === "NO_HOST_IP" ? "no-tv" : "found",
    description: "A TV, and " + here + " looking for it",
    // The content changes with what was found; the sheet and the actions keep their places.
    words:
      '<div class="content"' +
      (state.tvs.length === 0 && !busy && !state.problem ? " data-autoscan" : "") +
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

function developerMode(state: InstallerState): Page {
  const code = state.problem?.code ?? null;
  const here = thisDevice(state.device);
  const hostIp = state.hostIp ?? "";
  const checking = !!state.busy;
  const wrong = code === "HOST_IP_OTHER" || code === "HOST_IP_LOCAL";
  const restart = code === "TV_CLOSES" || code === "TV_NOT_RESTARTED" || code === "TV_SILENT";
  const art: Art = wrong
    ? "address-wrong"
    : restart
      ? "restart"
      : code === "TV_NO_ANSWER"
        ? "set"
        : "developer";
  const description = wrong
    ? "The TV's Developer mode screen with a wrong address"
    : restart
      ? "The TV's Developer mode screen, on, with " +
        here +
        "'s address " +
        hostIp +
        "; the TV needs a restart"
      : code === "TV_NO_ANSWER"
        ? "The TV's Developer mode screen, on, with " + here + "'s address " + hostIp
        : "The TV's Developer mode screen, still off; " +
          here +
          "'s address " +
          hostIp +
          " goes in Host PC IP";
  const page = { art, address: wrong ? (tvAddress(state) ?? "") : hostIp, description };
  if (code && DEVELOPER_PROBLEMS.includes(code)) {
    let content: string;
    if (wrong) {
      // Name the TV's wrong number only when the engine read it.
      const has = tvAddress(state);
      content =
        headline("Check the TV's address") +
        body(
          escapeHtml(
            has
              ? "The TV has " +
                  has +
                  " as Host PC IP. Change it to " +
                  here +
                  "'s address. " +
                  RESTART
              : "The TV did not accept " +
                  here +
                  ". Set the Host PC IP to exactly " +
                  here +
                  "'s address. " +
                  RESTART
          )
        ) +
        addressBox(state.device, hostIp);
    } else if (code === "TV_NO_ANSWER") {
      // The heading says it; the line under it, where to look.
      content =
        headline("The TV does not answer " + here) +
        failure(
          "The TV trusts " +
            here +
            ", so the network is in the way. Check that both are on the same network, not on a guest network, then try again."
        );
    } else if (code === "NO_HOST_IP") {
      content =
        headline("Connect " + here + " to the TV's network") +
        body(escapeHtml(thisDevice(state.device, true) + " has no address on the TV's network."));
    } else {
      content = headline("That did not work") + failure(state.problem?.message ?? "");
    }
    return {
      ...page,
      words:
        '<div class="content">' +
        content +
        "</div>" +
        actions(
          code === "NO_HOST_IP" ? "" : help(),
          primary("Try again", { type: "check" }, checking)
        )
    };
  }
  const attention =
    code === "TV_NOT_RESTARTED" || code === "TV_CLOSES"
      ? "The TV has the right address. " + RESTART
      : code === "TV_SILENT"
        ? "The TV does not answer. That is normal while it restarts."
        : null;
  return {
    ...page,
    words:
      '<div class="content">' +
      headline("Turn on Developer mode") +
      '<ol class="steps">' +
      step("On the TV, open <b>Apps</b>.") +
      step(
        keys(
          "On the remote, press [1][2][3][4][5]. No number keys? Press [123] to show them on the screen."
        )
      ) +
      step(
        "Turn <b>Developer mode</b> on. As the Host PC IP, enter:",
        addressBox(state.device, hostIp)
      ) +
      step(RESTART, "", attention) +
      "</ol>" +
      // Shown by the page after three minutes without an answer.
      mini(
        "Still no answer. Most often the address on the TV has a typo, or the power button was not held for about 5 seconds.",
        " if-still"
      ) +
      "</div>" +
      // Back here from a TV that answered: nothing is checked until the person asks.
      (state.paused && !checking
        ? actions("", primary("Check now", { type: "check" }))
        : '<div class="acts">' +
          working(
            checking ? "Checking the TV" : "Waiting for your TV",
            checking ? "Checking the TV" : "Waiting for your TV"
          ) +
          button("ton", "Check now", { "data-act": act({ type: "check" }) }, checking) +
          "</div>")
  };
}

/** The TV answered: the remote can go down. Shown before the sign-in or the install. */
function ready(state: InstallerState): Page {
  const here = thisDevice(state.device);
  const installNext = state.step === "install";
  const until = state.identity?.validUntil?.slice(0, 10) ?? null;
  return {
    art: "trusted",
    description: "The TV shows a tick: connected to " + here,
    words:
      '<div class="content">' +
      headline("Your TV trusts " + here) +
      body("You can put the remote down. The rest happens on " + here + ".") +
      (installNext
        ? body(
            escapeHtml(
              thisDevice(state.device, true) +
                " already has a certificate for this TV" +
                (until ? ", valid until " : "")
            ) +
              (until ? '<span class="nw">' + escapeHtml(until) + "</span>" : "") +
              ". TizenShelf is installed with it."
          )
        : "") +
      "</div>" +
      actions(
        installNext ? secondary("New certificate", { type: "new-certificate" }) : "",
        button(
          "pri",
          "Continue",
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
    '" data-form="paste" novalidate><h2 class="st">Paste Samsung\'s answer</h2>' +
    body(
      "After you sign in, Samsung's page has an address. Copy the whole address, then paste it here."
    ) +
    '<label for="answer">Samsung\'s answer</label>' +
    '<textarea id="answer" name="answer" rows="3" spellcheck="false"' +
    (wrong ? ' aria-invalid="true" aria-describedby="answer-help"' : "") +
    (asking ? " readonly" : "") +
    "></textarea>" +
    (wrong ? '<p id="answer-help" class="help bad">' + escapeHtml(wrong) + "</p>" : "") +
    actions(
      open ? "" : button("sec", "Cancel", { "data-close": "" }),
      asking ? wave(null, state.busy ?? "") : '<button type="submit" class="btn pri">Send</button>'
    ) +
    "</form>"
  );
}

function signInLink(label: string, url: string | null, kind: string): string {
  if (!url) return button(kind, label, {}, true);
  return (
    '<a class="btn ' +
    kind +
    '" href="' +
    escapeHtml(url) +
    '" target="_blank" rel="noopener noreferrer" data-signin>' +
    escapeHtml(label) +
    icon(EXTERNAL, " trail") +
    '<span class="sr"> (opens Samsung\'s page)</span></a>'
  );
}

function signIn(state: InstallerState): Page {
  const asking = !!state.busy;
  const code = state.problem?.code ?? null;
  const here = thisDevice(state.device);
  const url = state.signInUrl;
  // The answer cannot come by itself, or did not fit: the paste field stays open.
  const pasteOpen = code === "CALLBACK_PORT_BUSY" || code === "BAD_ANSWER";
  let content = headline("Sign in to Samsung");
  if (asking) content += working(state.busy ?? "", state.busy ?? "");
  if (code === null) {
    content +=
      body(
        "Samsung makes the certificate your TV checks apps against. Your password goes only to Samsung; the certificate stays on " +
          here +
          " and your TV.",
        " if-answer"
      ) +
      note(
        "Samsung's answer did not arrive",
        "If you finished signing in, copy the address of the last page the browser showed and paste it here. If not, sign in again.",
        " if-noanswer"
      );
  } else if (code === "CALLBACK_PORT_BUSY") {
    // The note's title already says to paste; its line says only why.
    content += note(
      "Paste Samsung's answer after you sign in",
      "This page cannot get Samsung's answer by itself: another app on " +
        here +
        " may use its port, and that app can see your sign-in."
    );
  } else if (code !== "BAD_ANSWER") {
    // The engine's words name what Samsung did; the line under them says what is kept.
    content += failure(
      "Your progress is kept. Samsung's service may be busy: try again in a few minutes.",
      state.problem?.message ?? ""
    );
  }
  for (const notice of state.notices) content += mini(notice);
  const refused = code !== null && code !== "CALLBACK_PORT_BUSY" && code !== "BAD_ANSWER";
  let main: string;
  if (asking) main = actions("", "");
  else if (!url) main = actions("", primary("Try again", { type: "check" }));
  else {
    main =
      actions(
        pasteOpen ? "" : button("sec", "Paste instead", { "data-open": "paste" }),
        // With the paste field open, Send is the one main button.
        signInLink(refused ? "Try again" : "Sign in", url, pasteOpen ? "ton" : "pri"),
        " if-answer"
      ) +
      actions(
        signInLink("Sign in again", url, "sec"),
        button("pri", "Paste answer", { "data-open": "paste" }),
        " if-noanswer"
      );
  }
  return {
    art: "sign-in",
    description: "A certificate from Samsung for your TV",
    words:
      '<div class="content"' +
      (!asking && code === null ? " data-idle" : "") +
      ">" +
      content +
      "</div>" +
      // Open by itself, the paste field comes after the sign-in it follows.
      (pasteOpen
        ? '<div class="own">' + main + "</div>" + pasteSheet(state, pasteOpen)
        : pasteSheet(state, pasteOpen) + '<div class="own">' + main + "</div>")
  };
}

/** Signing, sending, then installing and the hand-off, from the engine's own busy lines; -1 before. */
function installPhase(state: InstallerState): number {
  const busy = state.busy;
  if (state.step === "handoff" || busy === "Installing on the TV") return 2;
  if (state.progress || busy === "Sending TizenShelf to the TV") return 1;
  if (!busy || busy === "Signing TizenShelf for your TV") return 0;
  return -1;
}

const FAILURES: Partial<Record<string, [string, string | null]>> = {
  SDB_TIMEOUT: [
    "The TV took too long to answer",
    "Keep the TV on and try again. If it happens again, bring DEVICE closer to the Wi-Fi router."
  ],
  SDB_CLOSED: [
    "The TV closed the connection",
    "If another app or computer is connected to the TV, such as Tizen Studio or another installer, close it, then try again."
  ],
  SDB_UNREACHABLE: [
    "The TV stopped answering DEVICE",
    "Make sure the TV is on and DEVICE is still on the same network, then try again."
  ],
  INSTALL_STAGING_FAILED: [
    "The TV has no room for it",
    "Delete an app you no longer use on the TV, then try again."
  ],
  INSTALL_REFUSED_AUTHOR: [
    "TizenShelf is already on the TV",
    "It was installed with another certificate, and the TV takes the new one only once that copy is removed."
  ],
  REMOVE_FAILED: [
    "The TV kept the old TizenShelf",
    "Delete it on the TV (Apps, hold OK on TizenShelf), then try again."
  ],
  INSTALL_REFUSED_CERT: [
    "The TV refused the certificate",
    "It may have run out or belong to another TV. Make a new one: that means signing in to Samsung again."
  ],
  INSTALL_REFUSED_PLATFORM: [
    "The TV's software is too old",
    "Update the TV's software, then try again."
  ],
  HANDOFF_CONTESTED: [
    "Someone else may have the certificate",
    "Another device on your network may have fetched the certificate meant for your TV, so it is no longer safe to use. Make a new one: that means signing in to Samsung again."
  ],
  HANDOFF_TIMEOUT: ["TizenShelf on the TV did not take its certificate", null],
  HANDOFF_FAILED: [
    "TizenShelf on the TV did not take its certificate",
    "The connection broke off while it was handed over. Keep the TV on, then try again."
  ],
  HANDOFF_ADDRESS: ["TizenShelf on the TV did not take its certificate", null]
};

/** The busy lines during which the install can still stop with nothing on the TV. */
const STOPPABLE = [
  "Looking at what the TV has installed",
  "Signing TizenShelf for your TV",
  "Sending TizenShelf to the TV"
];

function install(state: InstallerState, extras: ViewExtras): Page {
  const code = state.problem?.code ?? null;
  const failed = code !== null && !state.busy;
  if (code === "INSTALL_CANCELLED" && !state.busy) {
    // The person's own choice, not a failure: the TV as it was, still trusting this computer.
    return {
      art: "trusted",
      description: "The TV shows a tick: connected to " + thisDevice(state.device),
      words:
        '<div class="content">' +
        headline("Stopped") +
        body("Nothing was installed. The TV is as it was.") +
        "</div>" +
        actions(help(), primary("Install again", { type: "install" }))
    };
  }
  const page = {
    // The question about the other TizenShelf is not a failure: no alert on the drawing.
    art: (failed && code !== "INSTALL_REFUSED_AUTHOR" ? "install-failed" : "installing") as Art,
    description: "The TV, with TizenShelf being installed"
  };
  if (failed) {
    const known = FAILURES[code];
    const here = thisDevice(state.device);
    const title = known ? known[0].replace("DEVICE", here) : "TizenShelf is not on the TV yet";
    // The engine's own words for what it did not foresee, and then the one thing to do.
    const remedy = known?.[1]
      ? known[1].replace("DEVICE", here)
      : (state.problem?.message ?? "") + (known ? "" : " Restart the TV, then try again.");
    const content =
      code === "INSTALL_REFUSED_AUTHOR"
        ? // A question, not a failure: what happens, then what it costs.
          body(escapeHtml(remedy)) +
          note(
            "What removing it deletes on the TV",
            "TizenShelf's settings, its list of the apps it installed and the copies kept to undo updates. The apps themselves stay on the TV."
          )
        : failure(remedy);
    const main =
      code === "INSTALL_REFUSED_CERT" || code === "HANDOFF_CONTESTED"
        ? primary("New certificate", { type: "new-certificate" })
        : code === "INSTALL_REFUSED_AUTHOR"
          ? primary("Remove and install", { type: "replace" })
          : code === "REMOVE_FAILED"
            ? primary("Try again", { type: "replace" })
            : primary("Try again", { type: state.step === "handoff" ? "handoff" : "install" });
    return {
      ...page,
      words: '<div class="content">' + headline(title) + content + "</div>" + actions(help(), main)
    };
  }
  const progress = state.progress && state.progress.total > 0 ? state.progress : null;
  const phase = installPhase(state);
  const phases = [
    phase > 0 ? "Signed with your certificate" : "Signing with your certificate",
    "Sending to the TV",
    "Installing and handing over the certificate"
  ];
  return {
    ...page,
    words:
      '<div class="content">' +
      headline("Installing TizenShelf") +
      // Only the sending has a number; signing and installing show as going on, never as a share.
      working(
        phase < 0 ? (state.busy ?? "") : "",
        state.busy ?? "Installing TizenShelf",
        progress ? progress.sent / progress.total : null,
        progress ? size(progress.sent) + " of " + size(progress.total) : ""
      ) +
      '<ol class="phases">' +
      phases
        .map(
          (text, index) =>
            '<li class="' +
            (index < phase ? "done" : index === phase ? "now" : "later") +
            '">' +
            (index < phase ? icon(CHECK) : "<i></i>") +
            escapeHtml(text) +
            "</li>"
        )
        .join("") +
      "</ol>" +
      mini("Keep the TV on. This takes about a minute.") +
      // The TV fetches the certificate from this computer: the first time, the system may ask.
      (extras.firewall && state.step === "handoff" && state.busy
        ? mini(
            "If " +
              thisDevice(state.device) +
              " asks whether to allow incoming connections, allow them: the TV fetches its certificate from here."
          )
        : "") +
      "</div>" +
      // Until the TV installs, stopping leaves it as it was (install.ts, cancel).
      (state.step === "install" && state.busy && STOPPABLE.includes(state.busy)
        ? actions("", secondary("Stop", { type: "cancel" }))
        : "")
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
      ? "Developer mode is off. Turn it back on: TizenShelf installs apps through it."
      : state.lockLate === "not-set"
        ? "The TV still has " + thisDevice(state.device) + "'s address. Change it to 127.0.0.1."
        : other && other !== state.hostIp
          ? "The TV has " + other + " as Host PC IP. Change it to 127.0.0.1."
          : null;
  const unseen = state.lockLate === "unseen";
  const power =
    code === "LOCK_NOT_RESTARTED"
      ? "The TV has 127.0.0.1. " + RESTART
      : code === "LOCK_SILENT"
        ? "The TV does not answer. That is normal while it restarts."
        : null;
  const waiting = checking ? "Checking the TV" : "Waiting for your TV";
  return {
    art: restart ? "restart" : "set",
    address: "127.0.0.1",
    description:
      "The TV's Developer mode screen, on, with Host PC IP 127.0.0.1" +
      (restart ? "; the TV needs a restart" : ""),
    words:
      '<div class="content">' +
      headline("Point Developer mode back at the TV") +
      body(
        "TizenShelf installs and updates apps through the TV's own address. Until the TV uses it again, TizenShelf cannot install anything."
      ) +
      '<ol class="steps">' +
      step("On the TV, open <b>Apps</b>.") +
      step(
        keys(
          "On the remote, press [1][2][3][4][5]. No number keys? Press [123] to show them on the screen."
        )
      ) +
      step(
        "Leave <b>Developer mode</b> on and enter <b>127.0.0.1</b> as the Host PC IP.",
        "",
        address
      ) +
      step(RESTART, "", power) +
      "</ol>" +
      // Only when the engine has not seen the TV for three minutes: the person says it is done.
      (unseen
        ? mini(
            "The TV has not answered for 3 minutes, so " +
              thisDevice(state.device) +
              " cannot see whether it took 127.0.0.1. If you did all four steps, choose Done on the TV. TizenShelf on the TV checks it too, in Settings, Health check."
          )
        : "") +
      "</div>" +
      '<div class="acts">' +
      (unseen
        ? button("sec", "Done on the TV", { "data-act": act({ type: "locked" }) }) +
          '<span class="fill"></span>'
        : working(waiting, waiting)) +
      button("ton", "Check now", { "data-act": act({ type: "check" }) }, checking) +
      "</div>"
  };
}

/** The plain last screen: where the app is, and only what the engine adds. */
function done(state: InstallerState): Page {
  return {
    art: "done",
    description: "TizenShelf among the apps on the TV",
    words:
      '<div class="content">' +
      headline("TizenShelf is on your TV") +
      body(
        "Open it from <b>Apps</b> on the TV. From now on you install and update everything there, with the remote."
      ) +
      state.notices.map((text) => mini(text)).join("") +
      // The installer ends by itself a moment after this (server.ts, whenFinished).
      mini("The installer has finished. You can close this window.") +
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

function bar(state: InstallerState, extras: ViewExtras, first: boolean): string {
  const back =
    state.step === "developer-mode" ||
    state.step === "sign-in" ||
    (state.step === "install" && !state.busy && (!!state.problem || first));
  const left = back
    ? '<button type="button" class="btn back" data-back>' + icon(BACK) + "Back</button>"
    : '<span class="brand"><svg viewBox="0 0 64 64" aria-hidden="true">' +
      '<rect width="64" height="64" rx="15" fill="url(#mark)"/><path d="M16 30v10a7 7 0 0 0 7 7h18a7 7 0 0 0 7-7V30" class="mk"/><rect x="24.5" y="15" width="15" height="15" rx="4" class="mb"/>' +
      "</svg>TizenShelf</span>";
  const update = extras.update
    ? '<a class="btn sec" href="' +
      escapeHtml(extras.update.url) +
      '" target="_blank" rel="noopener noreferrer">Installer ' +
      escapeHtml(extras.update.version) +
      " is out</a>"
    : "";
  const helpLink =
    state.step === "done"
      ? ""
      : '<a class="btn sec" href="' +
        HELP_URL +
        '" target="_blank" rel="noopener noreferrer">Help</a>';
  return (
    '<header class="bar">' + left + '<span class="fill"></span>' + update + helpLink + "</header>"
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
    "<title>TizenShelf Installer</title>" +
    '<link rel="stylesheet" href="style.css"></head><body>' +
    '<div id="app" data-step="' +
    state.step +
    '">' +
    renderView(state, extras) +
    "</div>" +
    // Outside the redraw: shown by the page when the installer stops answering.
    '<p class="offline" role="alert">TizenShelf Installer has closed. Open it again to carry on.</p>' +
    '<script src="app.js"></script></body></html>'
  );
}

export { CLIENT_SCRIPT, stylesheet };
