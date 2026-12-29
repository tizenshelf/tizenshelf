// SPDX-License-Identifier: GPL-3.0-only
// The install step's page: signing, sending and installing with their progress, the failures
// with the one thing to do for each, and a stop the person chose.

import { STOPPABLE } from "../engine/install";
import type { InstallerState } from "../engine/types";
import type { InstallerString } from "@tizenshelf/core/dist/installer-strings";
import {
  actions,
  body,
  escapeHtml,
  failure,
  headline,
  help,
  mini,
  primary,
  READ_FIRST,
  say,
  sayHtml,
  sayWords,
  secondary,
  size,
  type Page,
  type ViewExtras,
  well
} from "./parts";

/** Signing, sending, then installing and the hand-off, from the engine's own busy lines; -1 before. */
function installPhase(state: InstallerState): number {
  const busy = state.busy?.key;
  if (state.step === "handoff" || busy === "install_phase_install") return 2;
  if (state.progress || busy === "install_phase_send") return 1;
  if (!busy || busy === "install_phase_signing") return 0;
  return -1;
}

/** A known failure: its statement and, when the engine's words are not enough, the remedy. */
const FAILURES: Partial<Record<string, [InstallerString, InstallerString | null]>> = {
  SDB_TIMEOUT: ["fail_timeout_title", "fail_timeout_body"],
  SDB_CLOSED: ["fail_closed_title", "fail_closed_body"],
  SDB_UNREACHABLE: ["fail_unreachable_title", "fail_unreachable_body"],
  INSTALL_STAGING_FAILED: ["fail_space_title", "fail_space_body"],
  INSTALL_REFUSED_AUTHOR: ["fail_other_cert_title", "fail_other_cert_body"],
  REMOVE_FAILED: ["fail_remove_title", "fail_remove_body"],
  INSTALL_REFUSED_CERT: ["fail_cert_title", "fail_cert_body"],
  // Its words name the version on the TV.
  STORE_NEWER: ["fail_newer_title", null],
  INSTALL_REFUSED_PLATFORM: ["fail_platform_title", "fail_platform_body"],
  HANDOFF_TIMEOUT: ["fail_handoff_title", null],
  HANDOFF_FAILED: ["fail_handoff_title", "fail_handoff_body"],
  HANDOFF_ADDRESS: ["fail_handoff_title", null],
  HANDOFF_OTHER_CERT: ["fail_other_store_title", "fail_other_store_body"]
};

/** The person stopped the install: their own choice, not a failure. */
function cancelled(state: InstallerState): Page {
  // The TV as it was, still trusting this computer.
  return {
    thing: { on: "trusted" },
    description: say(state, "art_trusted"),
    words:
      '<div class="content">' +
      headline(say(state, "fail_cancelled_title")) +
      body(sayHtml(state, "fail_cancelled_body")) +
      "</div>" +
      actions(help(state), primary(say(state, "install_again"), { type: "install" }))
  };
}

/** The one thing to do after a failed install. */
function failureAction(state: InstallerState, code: string): string {
  if (code === "INSTALL_REFUSED_CERT" || code === "HANDOFF_OTHER_CERT") {
    return primary(say(state, "new_certificate"), { type: "new-certificate" });
  }
  if (code === "INSTALL_REFUSED_AUTHOR") {
    const replace = { type: "replace" } as const;
    // The way that deletes nothing first, where the TizenShelf on the TV can still take it.
    return state.renews
      ? primary(say(state, "repair_renew"), { type: "renew" }) +
          secondary(say(state, "replace_action"), replace)
      : primary(say(state, "replace_action"), replace);
  }
  // Another installer has to run: this one can only go back.
  if (code === "STORE_NEWER") return primary(say(state, "nav_back"), { type: "back" });
  if (code === "REMOVE_FAILED") return primary(say(state, "try_again"), { type: "replace" });
  return primary(say(state, "try_again"), {
    type: state.step === "handoff" ? "handoff" : "install"
  });
}

