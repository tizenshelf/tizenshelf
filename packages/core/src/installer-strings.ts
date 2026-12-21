// SPDX-License-Identifier: GPL-3.0-only
// The installer's words, for the page on a computer (packages/installer/src/ui/page.ts) and the
// Android app, whose installer_strings.xml is written from this table at build time
// (packages/installer-android/scripts/android.mjs). {here}, {Here}, {network} and {theNetwork}
// name the device the installer runs on and its network; {1} and {2} are values. Markup in <b> is bold; [x] is a key
// on the remote.

import * as lang_it from "./installer-lang/it.json";
import * as lang_ar_sa from "./installer-lang/ar-sa.json";
import * as lang_bs_BA from "./installer-lang/bs_BA.json";
import * as lang_cat from "./installer-lang/cat.json";
import * as lang_cs from "./installer-lang/cs.json";
import * as lang_da from "./installer-lang/da.json";
import * as lang_de from "./installer-lang/de.json";
import * as lang_el from "./installer-lang/el.json";
import * as lang_es from "./installer-lang/es.json";
import * as lang_fi from "./installer-lang/fi.json";
import * as lang_fr from "./installer-lang/fr.json";
import * as lang_hr_HR from "./installer-lang/hr_HR.json";
import * as lang_hu from "./installer-lang/hu.json";
import * as lang_ja from "./installer-lang/ja.json";
import * as lang_lt from "./installer-lang/lt.json";
import * as lang_nl from "./installer-lang/nl.json";
import * as lang_pl from "./installer-lang/pl.json";
import * as lang_pt_br from "./installer-lang/pt-br.json";
import * as lang_pt_pt from "./installer-lang/pt-pt.json";
import * as lang_ru from "./installer-lang/ru.json";
import * as lang_sr_SP from "./installer-lang/sr_SP.json";
import * as lang_sr_SR from "./installer-lang/sr_SR.json";
import * as lang_th from "./installer-lang/th.json";
import * as lang_tr from "./installer-lang/tr.json";
import * as lang_vi from "./installer-lang/vi.json";
import * as lang_zh from "./installer-lang/zh.json";

export type InstallerDevice = "computer" | "phone";

const DEVICE_WORDS: Record<InstallerDevice, Record<string, string>> = {
  computer: {
    here: "this computer",
    Here: "This computer",
    network: "network",
    theNetwork: "the network"
  },
  phone: { here: "this phone", Here: "This phone", network: "Wi-Fi", theNetwork: "Wi-Fi" }
};

