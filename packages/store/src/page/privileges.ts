// SPDX-License-Identifier: GPL-3.0-only
// Tizen privileges in plain words: an icon plus "priv.<name>.title" and ".detail" strings.
// Unknown privileges show by name.

import { addStrings, t } from "./i18n";
import type { IconName } from "./icons";

export interface Access {
  icon: IconName;
  title: string;
  detail: string;
  /** What a person is warned of, as of an open debugger. */
  warn?: boolean;
}

const ICONS: Record<string, IconName> = {
  internet: "globe",
  "network.get": "globe",
  "tv.inputdevice": "remote",
  "application.launch": "play",
  "filesystem.write": "down",
  "filesystem.read": "down",
  systemsettings: "gear",
  power: "power",
  productinfo: "info",
  mediacapture: "warn",
  recorder: "warn"
};

addStrings({
  "priv.internet.title": "The internet",
  "priv.internet.detail": "It can load pages and data from the sites it lists.",
  "priv.network.get.title": "Network status",
  "priv.network.get.detail": "It can see whether the TV is online.",
  "priv.tv.inputdevice.title": "Media keys on the remote",
  "priv.tv.inputdevice.detail": "Play, pause, rewind and fast forward.",
  "priv.application.launch.title": "Start other apps",
  "priv.application.launch.detail": "It can open apps on this TV.",
  "priv.filesystem.write.title": "Save files on the TV",
  "priv.filesystem.write.detail": "It can write to its own storage and shared folders.",
  "priv.filesystem.read.title": "Read files on the TV",
  "priv.filesystem.read.detail": "It can read shared folders.",
  "priv.systemsettings.title": "TV settings",
  "priv.systemsettings.detail": "It can read or change system settings.",
  "priv.power.title": "Keep the TV awake",
  "priv.power.detail": "It can stop the screen from sleeping while it plays.",
  "priv.productinfo.title": "TV model and ID",
  "priv.productinfo.detail": "It can read the TV's model and its ID.",
  "priv.mediacapture.title": "Camera and microphone",
  "priv.mediacapture.detail": "It can use the TV's camera and microphone.",
  "priv.recorder.title": "Record sound and video",
  "priv.recorder.detail": "It can record sound and video.",
  "priv.unknown.detail": "TizenShelf has no plain description for this access yet."
});

/** "http://tizen.org/privilege/internet" becomes the plain-words row, or the bare name when unknown. */
export function accessFor(privilege: string): Access {
  const name = privilege.replace(/^.*\/privilege\//, "");
  if (!Object.prototype.hasOwnProperty.call(ICONS, name)) {
    return { icon: "key", title: name, detail: t("priv.unknown.detail") };
  }
  return {
    icon: ICONS[name],
    title: t("priv." + name + ".title"),
    detail: t("priv." + name + ".detail"),
    warn: ICONS[name] === "warn"
  };
}
