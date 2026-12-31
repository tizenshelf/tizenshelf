// SPDX-License-Identifier: GPL-3.0-only
// Tizen privileges in plain words: an icon plus "priv.<name>.title" and ".detail" strings.
// Every name the catalog allows has words (a test checks); a name from a newer catalog shows by
// name.

import { addStrings, t } from "./i18n";
import type { IconName } from "./icons";

export interface Access {
  icon: IconName;
  title: string;
  detail: string;
  /** It can cost money or reach your own things: warned of as an open debugger is. */
  warn?: boolean;
}

/** Its sign ("key" where the store has none that says it). */
const ICONS: Record<string, IconName> = {
  alarm: "clock",
  "application.info": "apps",
  "application.launch": "play",
  bluetooth: "bluetooth",
  "content.read": "list",
  "content.write": "edit",
  display: "sun",
  download: "down",
  externalstorage: "usb",
  "filesystem.read": "folder",
  "filesystem.write": "folder",
  fullscreen: "expand",
  ime: "remote",
  internet: "globe",
  mediacapture: "camera",
  mediastorage: "photo",
  "network.get": "globe",
  notification: "bell",
  "package.info": "apps",
  power: "power",
  system: "info",
  "tv.audio": "sound",
  "tv.channel": "remote",
  "tv.display": "info",
  "tv.inputdevice": "remote",
  "tv.window": "computer",
  unlimitedstorage: "down",
  "volume.set": "sound",
  websetting: "gear",
  adinfo: "info",
  avplay: "playpause",
  billing: "card",
  drmplay: "lock",
  "network.public": "globe",
  productinfo: "info",
  recorder: "mic",
  widgetdata: "lock"
};

/** What a native app calls it, and the name whose words fit. */
const NATIVE_NAMES: Record<string, string | undefined> = {
  "appmanager.launch": "application.launch",
  "packagemanager.info": "package.info",
  systeminfo: "system"
};

const WARNED = [
  "billing",
  "bluetooth",
  "content.write",
  "externalstorage",
  "mediacapture",
  "mediastorage",
  "recorder"
];

addStrings({
  "priv.alarm.title": "Start at set times",
  "priv.alarm.detail": "It can start at a time that it sets, also when you do not use it.",
  "priv.application.info.title": "See your apps",
  "priv.application.info.detail": "It can see which apps are on this TV and which ones run.",
  "priv.application.launch.title": "Start other apps",
  "priv.application.launch.detail": "It can open apps on this TV.",
  "priv.bluetooth.title": "Bluetooth devices",
  "priv.bluetooth.detail": "It can find and connect to Bluetooth devices near the TV.",
  "priv.content.read.title": "Your media list",
  "priv.content.read.detail":
    "It can see the names and details of the photos, videos and music on the TV.",
  "priv.content.write.title": "Change your media details",
  "priv.content.write.detail":
    "It can change the names and details of your photos, videos and music.",
  "priv.display.title": "Screen brightness",
  "priv.display.detail": "It can change how bright the screen is.",
  "priv.download.title": "Download files",
  "priv.download.detail": "It can download files and save them on the TV.",
  "priv.externalstorage.title": "USB drives",
  "priv.externalstorage.detail": "It can read, change and delete the files on USB drives.",
  "priv.filesystem.read.title": "Read files on the TV",
  "priv.filesystem.read.detail": "It can read shared folders.",
  "priv.filesystem.write.title": "Save files on the TV",
  "priv.filesystem.write.detail": "It can write to its own storage and shared folders.",
  "priv.fullscreen.title": "Full screen",
  "priv.fullscreen.detail": "It can fill the whole screen.",
  "priv.ime.title": "On-screen keyboard",
  "priv.ime.detail": "It can be the keyboard that you type with in other apps.",
  "priv.internet.title": "The internet",
  "priv.internet.detail": "It can load pages and data from the sites it lists.",
  "priv.mediacapture.title": "Camera and microphone",
  "priv.mediacapture.detail":
    "It can capture video and sound from a camera or microphone connected to the TV.",
  "priv.mediastorage.title": "Your photos, videos and music",
  "priv.mediastorage.detail": "It can read, change and delete the media files saved on the TV.",
  "priv.network.get.title": "Network status",
  "priv.network.get.detail": "It can see whether the TV is online.",
  "priv.notification.title": "Notifications",
  "priv.notification.detail": "It can show its own messages on the screen.",
  "priv.package.info.title": "Details of your apps",
  "priv.package.info.detail": "It can see the version and size of the apps on this TV.",
  "priv.power.title": "Keep the TV awake",
  "priv.power.detail": "It can stop the screen from sleeping while it plays.",
  "priv.system.title": "TV details",
  "priv.system.detail": "It can read facts about the TV, such as its storage, screen and network.",
  "priv.tv.audio.title": "Sound control",
  "priv.tv.audio.detail": "It can change the volume, mute the sound and play beeps.",
  "priv.tv.channel.title": "TV channels",
  "priv.tv.channel.detail":
    "It can change the channel and read the channel list and programme guide.",
  "priv.tv.display.title": "3D mode",
  "priv.tv.display.detail": "It can see whether the TV can show 3D.",
  "priv.tv.inputdevice.title": "Keys on the remote",
  "priv.tv.inputdevice.detail":
    "It can use more keys on the remote, such as play, pause, colour and number keys.",
  "priv.tv.window.title": "Live TV in a window",
  "priv.tv.window.detail": "It can show live TV or another input, such as HDMI, inside the app.",
  "priv.unlimitedstorage.title": "More storage space",
  "priv.unlimitedstorage.detail": "It can save as much data on the TV as it needs.",
  "priv.volume.set.title": "Volume",
  "priv.volume.set.detail": "It can change the volume.",
  "priv.websetting.title": "Cookies and web settings",
  "priv.websetting.detail": "It can delete its own cookies and change its own web settings.",
  "priv.adinfo.title": "Advertising ID",
  "priv.adinfo.detail": "It can read the TV's ID for ads and see if you limit ad tracking.",
  "priv.avplay.title": "TV video player",
  "priv.avplay.detail": "It can play video with the TV's own player.",
  "priv.billing.title": "Purchases",
  "priv.billing.detail": "It can ask you to pay through Samsung and see what you bought.",
  "priv.drmplay.title": "Protected video",
  "priv.drmplay.detail":
    "It can play video that is protected against copying, such as from paid services.",
  "priv.network.public.title": "Network details",
  "priv.network.public.detail":
    "It can read the TV's network details, such as its IP address, MAC address and Wi-Fi name.",
  "priv.productinfo.title": "TV model and ID",
  "priv.productinfo.detail": "It can read the TV's model and its ID.",
  "priv.recorder.title": "Recording",
  "priv.recorder.detail": "It can record video and sound.",
  "priv.widgetdata.title": "Protected storage",
  "priv.widgetdata.detail": "It can save its data on the TV in an encrypted file.",
  "priv.unknown.detail": "TizenShelf has no plain description for this access yet."
});

/** "http://tizen.org/privilege/internet" becomes the plain-words row, or the bare name when unknown. */
export function accessFor(privilege: string): Access {
  const asked = privilege.replace(/^.*\/privilege\//, "");
  const name = NATIVE_NAMES[asked] ?? asked;
  if (!Object.prototype.hasOwnProperty.call(ICONS, name)) {
    return { icon: "key", title: name, detail: t("priv.unknown.detail") };
  }
  return {
    icon: ICONS[name],
    title: t("priv." + name + ".title"),
    detail: t("priv." + name + ".detail"),
    warn: WARNED.includes(name)
  };
}