export const INSTALLER_STRINGS = {
  app_short_name: "TizenShelf",
  page_title: "TizenShelf Installer",
  nav_close: "Close",
  nav_back: "Back",
  nav_help: "Help",
  get_help: "Get help",
  try_again: "Try again",
  continue_: "Continue",
  cancel: "Cancel",
  done: "Done",
  copy_address: "Copy address",
  tv_model: "Samsung {1}",
  new_certificate: "New certificate",
  step_of: "Step {1} of {2}",
  update_out: "Installer {1} is out",
  update_now: "Update to {1}",
  update_busy: "Updating to {1}",
  offline: "TizenShelf Installer has closed. Open it again to carry on.",
  terminal_open: "TizenShelf Installer is open in your browser.",
  terminal_running: "TizenShelf Installer is already running. Its page is open in your browser.",
  terminal_address: "If it is not, open {1}",
  fail_unforeseen: "Something went wrong that the installer did not expect: {1}",

  // What the TV shows in the drawings
  art_developer_mode: "Developer mode",
  art_host_pc_ip: "Host PC IP",
  art_apps: "Apps",
  art_find: "A TV, and {here} looking for it",
  art_developer:
    "The TV's Developer mode screen, still off; {here}'s address {1} goes in Host PC IP",
  art_set: "The TV's Developer mode screen, on, with {here}'s address {1}",
  art_restart:
    "The TV's Developer mode screen, on, with {here}'s address {1}; the TV needs a restart",
  art_address_wrong: "The TV's Developer mode screen with a wrong address",
  art_trusted: "The TV shows a tick: connected to {here}",
  art_sign_in: "A certificate from Samsung for your TV",
  art_installing_desc: "The TV, with TizenShelf being installed",
  art_lock: "The TV's Developer mode screen, on, with Host PC IP 127.0.0.1",
  art_lock_restart:
    "The TV's Developer mode screen, on, with Host PC IP 127.0.0.1; the TV needs a restart",
  art_restarting: "The TV, dark while it restarts",
  art_done: "TizenShelf among the apps on the TV",

  // 1. Find your TV
  find_looking: "Looking for your TV",
  find_body: "Turn the TV on if it is off.",
  find_tvs: "Your TVs",
  find_one_title: "Is this your TV?",
  find_many_title: "Which TV?",
  find_search_again: "Search again",
  find_enter_address: "Enter address",
  find_next: "Next",
  find_unknown_tv: "That TV is no longer in the list. Search again.",
  find_none_title: "No TV found",
  find_none_body: "Turn the TV on, and put it on the same {network} as {here}.",
  find_wifi_title: "Connect to {theNetwork}",
  find_wifi_body:
    "Use the {network} your TV is on. The search starts by itself when {here} connects.",
  find_local_title: "Allow access to nearby devices",
  find_local_body: "The installer needs it to find the TV on your {network}.",
  find_local_allow: "Allow",
  find_local_settings: "Open settings",
  network_settings: "Network settings",
  address_title: "Enter the TV's address",
  address_where: "On the TV: Settings, General, Network, Network status, IP settings.",
  address_label: "TV address",
  address_go: "Connect",
  address_asking: "Asking the TV at {1}",
  address_none:
    "No Samsung TV answers at {1}. On the TV, the address is under Settings, General, Network, Network status, IP settings.",
  wifi_title: "Connect {here} to the TV's {network}",
  wifi_body: "{Here} has no address on the TV's {network}.",
  wifi_settings: "Wi-Fi settings",

  // A TV that has TizenShelf already: opened there, it updates itself. The menu words are the store's.
  there_body: "Version {1}. It updates itself on the TV and keeps its settings and apps.",
  there_current: "Version {1}. Nothing has to be installed.",
  there_open: "Open on the TV",
  there_broken: "It does not work",
  there_opening: "Opening TizenShelf on the TV",
  there_opened: "TizenShelf is open on the TV.",
  there_failed: "The TV did not open it. Is the TV on? Press again.",
  update_title: "Update TizenShelf on the TV",
  update_body: "TizenShelf is open on the TV. Take the remote: the rest happens there.",
  update_list: "Open <b>My apps</b>, then <b>Updates</b>.",
  update_go: "Choose TizenShelf, then <b>Update</b>.",
  update_none: "No update there yet? It comes by itself in the next days.",
  updated_title: "TizenShelf is updated",
  updated_version: "Version {1} is on the TV",

  // 2. Developer mode
  dev_title: "Turn on Developer mode",
  dev_step_apps: "On the TV, open <b>Apps</b>.",
  dev_step_keys:
    "Press [1][2][3][4][5] on the remote. No number keys? Press [123] to show them on the screen.",
  dev_step_switch: "Turn Developer mode on, then press [Down] to the Host PC IP.",
  dev_address_label: "{Here}'s address",
  dev_or_enter: "Or enter {here}'s address:",
  dev_step_restart:
    "Restart the TV: hold the power button on the remote until the TV turns off and on again, about 5 seconds.",
  dev_waiting: "Waiting for your TV",
  dev_checking: "Checking the TV",
  dev_late: "Still waiting. Is Developer mode on, and did the TV restart?",
  dev_check_now: "Check now",
  check_again: "Check again",
  dev_hint_restart: "The TV has the right address.",
  dev_hint_silent: "The TV does not answer. That is normal while it restarts.",
  dev_address_changed: "{Here} has a new address. Enter the new one on the TV.",
  dev_still_waiting:
    "Still no answer. Most often the address on the TV has a typo, or the power button was not held for about 5 seconds.",
  problem_address_title: "Check the TV's address",
  problem_address_has: "The TV has {1} as Host PC IP. Change it to {here}'s address.",
  problem_address_unknown:
    "The TV did not accept {here}. Set the Host PC IP to exactly {here}'s address.",
  problem_network_title: "The TV does not answer {here}",
  problem_network_body:
    "The TV trusts {here}, so the network is in the way. Check that both are on the same {network}, not on a guest network, then try again.",
  problem_generic_title: "That did not work",

  // Ready
  ready_title: "Your TV trusts {here}",
  ready_body: "You can put the remote down. The rest happens on {here}.",
  ready_cert_until:
    "{Here} already has a certificate for this TV, valid until {1}. TizenShelf is installed with it.",
  ready_cert: "{Here} already has a certificate for this TV. TizenShelf is installed with it.",

  // Before the sign-in: the TizenShelf on the TV gave no request for its key
  warn_title: "Setting it up again deletes its data",
  warn_body:
    "The certificate of TizenShelf on this TV cannot be renewed. With a new one, the TV wants the old copy removed.",
  warn_settings: "TizenShelf's settings are deleted",
  warn_apps:
    "Each app it installed must be installed again to get updates; the app's sign-ins are lost",
  warn_ask: "Nothing is removed yet. The installer asks again before it removes it.",
  warn_go: "Set it up again",

  // 3. Samsung sign-in
  sign_in_title: "Sign in to Samsung",
  sign_in_body:
    "Samsung makes the certificate your TV checks apps against. Your password goes only to Samsung; the certificate stays on {here} and your TV.",
  sign_in_reinstall:
    "A new certificate means that apps installed with another one, such as Nuvio or TizenBrew, must be installed again.",
  sign_in_asking: "Asking Samsung for the certificate",
  sign_in_paste_instead: "Paste instead",
  sign_in_go: "Sign in",
  sign_in_opens: "opens Samsung's page",
  sign_in_again: "Sign in again",
  sign_in_paste: "Paste answer",
  sign_in_no_answer_title: "Samsung's answer did not arrive",
  sign_in_no_answer_body:
    "If you finished signing in, copy the address of the last page the browser showed and paste it here. If not, sign in again.",
  sign_in_refused_title: "Samsung did not give a certificate",
  sign_in_refused_body:
    "Your progress is kept. Samsung's service may be busy: try again in a few minutes.",
  sign_in_port_title: "Paste Samsung's answer after you sign in",
  sign_in_port_body:
    "The installer cannot get Samsung's answer by itself: another app on {here} may use its port, and that app can see your sign-in.",
  sign_in_waiting_title: "Waiting for Samsung sign-in",
  sign_in_waiting_text: "Finish signing in. The installer picks up Samsung's answer by itself.",
  paste_title: "Paste Samsung's answer",
  paste_body:
    "After you sign in, Samsung's page has an address. Copy the whole address, then paste it here.",
  paste_from_clipboard: "Paste from clipboard",
  paste_field: "Samsung's answer",
  paste_send: "Send",
  paste_wrong:
    "That is not Samsung's answer. Paste the whole address of the page that Samsung showed after you signed in.",
  callback_paste: "Paste Samsung's whole answer here, or into the installer.",
  callback_done_title: "Signed in",
  callback_done: "Signed in. You can close this tab and go back to TizenShelf Installer.",
  callback_return:
    "Samsung's answer reached the installer. If the installer did not come to the front by itself:",
  callback_return_link: "Go back to the installer",

  // 4. Install
  install_title: "Installing TizenShelf",
  renew_title: "Renewing the certificate",
  renew_refused_title: "TizenShelf on the TV did not take the renewed certificate",
  renew_refused_body:
    "Your apps and their data are as they were. Sign in to Samsung again to renew the certificate.",
  install_sending_to: "Sending to {1}",
  install_sent: "{1} of {2}",
  install_phase_signing: "Signing",
  install_phase_signed: "Signed",
  install_phase_send: "Sending to the TV",
  install_phase_sent: "Sent to the TV",
  install_phase_install: "Installing on the TV",
  install_looking: "Looking at what the TV has installed",
  install_removing: "Removing the old TizenShelf from the TV",
  handoff_sending: "Giving the TV its certificate",
  handoff_starting: "Starting TizenShelf on the TV",
  handoff_waiting: "Waiting for TizenShelf on the TV to take its certificate",
  handoff_waiting_open: "Open TizenShelf on the TV. Its certificate is waiting for it.",
  handoff_asking_csr: "Asking TizenShelf on the TV for its certificate",
  install_leave: "You can leave this screen. A notification shows when it is done.",
  install_keep_on: "Keep the TV on. This takes about a minute.",
  install_firewall:
    "If {here} asks whether to allow incoming connections, allow them: the TV fetches its certificate from here.",
  install_back_tv_installs:
    "The TV is installing TizenShelf and cannot be stopped now. Back works again when it is done.",
  install_back_removing:
    "The TV is removing the old TizenShelf and cannot be stopped now. Back works again when it is done.",
  install_back_handoff:
    "TizenShelf is on the TV and is setting itself up. Back works again when it is done.",
  install_stop: "Stop",
  install_again: "Install again",
  install_channel: "Install progress",
  install_stopped: "The install stopped",
  fail_cancelled_title: "Stopped",
  fail_cancelled_body: "Nothing was installed. The TV is as it was.",
  fail_generic_title: "TizenShelf is not on the TV yet",
  fail_generic_body: "Restart the TV, then try again.",
  fail_install: "The TV could not install TizenShelf.",
  fail_install_said: "The TV could not install TizenShelf. Its answer: {1}",
  fail_unreachable_title: "The TV stopped answering {here}",
  fail_unreachable_body:
    "Make sure the TV is on and {here} is still on the same {network}, then try again.",
  fail_timeout_title: "The TV took too long to answer",
  fail_timeout_body:
    "Keep the TV on and try again. If it happens again, bring {here} closer to the Wi-Fi router.",
  fail_closed_title: "The TV closed the connection",
  fail_closed_body:
    "If another app or computer is connected to the TV, such as Tizen Studio or another installer, close it, then try again.",
  fail_space_title: "The TV has no room for it",
  fail_space_body: "Delete an app you no longer use on the TV, then try again.",
  fail_other_cert_title: "TizenShelf is already on the TV",
  fail_other_cert_body:
    "It was installed with another certificate, and the TV takes the new one only once that copy is removed.",
  replace_lost_title: "What removing it deletes on the TV",
  replace_lost_body:
    "TizenShelf's settings, its list of the apps it installed and the copies kept to undo updates. The apps stay on the TV, but the new TizenShelf cannot update them. To update one, delete it and install it again: this deletes the app's data, such as its sign-ins.",
  replace_action: "Remove and install",
  fail_remove_title: "The TV kept the old TizenShelf",
  fail_remove_body: "Delete it on the TV (Apps, hold OK on TizenShelf), then try again.",
  fail_cert_title: "The TV refused the certificate",
  fail_cert_body:
    "It may have run out or belong to another TV. Make a new one: that means signing in to Samsung again.",
  fail_platform_title: "The TV's software is too old",
  fail_platform_body: "Update the TV's software, then try again.",
  fail_contested_title: "Someone else may have the certificate",
  fail_contested_body:
    "Another device on your network may have fetched the certificate meant for your TV, so it is no longer safe to use. Make a new one: that means signing in to Samsung again.",
  fail_handoff_title: "TizenShelf on the TV did not take its certificate",
  fail_handoff_body:
    "The connection broke off while it was handed over. Keep the TV on, then try again.",
  fail_handoff_never:
    "The TV never connected to {here}. Open TizenShelf on the TV, then try again.",
  fail_handoff_address:
    "{Here}'s address on the TV's {network} is not a home-network address, and the TV takes a certificate from no other address. Connect {here} to the same router as the TV, without a VPN, then try again.",

  // 5. Developer mode back to the TV
  lock_title: "Point Developer mode back at the TV",
  lock_body:
    "Two steps are left: this address, then a restart. Until both are done, TizenShelf cannot install apps.",
  lock_waiting: "Waiting for the TV to have 127.0.0.1",
  lock_step_address: "Leave Developer mode on, then press [Down] to the Host PC IP.",
  lock_or_enter: "Or enter <b>127.0.0.1</b>.",
  lock_hint_off: "Developer mode is off. Turn it back on: TizenShelf installs apps through it.",
  lock_hint_not_set: "The TV has {1} as Host PC IP. Change it to 127.0.0.1.",
  lock_hint_still_here: "The TV still has {here}'s address. Change it to 127.0.0.1.",
  restart_title: "Now restart the TV",
  restart_body: "The address is right. TizenShelf can install apps only after a restart.",
  restart_hold: "Hold the <b>power button</b> on the remote for about 5 seconds.",
  restart_release: "Let go when the TV has turned off and on again.",
  restart_waiting: "Waiting for the TV to turn off",
  restarting_title: "The TV is restarting",
  restarting_body: "This takes one to two minutes. Nothing to do now: keep the installer open.",
  restarting_waiting: "Waiting for the TV to come back",
  restart_missed: "Restarted it already? The installer did not see it.",
  lock_still_waiting: "The TV has not answered for 3 minutes. Is it on, and did it restart?",
  lock_restarted: "I restarted the TV",
  lock_notification_title: "One step left on the TV",
  lock_notification:
    "Set the Host PC IP back to 127.0.0.1 and restart the TV, so TizenShelf can install apps.",

  // On the Developer mode step and the last step: keys sent to the TV over the network
  remote_type: "Type {1}",
  remote_connecting: "Connecting to the TV",
  remote_allow: "The TV asks for permission. Choose <b>Allow</b> on the TV.",
  remote_sending: "Pressing the keys on the TV",
  remote_denied: "The TV did not allow it. Press again, then choose <b>Allow</b>.",
  remote_failed: "The TV did not answer. Is it on? Press again.",
  auto_press: "Set up on the TV",
  auto_intro:
    "The installer opens Developer mode on the TV and enters {here}'s address. Do not use the remote meanwhile.",
  auto_lock_intro:
    "The installer opens Developer mode on the TV and enters 127.0.0.1. Do not use the remote meanwhile.",
  auto_choose_on: "On the TV, choose <b>On</b>.",
  auto_choose_ok: "On the TV, choose <b>OK</b>.",
  auto_check: "Check that the TV shows this address, then choose <b>OK</b>:",
  auto_on: "Developer mode on",
  auto_address: "Address {1} saved",
  auto_no_dialog: "No Developer mode box on the TV? In Apps, press [1][2][3][4][5], then:",
  auto_old:
    "This TV does not tell the installer what is on its screen. Do these steps with the remote.",
  auto_silent:
    "The TV stopped answering, so the installer stopped pressing keys. Do these steps with the remote.",
  auto_not_taken: "The address did not reach the TV. Do these steps with the remote.",

  // Done
  done_title: "TizenShelf is ready",
  done_body:
    "Open it from <b>Apps</b> on the TV. From now on you install and update everything there, with the remote.",
  done_on_tv: "TizenShelf is on the TV",
  done_restarted: "The TV restarted and can install apps",
  renewed_title: "The certificate is renewed",
  renewed_body: "Open TizenShelf from <b>Apps</b> on the TV. It updates itself there.",
  unproven_title: "Check one thing on the TV",
  unproven_body:
    "The installer did not see the TV restart. Without a restart, TizenShelf cannot install apps.",
  unproven_row: "Restart not seen",
  unproven_check:
    "On the TV, open TizenShelf, then <b>Settings</b>, <b>Health check</b>. It says whether the TV needs a restart.",
  unproven_back: "Back to the restart",
  done_notification: "Open it from Apps on the TV.",
  done_finished: "The installer has finished. You can close this window."
};

