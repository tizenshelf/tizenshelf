// SPDX-License-Identifier: GPL-3.0-only
// The page that the code on a TV opens. With the TV's address after the "#", an Android phone gets a
// button that opens the installer at that TV; every other device gets the address to look for.
// Anyone can make such a link: only a plain private IPv4 address is taken from it, the same rule
// as the installer's.
"use strict";

(function () {
  const address = location.hash.slice(1);
  const byte = "(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)";
  const home = `^(?:10\\.${byte}|172\\.(?:1[6-9]|2\\d|3[01])|192\\.168)\\.${byte}\\.${byte}$`;
  if (!new RegExp(home).test(address)) return;
  const button = document.getElementById("open");
  const note = document.getElementById("note");
  if (!/Android/.test(navigator.userAgent)) {
    note.textContent = "On a computer, open the installer and choose the TV " + address + ".";
    return;
  }
  // The browser opens the app itself, or the download page on a phone without it.
  button.href =
    "intent://tv/" +
    address +
    "#Intent;scheme=tizenshelf;package=io.github.tizenshelf.tizenshelf.installer;" +
    "S.browser_fallback_url=" +
    encodeURIComponent("https://tizenshelf.github.io/tizenshelf/#download") +
    ";end";
  button.textContent = "Open the installer";
  note.textContent = "No installer on this phone yet? The button opens its download.";
})();