function installFailure(state: InstallerState, code: string): string {
  const known = FAILURES[code];
  const title = say(state, known ? known[0] : "fail_generic_title");
  // The engine's own words for what it did not foresee, and then the one thing to do.
  const remedy = known?.[1]
    ? say(state, known[1])
    : sayWords(state, state.problem?.words) +
      // The TV fetches the certificate from this computer: a firewall may be in the way.
      (code === "HANDOFF_TIMEOUT" ? " " + say(state, "install_firewall") : "") +
      (known ? "" : " " + say(state, "fail_generic_body"));
  const content =
    code === "INSTALL_REFUSED_AUTHOR"
      ? // A question, not a failure: what happens, then what it costs.
        body(escapeHtml(state.renews ? say(state, "repair_renew_hint") : remedy)) +
        mini(say(state, "replace_lost_body")).replace(/&lt;(\/?b)&gt;/g, "<$1>")
      : failure(remedy);
  return (
    '<div class="content">' +
    headline(title) +
    content +
    "</div>" +
    (code === "INSTALL_REFUSED_AUTHOR"
      ? actions(
          secondary(say(state, "nav_back"), { type: "back" }) + help(state),
          failureAction(state, code),
          READ_FIRST
        )
      : actions(help(state), failureAction(state, code)))
  );
}

/** Signing, sending, installing: the phase under way in the text colour, the others quiet. */
function stages(state: InstallerState, phase: number): string {
  const words = [
    say(state, phase > 0 ? "install_phase_signed" : "install_phase_signing"),
    say(state, phase > 1 ? "install_stage_sent" : "install_stage_sending"),
    say(state, "install_stage_installing")
  ];
  return (
    '<p class="stages" aria-hidden="true">' +
    words
      .map(
        (text, index) =>
          (index === phase
            ? '<span class="on">'
            : index < phase
              ? '<span class="was"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4.5 10.5l3.5 3.5 7.5-8"/></svg>'
              : "<span>") +
          escapeHtml(text) +
          "</span>"
      )
      .join("") +
    "</p>"
  );
}

function installProgress(state: InstallerState, extras: ViewExtras): string {
  const progress = state.progress && state.progress.total > 0 ? state.progress : null;
  const phase = installPhase(state);
  const busy = sayWords(state, state.busy);
  // A renewal signs, sends and installs nothing: only the certificate goes to the TV.
  const renewal = state.identity?.renewal === true;
  const phaseKeys = [
    "install_phase_signing",
    "install_phase_send",
    "install_phase_install"
  ] as const;
  const words =
    phase < 0 || renewal || state.step === "handoff" ? busy : say(state, phaseKeys[phase]);
  // Only the sending has a number.
  const share = progress ? progress.sent / progress.total : null;
  const spoken = progress
    ? words + ", " + say(state, "install_sent", size(progress.sent), size(progress.total))
    : words || say(state, renewal ? "renew_title" : "install_title");
  return (
    '<div class="content">' +
    headline(say(state, renewal ? "renew_title" : "install_title")) +
    body(sayHtml(state, "install_keep_on")) +
    // The TV fetches the certificate from this computer: the first time, the system may ask.
    (extras.firewall && state.step === "handoff" && state.busy
      ? mini(say(state, "install_firewall"))
      : "") +
    "</div>" +
    '<div class="status">' +
    well(words, spoken, share) +
    (renewal || state.step === "handoff" ? "" : stages(state, phase)) +
    "</div>" +
    // Until the TV installs, stopping leaves it as it was (install.ts, cancel).
    (state.step === "install" && state.busy && STOPPABLE.includes(state.busy.key)
      ? actions(secondary(say(state, "install_stop"), { type: "cancel" }), "")
      : "")
  );
}

export function install(state: InstallerState, extras: ViewExtras): Page {
  const code = state.problem?.code ?? null;
  if (code === "INSTALL_CANCELLED" && !state.busy) return cancelled(state);
  const failed = code !== null && !state.busy;
  const words = failed ? installFailure(state, code) : installProgress(state, extras);
  // A question about the TizenShelf that is there, not a failure.
  if (failed && code === "INSTALL_REFUSED_AUTHOR") {
    return { thing: { on: "app", full: true }, description: say(state, "art_done"), words };
  }
  const { progress } = state;
  return {
    thing: {
      on: "install",
      share: progress && progress.total > 0 ? progress.sent / progress.total : null,
      whole: installPhase(state) === 2,
      failed
    },
    description: say(state, "art_installing_desc"),
    words
  };
}