export type InstallerString = keyof typeof INSTALLER_STRINGS;

/** A translation: a text, or one per device where the English names the device. */
type Translation = Record<string, string | Record<InstallerDevice, string> | undefined>;

/**
 * The store's languages (docs/TRANSLATING.md), each a first pass in src/installer-lang/ with the
 * store's file name. A key a file lacks shows the English text.
 */
export const INSTALLER_LANGUAGES: { code: string; rtl: boolean; strings: Translation }[] = [
  { code: "it", rtl: false, strings: lang_it },
  { code: "ar", rtl: true, strings: lang_ar_sa },
  { code: "bs", rtl: false, strings: lang_bs_BA },
  { code: "ca", rtl: false, strings: lang_cat },
  { code: "cs", rtl: false, strings: lang_cs },
  { code: "da", rtl: false, strings: lang_da },
  { code: "de", rtl: false, strings: lang_de },
  { code: "el", rtl: false, strings: lang_el },
  { code: "es", rtl: false, strings: lang_es },
  { code: "fi", rtl: false, strings: lang_fi },
  { code: "fr", rtl: false, strings: lang_fr },
  { code: "hr", rtl: false, strings: lang_hr_HR },
  { code: "hu", rtl: false, strings: lang_hu },
  { code: "ja", rtl: false, strings: lang_ja },
  { code: "lt", rtl: false, strings: lang_lt },
  { code: "nl", rtl: false, strings: lang_nl },
  { code: "pl", rtl: false, strings: lang_pl },
  { code: "pt-BR", rtl: false, strings: lang_pt_br },
  { code: "pt-PT", rtl: false, strings: lang_pt_pt },
  { code: "ru", rtl: false, strings: lang_ru },
  { code: "sr", rtl: false, strings: lang_sr_SP },
  { code: "sr-Latn", rtl: false, strings: lang_sr_SR },
  { code: "th", rtl: false, strings: lang_th },
  { code: "tr", rtl: false, strings: lang_tr },
  { code: "vi", rtl: false, strings: lang_vi },
  { code: "zh", rtl: false, strings: lang_zh }
];

