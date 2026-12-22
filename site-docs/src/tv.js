// SPDX-License-Identifier: GPL-3.0-only
// The page that the code on a TV opens (pages/tv/). The TV's address comes after the "#", which a
// browser sends to nobody: an Android phone gets the button that opens the installer at that TV,
// every other device gets the address to look for.
import { installerLink, tvAddress } from "./lib/installer-link.mjs";

const address = tvAddress(location.hash);
const button = document.getElementById("open");
if (address && document.documentElement.dataset.os === "android") {
  button.href = installerLink(address, new URL("../install.html#no-installer", location.href).href);
  button.textContent = "Open the installer";
  document.getElementById("without").hidden = false;
} else if (address) {
  document.getElementById("note").textContent = `In the installer, choose the TV ${address}.`;
}