const ENGLISH = { code: "en", rtl: false, strings: {} as Translation };

/** The language for a BCP 47 locale such as "pt-BR" or "sr-Latn-RS": its own, else English. */
export function installerLanguage(locale: string): { code: string; rtl: boolean } {
  const parts = locale.toLowerCase().replace(/_/g, "-").split("-");
  const wanted = [
    parts.slice(0, 2).join("-"),
    parts[0] + (parts.indexOf("latn") > 0 ? "-latn" : "")
  ];
  for (let i = 0; i < wanted.length; i += 1) {
    for (let j = 0; j < INSTALLER_LANGUAGES.length; j += 1) {
      if (INSTALLER_LANGUAGES[j].code.toLowerCase() === wanted[i]) return INSTALLER_LANGUAGES[j];
    }
  }
  for (let j = 0; j < INSTALLER_LANGUAGES.length; j += 1) {
    if (INSTALLER_LANGUAGES[j].code.toLowerCase() === parts[0]) return INSTALLER_LANGUAGES[j];
  }
  return ENGLISH;
}

// One language for the whole process, set by the page before it draws (a page shows
// one language at a time); pass the language through every call if two ever draw at once.
let current: Translation = ENGLISH.strings;

/** The strings of language `code`; English (none of its own) for "en" or a code not in the list. */
function stringsOf(code: string): Translation {
  const language = INSTALLER_LANGUAGES.find(function (candidate) {
    return candidate.code === code;
  });
  return language ? language.strings : ENGLISH.strings;
}

/** Draws the following texts in `code` (from installerLanguage); "en" goes back to English. */
export function useInstallerLanguage(code: string): void {
  current = stringsOf(code);
}

/**
 * A string with the device's words in place. Values stay as "{1}", "{2}": the page fills them, and
 * the Android build turns them into %1$s, %2$s.
 */
export function deviceString(
  key: InstallerString,
  device: InstallerDevice,
  strings: Translation = current
): string {
  const own = strings[key];
  if (typeof own === "string") return own;
  if (own) return own[device];
  const words = DEVICE_WORDS[device];
  return INSTALLER_STRINGS[key].replace(
    /\{(here|Here|network|theNetwork)\}/g,
    function (_, name: string) {
      return words[name];
    }
  );
}

/** The string for `device` with its values in place, as plain text. */
export function installerText(
  key: InstallerString,
  device: InstallerDevice,
  ...values: string[]
): string {
  return deviceString(key, device).replace(/\{([12])\}/g, function (_, index: string) {
    return values[Number(index) - 1];
  });
}

/**
 * The whole table as Android string resources, for the phone: English, or the language `code` with
 * only the keys it translates (Android falls back to English for the rest).
 */
export function androidStringsXml(code = "en"): string {
  const strings = stringsOf(code);
  const keys = (Object.keys(INSTALLER_STRINGS) as InstallerString[]).filter(function (key) {
    return code === "en" || key in strings;
  });
  const lines = keys.map(function (key) {
    const text = deviceString(key, "phone", strings)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/\\/g, "\\\\")
      .replace(/'/g, "\\'")
      .replace(/"/g, '\\"')
      .replace(/\{([12])\}/g, "%$1$$s");
    return '    <string name="' + key + '">' + text + "</string>";
  });
  return (
    '<?xml version="1.0" encoding="utf-8"?>\n' +
    "<!-- Written by scripts/android.mjs from packages/core/src/installer-strings.ts. -->\n" +
    "<resources>\n" +
    lines.join("\n") +
    "\n</resources>\n"
  );
}
